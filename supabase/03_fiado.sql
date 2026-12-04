-- =========================================================
-- Orbe Tienda · Fiado (cuentas por cobrar)
-- Copia TODO este archivo, pégalo en Supabase > SQL Editor > New query y da "Run".
-- =========================================================

-- Clientes a los que se les fía
create table public.clientes (
  id uuid primary key default gen_random_uuid(),
  tienda_id uuid not null references public.tiendas(id) on delete cascade,
  nombre text not null,
  telefono text,
  limite numeric(10,2),          -- límite de crédito; vacío = sin límite
  notas text,
  creado timestamptz not null default now()
);

create index clientes_tienda_nombre on public.clientes (tienda_id, nombre);

-- Movimientos de la cuenta: "cargo" = se llevó fiado, "abono" = pagó
create table public.fiado_movimientos (
  id uuid primary key default gen_random_uuid(),
  tienda_id uuid not null references public.tiendas(id) on delete cascade,
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  tipo text not null check (tipo in ('cargo', 'abono')),
  monto numeric(10,2) not null check (monto > 0),
  venta_id uuid references public.ventas(id) on delete set null,
  nota text,
  fecha timestamptz not null default now()
);

create index fiado_mov_cliente on public.fiado_movimientos (cliente_id, fecha desc);
create index fiado_mov_tienda_fecha on public.fiado_movimientos (tienda_id, fecha desc);

-- Las ventas fiadas guardan a qué cliente se fiaron
alter table public.ventas add column if not exists cliente_id uuid references public.clientes(id) on delete set null;

-- Seguridad: cada usuario solo ve los clientes y movimientos de su tienda
alter table public.clientes enable row level security;
alter table public.fiado_movimientos enable row level security;

create policy "Clientes de mi tienda" on public.clientes
  for all using (public.es_mi_tienda(tienda_id)) with check (public.es_mi_tienda(tienda_id));

create policy "Movimientos de fiado de mi tienda" on public.fiado_movimientos
  for all using (public.es_mi_tienda(tienda_id)) with check (public.es_mi_tienda(tienda_id));

-- Vista: cada cliente con su saldo (lo que debe)
create view public.clientes_saldo with (security_invoker = true) as
select
  c.*,
  coalesce(sum(case when m.tipo = 'cargo' then m.monto else -m.monto end), 0)::numeric(12,2) as saldo,
  max(m.fecha) filter (where m.tipo = 'abono') as ultimo_abono,
  max(m.fecha) as ultimo_movimiento
from public.clientes c
left join public.fiado_movimientos m on m.cliente_id = c.id
group by c.id;

-- Registrar venta: ahora acepta pago en efectivo o fiado (todo o nada)
drop function if exists public.registrar_venta(uuid, jsonb, numeric);

create or replace function public.registrar_venta(
  p_tienda uuid,
  p_partidas jsonb,
  p_pago numeric,
  p_metodo text default 'efectivo',
  p_cliente uuid default null
)
returns public.ventas
language plpgsql security invoker set search_path = public
as $$
declare
  v_venta public.ventas;
  v_total numeric;
  v_folio int;
  v_pago numeric;
begin
  if not public.es_mi_tienda(p_tienda) then
    raise exception 'No tienes acceso a esta tienda';
  end if;
  if jsonb_array_length(p_partidas) = 0 then
    raise exception 'La venta no tiene productos';
  end if;
  if p_metodo not in ('efectivo', 'fiado') then
    raise exception 'Forma de pago no válida';
  end if;

  select coalesce(sum((x->>'importe')::numeric), 0) into v_total
  from jsonb_array_elements(p_partidas) x;

  if p_metodo = 'fiado' then
    if p_cliente is null then
      raise exception 'Elige a qué cliente se le fía';
    end if;
    if not exists (select 1 from public.clientes where id = p_cliente and tienda_id = p_tienda) then
      raise exception 'Ese cliente no pertenece a tu tienda';
    end if;
    v_pago := 0;
  else
    if p_pago < v_total then
      raise exception 'El pago no cubre el total';
    end if;
    v_pago := p_pago;
  end if;

  perform pg_advisory_xact_lock(hashtext(p_tienda::text));
  select coalesce(max(folio), 0) + 1 into v_folio from public.ventas where tienda_id = p_tienda;

  insert into public.ventas (tienda_id, folio, total, metodo_pago, pago, cambio, cliente_id)
  values (
    p_tienda, v_folio, v_total, p_metodo, v_pago,
    case when p_metodo = 'fiado' then 0 else v_pago - v_total end,
    case when p_metodo = 'fiado' then p_cliente else null end
  )
  returning * into v_venta;

  insert into public.venta_partidas (venta_id, producto_id, nombre, unidad, precio, cantidad, importe)
  select v_venta.id,
         (x->>'productoId')::uuid,
         x->>'nombre',
         x->>'unidad',
         (x->>'precio')::numeric,
         (x->>'cantidad')::numeric,
         (x->>'importe')::numeric
  from jsonb_array_elements(p_partidas) x;

  update public.productos p
  set existencia = p.existencia - s.cantidad,
      actualizado = now()
  from (
    select (x->>'productoId')::uuid as producto_id, sum((x->>'cantidad')::numeric) as cantidad
    from jsonb_array_elements(p_partidas) x
    group by 1
  ) s
  where p.id = s.producto_id and p.tienda_id = p_tienda;

  if p_metodo = 'fiado' then
    insert into public.fiado_movimientos (tienda_id, cliente_id, tipo, monto, venta_id, nota)
    values (p_tienda, p_cliente, 'cargo', v_total, v_venta.id, 'Venta #' || lpad(v_folio::text, 5, '0'));
  end if;

  return v_venta;
end;
$$;

-- Registrar un abono (no puede ser mayor a lo que debe el cliente)
create or replace function public.registrar_abono(
  p_tienda uuid,
  p_cliente uuid,
  p_monto numeric,
  p_nota text default null
)
returns public.fiado_movimientos
language plpgsql security invoker set search_path = public
as $$
declare
  v_saldo numeric;
  v_mov public.fiado_movimientos;
begin
  if not public.es_mi_tienda(p_tienda) then
    raise exception 'No tienes acceso a esta tienda';
  end if;
  if not exists (select 1 from public.clientes where id = p_cliente and tienda_id = p_tienda) then
    raise exception 'Ese cliente no pertenece a tu tienda';
  end if;
  if p_monto is null or p_monto <= 0 then
    raise exception 'El abono debe ser mayor a 0';
  end if;

  select coalesce(sum(case when tipo = 'cargo' then monto else -monto end), 0) into v_saldo
  from public.fiado_movimientos where cliente_id = p_cliente;

  if p_monto > v_saldo then
    raise exception 'El abono es mayor que lo que debe el cliente ($%)', to_char(v_saldo, 'FM999,990.00');
  end if;

  insert into public.fiado_movimientos (tienda_id, cliente_id, tipo, monto, nota)
  values (p_tienda, p_cliente, 'abono', p_monto, nullif(trim(p_nota), ''))
  returning * into v_mov;

  return v_mov;
end;
$$;

-- Permisos (solo usuarios que iniciaron sesión)
grant select, insert, update, delete on public.clientes, public.fiado_movimientos to authenticated;
grant select on public.clientes_saldo to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function public.registrar_venta(uuid, jsonb, numeric, text, uuid) to authenticated;
grant execute on function public.registrar_abono(uuid, uuid, numeric, text) to authenticated;
