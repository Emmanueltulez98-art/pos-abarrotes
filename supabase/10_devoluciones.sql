-- =========================================================
-- Orbe Tienda · Cancelar ventas y devoluciones
-- Va después de 09_sesiones.sql. Copia TODO este archivo, pégalo en
-- Supabase > SQL Editor > New query y da "Run". Se puede correr más de una vez.
-- =========================================================
--
-- Cómo funciona:
--  * Se puede devolver la venta completa (cancelarla) o solo algunos productos.
--  * Lo devuelto regresa al inventario.
--  * Venta en efectivo: se le regresa el dinero al cliente y sale de la caja abierta
--    (aparece en el corte de hoy aunque la venta sea de otro día).
--  * Venta fiada: se descuenta de lo que debe el cliente. Si ya había pagado más de lo
--    que le queda por pagar, la diferencia se le regresa en efectivo.
--  * El dueño puede devolver cualquier venta. El cajero solo sus propias ventas de los
--    últimos 10 minutos (para corregir un cobro mal hecho).
--  * Los reportes muestran las ventas ya sin lo devuelto.

-- ---------- 1. Columnas nuevas ----------
alter table public.ventas add column if not exists devuelto numeric(10,2) not null default 0;
alter table public.ventas add column if not exists cancelada boolean not null default false;
alter table public.venta_partidas add column if not exists devuelto numeric(12,3) not null default 0;
alter table public.venta_partidas add column if not exists importe_devuelto numeric(10,2) not null default 0;
alter table public.cortes add column if not exists devoluciones numeric(12,2) not null default 0;

-- Un movimiento de fiado puede ser también una devolución (baja lo que debe el cliente)
alter table public.fiado_movimientos drop constraint if exists fiado_movimientos_tipo_check;
alter table public.fiado_movimientos add constraint fiado_movimientos_tipo_check
  check (tipo in ('cargo', 'abono', 'devolucion'));

-- ---------- 2. Devoluciones ----------
create table if not exists public.devoluciones (
  id uuid primary key default gen_random_uuid(),
  tienda_id uuid not null references public.tiendas(id) on delete cascade,
  venta_id uuid not null references public.ventas(id) on delete cascade,
  folio int not null,
  fecha timestamptz not null default now(),
  total numeric(10,2) not null check (total > 0),
  efectivo numeric(10,2) not null default 0,   -- dinero que se le regresó al cliente (sale de la caja)
  credito numeric(10,2) not null default 0,    -- lo que se le descontó de su cuenta de fiado
  motivo text not null,
  completa boolean not null default false,     -- con esta devolución la venta quedó cancelada
  usuario_id uuid default auth.uid(),
  unique (tienda_id, folio)
);
create index if not exists devoluciones_tienda_fecha on public.devoluciones (tienda_id, fecha desc);
create index if not exists devoluciones_venta on public.devoluciones (venta_id);

create table if not exists public.devolucion_partidas (
  id bigint generated always as identity primary key,
  devolucion_id uuid not null references public.devoluciones(id) on delete cascade,
  partida_id bigint references public.venta_partidas(id) on delete set null,
  producto_id uuid references public.productos(id) on delete set null,
  nombre text not null,
  unidad text not null,
  precio numeric(10,2) not null,
  cantidad numeric(12,3) not null check (cantidad > 0),
  importe numeric(10,2) not null
);
create index if not exists devolucion_partidas_dev on public.devolucion_partidas (devolucion_id);

alter table public.devoluciones enable row level security;
alter table public.devolucion_partidas enable row level security;

-- Todos los de la tienda las ven; se crean solo con la función devolver_venta
drop policy if exists "Ver devoluciones de mi tienda" on public.devoluciones;
create policy "Ver devoluciones de mi tienda" on public.devoluciones
  for select using (public.es_mi_tienda(tienda_id));
drop policy if exists "Ver partidas de devoluciones" on public.devolucion_partidas;
create policy "Ver partidas de devoluciones" on public.devolucion_partidas
  for select using (exists (select 1 from public.devoluciones d where d.id = devolucion_id and public.es_mi_tienda(d.tienda_id)));

-- ---------- 3. Devolver productos de una venta ----------
-- p_partidas: [{ "partidaId": 123, "cantidad": 2 }, ...]
create or replace function public.devolver_venta(p_venta uuid, p_partidas jsonb, p_motivo text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_venta public.ventas;
  v_dev public.devoluciones;
  x jsonb;
  p public.venta_partidas;
  v_cant numeric;
  v_importe numeric;
  v_total numeric := 0;
  v_folio int;
  v_saldo numeric;
  v_credito numeric := 0;
  v_efectivo numeric := 0;
  v_lineas jsonb := '[]'::jsonb;
begin
  select * into v_venta from public.ventas where id = p_venta;
  if not found or not public.es_mi_tienda(v_venta.tienda_id) then
    raise exception 'No tienes acceso a esa venta';
  end if;
  if not public.suscripcion_activa(v_venta.tienda_id) then
    raise exception 'La suscripción de la tienda no está activa';
  end if;
  if not public.es_dueno(v_venta.tienda_id)
     and not (v_venta.usuario_id = auth.uid() and v_venta.fecha > now() - interval '10 minutes') then
    raise exception 'Solo puedes cancelar tus propias ventas de los últimos 10 minutos. Para esta, pídele al dueño.';
  end if;
  if coalesce(trim(p_motivo), '') = '' then
    raise exception 'Escribe el motivo de la devolución';
  end if;
  if jsonb_typeof(p_partidas) <> 'array' or jsonb_array_length(p_partidas) = 0 then
    raise exception 'Elige qué productos se devuelven';
  end if;

  perform pg_advisory_xact_lock(hashtext('venta:' || p_venta::text));
  select * into v_venta from public.ventas where id = p_venta; -- ya con el candado

  if v_venta.cancelada then
    raise exception 'Esa venta ya está cancelada';
  end if;

  -- Revisar cada renglón y calcular cuánto se regresa
  for x in select * from jsonb_array_elements(p_partidas) loop
    select * into p from public.venta_partidas where id = (x->>'partidaId')::bigint and venta_id = p_venta for update;
    if not found then
      raise exception 'Un producto no pertenece a esa venta';
    end if;
    v_cant := (x->>'cantidad')::numeric;
    if v_cant is null or v_cant <= 0 then
      continue;
    end if;
    if v_cant > p.cantidad - p.devuelto + 0.0005 then
      raise exception 'De "%" solo quedan % por devolver', p.nombre, trim(to_char(p.cantidad - p.devuelto, 'FM999990.###'));
    end if;
    if p.unidad = 'pieza' and v_cant <> trunc(v_cant) then
      raise exception 'De "%" se devuelven piezas completas', p.nombre;
    end if;

    -- Si se devuelve todo lo que queda del renglón, se regresa exactamente lo que falta (sin centavos de más)
    if v_cant >= p.cantidad - p.devuelto - 0.0005 then
      v_cant := p.cantidad - p.devuelto;
      v_importe := p.importe - p.importe_devuelto;
    else
      v_importe := round(p.importe * v_cant / p.cantidad, 2);
    end if;
    if v_importe <= 0 then
      continue;
    end if;

    update public.venta_partidas
    set devuelto = devuelto + v_cant, importe_devuelto = importe_devuelto + v_importe
    where id = p.id;

    -- Regresa al inventario
    if p.producto_id is not null then
      update public.productos set existencia = existencia + v_cant, actualizado = now()
      where id = p.producto_id and tienda_id = v_venta.tienda_id;
    end if;

    v_total := v_total + v_importe;
    v_lineas := v_lineas || jsonb_build_object(
      'partida_id', p.id, 'producto_id', p.producto_id, 'nombre', p.nombre, 'unidad', p.unidad,
      'precio', p.precio, 'cantidad', v_cant, 'importe', v_importe
    );
  end loop;

  if v_total <= 0 then
    raise exception 'Elige qué productos se devuelven';
  end if;

  -- ¿Cómo se regresa el dinero?
  if v_venta.metodo_pago = 'fiado' and v_venta.cliente_id is not null then
    perform pg_advisory_xact_lock(hashtext('abono:' || v_venta.cliente_id::text));
    select coalesce(sum(case when tipo = 'cargo' then monto else -monto end), 0) into v_saldo
    from public.fiado_movimientos where cliente_id = v_venta.cliente_id;
    v_credito := least(v_total, greatest(v_saldo, 0));
    v_efectivo := v_total - v_credito;
  else
    v_efectivo := v_total;
  end if;

  perform pg_advisory_xact_lock(hashtext('devoluciones:' || v_venta.tienda_id::text));
  select coalesce(max(folio), 0) + 1 into v_folio from public.devoluciones where tienda_id = v_venta.tienda_id;

  update public.ventas
  set devuelto = devuelto + v_total,
      cancelada = (devuelto + v_total >= total - 0.005)
  where id = p_venta
  returning * into v_venta;

  insert into public.devoluciones (tienda_id, venta_id, folio, total, efectivo, credito, motivo, completa, usuario_id)
  values (v_venta.tienda_id, p_venta, v_folio, v_total, v_efectivo, v_credito, trim(p_motivo), v_venta.cancelada, auth.uid())
  returning * into v_dev;

  insert into public.devolucion_partidas (devolucion_id, partida_id, producto_id, nombre, unidad, precio, cantidad, importe)
  select v_dev.id, (l->>'partida_id')::bigint, (l->>'producto_id')::uuid, l->>'nombre', l->>'unidad',
         (l->>'precio')::numeric, (l->>'cantidad')::numeric, (l->>'importe')::numeric
  from jsonb_array_elements(v_lineas) l;

  if v_credito > 0 then
    insert into public.fiado_movimientos (tienda_id, cliente_id, tipo, monto, venta_id, nota, usuario_id)
    values (v_venta.tienda_id, v_venta.cliente_id, 'devolucion', v_credito, p_venta,
            'Devolución de la venta #' || lpad(v_venta.folio::text, 5, '0'), auth.uid());
  end if;

  return to_jsonb(v_dev) || jsonb_build_object('venta_folio', v_venta.folio, 'partidas', v_lineas);
end;
$$;

-- ---------- 4. El corte descuenta el efectivo devuelto ----------
create or replace function public.resumen_caja(p_tienda uuid)
returns jsonb
language plpgsql stable security invoker set search_path = public
as $$
declare
  v_desde timestamptz;
  v_fondo numeric;
  v_num int;
  v_efectivo numeric;
  v_fiado numeric;
  v_abonos numeric;
  v_entradas numeric;
  v_salidas numeric;
  v_devoluciones numeric;
begin
  if not public.es_dueno(p_tienda) then
    raise exception 'Solo el dueño de la tienda puede ver el corte de caja';
  end if;

  v_desde := public.caja_abierta_desde(p_tienda);

  select coalesce((select fondo_siguiente from public.cortes
                   where tienda_id = p_tienda and anulado_en is null
                   order by hasta desc limit 1), 0)
    into v_fondo;

  -- Ventas de la caja abierta (las ventas se cuentan completas; lo devuelto sale aparte)
  select count(*),
         coalesce(sum(total) filter (where metodo_pago = 'efectivo'), 0),
         coalesce(sum(total) filter (where metodo_pago = 'fiado'), 0)
    into v_num, v_efectivo, v_fiado
  from public.ventas
  where tienda_id = p_tienda and fecha > v_desde;

  select coalesce(sum(monto), 0) into v_abonos
  from public.fiado_movimientos
  where tienda_id = p_tienda and tipo = 'abono' and fecha > v_desde;

  select coalesce(sum(monto) filter (where tipo = 'entrada'), 0),
         coalesce(sum(monto) filter (where tipo = 'salida'), 0)
    into v_entradas, v_salidas
  from public.movimientos_caja
  where tienda_id = p_tienda and fecha > v_desde;

  -- Efectivo que se regresó a clientes en esta caja (de ventas de hoy o de antes)
  select coalesce(sum(efectivo), 0) into v_devoluciones
  from public.devoluciones
  where tienda_id = p_tienda and fecha > v_desde;

  return jsonb_build_object(
    'desde', v_desde,
    'fondo_inicial', v_fondo,
    'num_ventas', v_num,
    'ventas_efectivo', v_efectivo,
    'ventas_fiado', v_fiado,
    'abonos', v_abonos,
    'entradas', v_entradas,
    'salidas', v_salidas,
    'devoluciones', v_devoluciones,
    'esperado', v_fondo + v_efectivo + v_abonos + v_entradas - v_salidas - v_devoluciones
  );
end;
$$;

create or replace function public.registrar_corte(
  p_tienda uuid,
  p_contado numeric,
  p_fondo_siguiente numeric,
  p_conteo jsonb default null,
  p_notas text default null
)
returns public.cortes
language plpgsql security definer set search_path = public
as $$
declare
  r jsonb;
  v_folio int;
  v_corte public.cortes;
  v_ahora timestamptz := now();
begin
  if not public.es_dueno(p_tienda) then
    raise exception 'Solo el dueño de la tienda puede hacer el corte de caja';
  end if;
  if not public.suscripcion_activa(p_tienda) then
    raise exception 'Tu suscripción no está activa: no se pueden hacer cortes';
  end if;
  if p_contado is null or p_contado < 0 then
    raise exception 'Escribe cuánto efectivo contaste';
  end if;
  if p_fondo_siguiente is null or p_fondo_siguiente < 0 then
    raise exception 'El fondo no puede ser negativo';
  end if;
  if p_fondo_siguiente > p_contado then
    raise exception 'El fondo que se queda no puede ser mayor a lo que contaste';
  end if;

  perform pg_advisory_xact_lock(hashtext('corte:' || p_tienda::text));

  r := public.resumen_caja(p_tienda);
  select coalesce(max(folio), 0) + 1 into v_folio from public.cortes where tienda_id = p_tienda;

  insert into public.cortes (
    tienda_id, folio, desde, hasta, fondo_inicial, num_ventas, ventas_efectivo, ventas_fiado,
    abonos, entradas, salidas, devoluciones, esperado, contado, diferencia, fondo_siguiente, retiro, conteo, notas
  ) values (
    p_tienda, v_folio, (r->>'desde')::timestamptz, v_ahora,
    (r->>'fondo_inicial')::numeric, (r->>'num_ventas')::int,
    (r->>'ventas_efectivo')::numeric, (r->>'ventas_fiado')::numeric,
    (r->>'abonos')::numeric, (r->>'entradas')::numeric, (r->>'salidas')::numeric,
    (r->>'devoluciones')::numeric,
    (r->>'esperado')::numeric, p_contado, p_contado - (r->>'esperado')::numeric,
    p_fondo_siguiente, p_contado - p_fondo_siguiente, p_conteo, nullif(trim(p_notas), '')
  )
  returning * into v_corte;

  return v_corte;
end;
$$;

-- ---------- 5. Permisos ----------
grant select on public.devoluciones, public.devolucion_partidas to authenticated;
grant execute on function public.devolver_venta(uuid, jsonb, text) to authenticated;
