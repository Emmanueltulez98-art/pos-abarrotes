-- =========================================================
-- Orbe Tienda · Usuarios de la tienda (dueño y cajeros) e importación de productos
-- Copia TODO este archivo, pégalo en Supabase > SQL Editor > New query y da "Run".
-- Se puede correr más de una vez sin problema.
-- =========================================================
--
-- Qué cambia:
--  * El dueño puede invitar cajeros por correo. Cada cajero entra con su propia cuenta.
--  * El cajero puede: vender (efectivo o fiado), registrar abonos, dar de alta clientes,
--    registrar entradas de mercancía y registrar salidas/entradas de efectivo.
--  * Solo el dueño puede: editar productos, ver reportes, hacer y ver cortes,
--    borrar salidas/entradas de efectivo, editar o borrar clientes, administrar usuarios
--    y la suscripción.
--  * El dueño puede anular el último corte (por ejemplo si se contó mal) y volver a hacerlo.
--  * Se guarda quién registró cada venta, entrada, abono y movimiento de caja.
--  * Nueva función importar_productos para subir productos desde Excel.

-- ---------- 1. Cajeros de cada tienda ----------
create table if not exists public.tienda_usuarios (
  id uuid primary key default gen_random_uuid(),
  tienda_id uuid not null references public.tiendas(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  rol text not null default 'cajero' check (rol in ('cajero')),
  nombre text not null,
  correo text not null,
  activo boolean not null default true,
  creado timestamptz not null default now(),
  quitado timestamptz
);

-- Una cuenta solo puede ser cajero activo de una tienda a la vez
create unique index if not exists tienda_usuarios_un_activo on public.tienda_usuarios (user_id) where activo;
create index if not exists tienda_usuarios_tienda on public.tienda_usuarios (tienda_id);

-- ---------- 2. Invitaciones pendientes ----------
create table if not exists public.invitaciones (
  id uuid primary key default gen_random_uuid(),
  tienda_id uuid not null references public.tiendas(id) on delete cascade,
  correo text not null check (correo = lower(trim(correo)) and correo like '%_@_%._%'),
  nombre text not null check (length(trim(nombre)) > 0),
  creado timestamptz not null default now(),
  unique (tienda_id, correo)
);

-- ---------- 3. ¿Quién es quién? ----------
create or replace function public.es_dueno(t uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.tiendas where id = t and owner_id = auth.uid())
$$;

-- es_mi_tienda ahora incluye a los cajeros activos. Todas las reglas que ya la usan
-- (ver productos, ver ventas, clientes, etc.) quedan abiertas también para ellos.
create or replace function public.es_mi_tienda(t uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.es_dueno(t)
      or exists (select 1 from public.tienda_usuarios u where u.tienda_id = t and u.user_id = auth.uid() and u.activo)
$$;

-- Correo confirmado de la cuenta que inició sesión
create or replace function public.mi_correo()
returns text
language sql stable security definer set search_path = public
as $$
  select lower(email) from auth.users where id = auth.uid() and email_confirmed_at is not null
$$;

-- ---------- 4. Quién registró cada cosa ----------
alter table public.ventas add column if not exists usuario_id uuid default auth.uid();
alter table public.entradas add column if not exists usuario_id uuid default auth.uid();
alter table public.fiado_movimientos add column if not exists usuario_id uuid default auth.uid();
alter table public.movimientos_caja add column if not exists usuario_id uuid default auth.uid();

-- ---------- 5. Reglas de seguridad por rol ----------
-- (La tabla tiendas no cambia: solo el dueño la ve y la edita. El cajero recibe los
--  datos de la tienda con la función mi_acceso.)

-- Productos: todos los ven; solo el dueño los da de alta, edita o borra
drop policy if exists "Cambiar productos con suscripción activa" on public.productos;
drop policy if exists "Editar productos con suscripción activa" on public.productos;
drop policy if exists "Borrar productos con suscripción activa" on public.productos;
create policy "Cambiar productos con suscripción activa" on public.productos
  for insert with check (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Editar productos con suscripción activa" on public.productos
  for update using (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id))
  with check (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Borrar productos con suscripción activa" on public.productos
  for delete using (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id));

-- Ventas: el cajero vende con registrar_venta; escribir directo solo el dueño (datos de prueba)
drop policy if exists "Vender con suscripción activa" on public.ventas;
drop policy if exists "Cambiar ventas con suscripción activa" on public.ventas;
drop policy if exists "Borrar ventas con suscripción activa" on public.ventas;
create policy "Vender con suscripción activa" on public.ventas
  for insert with check (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Cambiar ventas con suscripción activa" on public.ventas
  for update using (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id))
  with check (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Borrar ventas con suscripción activa" on public.ventas
  for delete using (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id));

drop policy if exists "Partidas de mi tienda" on public.venta_partidas;
drop policy if exists "Ver partidas de mi tienda" on public.venta_partidas;
drop policy if exists "Dueño cambia partidas" on public.venta_partidas;
create policy "Ver partidas de mi tienda" on public.venta_partidas
  for select using (exists (select 1 from public.ventas v where v.id = venta_id and public.es_mi_tienda(v.tienda_id)));
create policy "Dueño cambia partidas" on public.venta_partidas
  for all
  using (exists (select 1 from public.ventas v where v.id = venta_id and public.es_dueno(v.tienda_id)))
  with check (exists (select 1 from public.ventas v where v.id = venta_id and public.es_dueno(v.tienda_id)));

-- Entradas: el cajero registra con registrar_entrada; escribir directo solo el dueño
drop policy if exists "Registrar entradas con suscripción activa" on public.entradas;
drop policy if exists "Cambiar entradas con suscripción activa" on public.entradas;
drop policy if exists "Borrar entradas con suscripción activa" on public.entradas;
create policy "Registrar entradas con suscripción activa" on public.entradas
  for insert with check (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Cambiar entradas con suscripción activa" on public.entradas
  for update using (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id))
  with check (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Borrar entradas con suscripción activa" on public.entradas
  for delete using (public.es_dueno(tienda_id) and public.suscripcion_activa(tienda_id));

drop policy if exists "Partidas de entradas de mi tienda" on public.entrada_partidas;
drop policy if exists "Ver partidas de entradas" on public.entrada_partidas;
drop policy if exists "Dueño cambia partidas de entradas" on public.entrada_partidas;
create policy "Ver partidas de entradas" on public.entrada_partidas
  for select using (exists (select 1 from public.entradas e where e.id = entrada_id and public.es_mi_tienda(e.tienda_id)));
create policy "Dueño cambia partidas de entradas" on public.entrada_partidas
  for all
  using (exists (select 1 from public.entradas e where e.id = entrada_id and public.es_dueno(e.tienda_id)))
  with check (exists (select 1 from public.entradas e where e.id = entrada_id and public.es_dueno(e.tienda_id)));

-- Clientes de fiado: todos los ven y dan de alta; editar o borrar solo el dueño
drop policy if exists "Clientes de mi tienda" on public.clientes;
drop policy if exists "Ver clientes" on public.clientes;
drop policy if exists "Alta de clientes" on public.clientes;
drop policy if exists "Dueño cambia clientes" on public.clientes;
create policy "Ver clientes" on public.clientes
  for select using (public.es_mi_tienda(tienda_id));
create policy "Alta de clientes" on public.clientes
  for insert with check (public.es_mi_tienda(tienda_id));
create policy "Dueño cambia clientes" on public.clientes
  for all using (public.es_dueno(tienda_id)) with check (public.es_dueno(tienda_id));

-- Movimientos de fiado: todos los ven (cargos y abonos se registran con funciones)
drop policy if exists "Movimientos de fiado de mi tienda" on public.fiado_movimientos;
drop policy if exists "Ver movimientos de fiado" on public.fiado_movimientos;
drop policy if exists "Dueño cambia movimientos de fiado" on public.fiado_movimientos;
create policy "Ver movimientos de fiado" on public.fiado_movimientos
  for select using (public.es_mi_tienda(tienda_id));
create policy "Dueño cambia movimientos de fiado" on public.fiado_movimientos
  for all using (public.es_dueno(tienda_id)) with check (public.es_dueno(tienda_id));

-- Salidas y entradas de efectivo: todos registran; solo el dueño borra (y solo de la caja abierta)
drop policy if exists "Borrar movimientos de caja abierta" on public.movimientos_caja;
create policy "Borrar movimientos de caja abierta" on public.movimientos_caja
  for delete using (
    public.es_dueno(tienda_id)
    and public.suscripcion_activa(tienda_id)
    and fecha > public.caja_abierta_desde(tienda_id)
  );

-- Cortes: solo el dueño los ve
drop policy if exists "Ver cortes de mi tienda" on public.cortes;
create policy "Ver cortes de mi tienda" on public.cortes
  for select using (public.es_dueno(tienda_id));

-- Cajeros e invitaciones
alter table public.tienda_usuarios enable row level security;
alter table public.invitaciones enable row level security;

drop policy if exists "Ver usuarios de la tienda" on public.tienda_usuarios;
create policy "Ver usuarios de la tienda" on public.tienda_usuarios
  for select using (public.es_dueno(tienda_id) or user_id = auth.uid());

drop policy if exists "Dueño ve invitaciones" on public.invitaciones;
drop policy if exists "Dueño cancela invitaciones" on public.invitaciones;
create policy "Dueño ve invitaciones" on public.invitaciones
  for select using (public.es_dueno(tienda_id));
create policy "Dueño cancela invitaciones" on public.invitaciones
  for delete using (public.es_dueno(tienda_id));

-- ---------- 6. Vender, registrar entradas y abonos (ahora también los cajeros) ----------
-- Estas funciones corren con permisos propios para poder descontar o sumar existencias
-- aunque el cajero no pueda editar productos. Revisan todo aquí mismo.

create or replace function public.registrar_venta(
  p_tienda uuid,
  p_partidas jsonb,
  p_pago numeric,
  p_metodo text default 'efectivo',
  p_cliente uuid default null
)
returns public.ventas
language plpgsql security definer set search_path = public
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
  if not public.suscripcion_activa(p_tienda) then
    raise exception 'La suscripción de la tienda no está activa';
  end if;
  if jsonb_array_length(p_partidas) = 0 then
    raise exception 'La venta no tiene productos';
  end if;
  if p_metodo not in ('efectivo', 'fiado') then
    raise exception 'Forma de pago no válida';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_partidas) x
    where (x->>'productoId') is not null
      and not exists (select 1 from public.productos p where p.id = (x->>'productoId')::uuid and p.tienda_id = p_tienda)
  ) then
    raise exception 'Un producto de la venta no pertenece a tu tienda';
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

  insert into public.ventas (tienda_id, folio, total, metodo_pago, pago, cambio, cliente_id, usuario_id)
  values (
    p_tienda, v_folio, v_total, p_metodo, v_pago,
    case when p_metodo = 'fiado' then 0 else v_pago - v_total end,
    case when p_metodo = 'fiado' then p_cliente else null end,
    auth.uid()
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
    insert into public.fiado_movimientos (tienda_id, cliente_id, tipo, monto, venta_id, nota, usuario_id)
    values (p_tienda, p_cliente, 'cargo', v_total, v_venta.id, 'Venta #' || lpad(v_folio::text, 5, '0'), auth.uid());
  end if;

  return v_venta;
end;
$$;

create or replace function public.registrar_entrada(
  p_tienda uuid,
  p_proveedor text,
  p_notas text,
  p_partidas jsonb
)
returns public.entradas
language plpgsql security definer set search_path = public
as $$
declare
  v_entrada public.entradas;
  v_folio int;
begin
  if not public.es_mi_tienda(p_tienda) then
    raise exception 'No tienes acceso a esta tienda';
  end if;
  if not public.suscripcion_activa(p_tienda) then
    raise exception 'La suscripción de la tienda no está activa';
  end if;
  if jsonb_array_length(p_partidas) = 0 then
    raise exception 'La entrada no tiene productos';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_partidas) x
    where (x->>'productoId') is null
       or not exists (select 1 from public.productos p where p.id = (x->>'productoId')::uuid and p.tienda_id = p_tienda)
  ) then
    raise exception 'Un producto de la entrada no pertenece a tu tienda';
  end if;

  perform pg_advisory_xact_lock(hashtext('entradas' || p_tienda::text));
  select coalesce(max(folio), 0) + 1 into v_folio from public.entradas where tienda_id = p_tienda;

  insert into public.entradas (tienda_id, folio, proveedor, notas, total, usuario_id)
  select p_tienda, v_folio, nullif(trim(p_proveedor), ''), nullif(trim(p_notas), ''),
         coalesce(sum((x->>'importe')::numeric), 0), auth.uid()
  from jsonb_array_elements(p_partidas) x
  returning * into v_entrada;

  insert into public.entrada_partidas (entrada_id, producto_id, nombre, unidad, cantidad, costo, importe)
  select v_entrada.id,
         (x->>'productoId')::uuid,
         x->>'nombre',
         x->>'unidad',
         (x->>'cantidad')::numeric,
         (x->>'costo')::numeric,
         (x->>'importe')::numeric
  from jsonb_array_elements(p_partidas) x;

  update public.productos p
  set existencia = p.existencia + s.cantidad,
      costo = coalesce(s.costo, p.costo),
      actualizado = now()
  from (
    select (x->>'productoId')::uuid as producto_id,
           sum((x->>'cantidad')::numeric) as cantidad,
           max((x->>'costo')::numeric) as costo
    from jsonb_array_elements(p_partidas) x
    group by 1
  ) s
  where p.id = s.producto_id and p.tienda_id = p_tienda;

  return v_entrada;
end;
$$;

create or replace function public.registrar_abono(
  p_tienda uuid,
  p_cliente uuid,
  p_monto numeric,
  p_nota text default null
)
returns public.fiado_movimientos
language plpgsql security definer set search_path = public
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

  perform pg_advisory_xact_lock(hashtext('abono:' || p_cliente::text));

  select coalesce(sum(case when tipo = 'cargo' then monto else -monto end), 0) into v_saldo
  from public.fiado_movimientos where cliente_id = p_cliente;

  if p_monto > v_saldo then
    raise exception 'El abono es mayor que lo que debe el cliente ($%)', to_char(v_saldo, 'FM999,990.00');
  end if;

  insert into public.fiado_movimientos (tienda_id, cliente_id, tipo, monto, nota, usuario_id)
  values (p_tienda, p_cliente, 'abono', p_monto, nullif(trim(p_nota), ''), auth.uid())
  returning * into v_mov;

  return v_mov;
end;
$$;

-- ---------- 7. Corte de caja: solo el dueño, y se puede anular el último ----------
alter table public.cortes add column if not exists anulado_en timestamptz;
alter table public.cortes add column if not exists anulado_por uuid;
alter table public.cortes add column if not exists motivo_anulacion text;

-- La caja abierta va desde el último corte que NO esté anulado.
-- Si no hay ninguno: desde el inicio del primer corte anulado, o desde el inicio de hoy,
-- o desde el primer movimiento de caja (lo que sea antes).
create or replace function public.caja_abierta_desde(t uuid)
returns timestamptz
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select max(hasta) from public.cortes where tienda_id = t and anulado_en is null),
    least(
      coalesce((select min(desde) from public.cortes where tienda_id = t and anulado_en is not null), 'infinity'::timestamptz),
      date_trunc('day', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City',
      coalesce((select min(fecha) from public.movimientos_caja where tienda_id = t), 'infinity'::timestamptz)
    )
  )
$$;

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
begin
  if not public.es_dueno(p_tienda) then
    raise exception 'Solo el dueño de la tienda puede ver el corte de caja';
  end if;

  v_desde := public.caja_abierta_desde(p_tienda);

  select coalesce((select fondo_siguiente from public.cortes
                   where tienda_id = p_tienda and anulado_en is null
                   order by hasta desc limit 1), 0)
    into v_fondo;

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

  return jsonb_build_object(
    'desde', v_desde,
    'fondo_inicial', v_fondo,
    'num_ventas', v_num,
    'ventas_efectivo', v_efectivo,
    'ventas_fiado', v_fiado,
    'abonos', v_abonos,
    'entradas', v_entradas,
    'salidas', v_salidas,
    'esperado', v_fondo + v_efectivo + v_abonos + v_entradas - v_salidas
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
    abonos, entradas, salidas, esperado, contado, diferencia, fondo_siguiente, retiro, conteo, notas
  ) values (
    p_tienda, v_folio, (r->>'desde')::timestamptz, v_ahora,
    (r->>'fondo_inicial')::numeric, (r->>'num_ventas')::int,
    (r->>'ventas_efectivo')::numeric, (r->>'ventas_fiado')::numeric,
    (r->>'abonos')::numeric, (r->>'entradas')::numeric, (r->>'salidas')::numeric,
    (r->>'esperado')::numeric, p_contado, p_contado - (r->>'esperado')::numeric,
    p_fondo_siguiente, p_contado - p_fondo_siguiente, p_conteo, nullif(trim(p_notas), '')
  )
  returning * into v_corte;

  return v_corte;
end;
$$;

-- Anular el último corte: la caja se vuelve a abrir desde el corte anterior
-- para contar otra vez. El corte anulado se queda en el historial, marcado.
create or replace function public.anular_corte(p_corte uuid, p_motivo text)
returns public.cortes
language plpgsql security definer set search_path = public
as $$
declare
  v_corte public.cortes;
begin
  select * into v_corte from public.cortes where id = p_corte;
  if not found or not public.es_dueno(v_corte.tienda_id) then
    raise exception 'Solo el dueño de la tienda puede anular un corte';
  end if;
  if v_corte.anulado_en is not null then
    raise exception 'Ese corte ya estaba anulado';
  end if;
  if p_motivo is null or length(trim(p_motivo)) = 0 then
    raise exception 'Escribe por qué se anula el corte';
  end if;

  perform pg_advisory_xact_lock(hashtext('corte:' || v_corte.tienda_id::text));

  if exists (
    select 1 from public.cortes
    where tienda_id = v_corte.tienda_id and anulado_en is null and hasta > v_corte.hasta
  ) then
    raise exception 'Solo se puede anular el último corte';
  end if;

  update public.cortes
  set anulado_en = now(), anulado_por = auth.uid(), motivo_anulacion = trim(p_motivo)
  where id = p_corte
  returning * into v_corte;

  return v_corte;
end;
$$;

-- ---------- 8. Entrar a la app: tienda propia, de cajero o invitación ----------
create or replace function public.mi_acceso()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_tienda public.tiendas;
  v_miembro public.tienda_usuarios;
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión';
  end if;

  select * into v_tienda from public.tiendas where owner_id = auth.uid() order by creado limit 1;
  if found then
    return jsonb_build_object('rol', 'dueno', 'tienda', to_jsonb(v_tienda));
  end if;

  select * into v_miembro from public.tienda_usuarios where user_id = auth.uid() and activo limit 1;
  if found then
    select * into v_tienda from public.tiendas where id = v_miembro.tienda_id;
    return jsonb_build_object('rol', v_miembro.rol, 'nombre', v_miembro.nombre, 'tienda', to_jsonb(v_tienda));
  end if;

  return jsonb_build_object(
    'rol', null,
    'invitaciones', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'tienda', t.nombre, 'nombre', i.nombre) order by i.creado)
      from public.invitaciones i join public.tiendas t on t.id = i.tienda_id
      where i.correo = public.mi_correo()
    ), '[]'::jsonb),
    'quitado', exists (select 1 from public.tienda_usuarios where user_id = auth.uid() and not activo)
  );
end;
$$;

-- El dueño invita a un cajero por correo
create or replace function public.invitar_cajero(p_tienda uuid, p_correo text, p_nombre text)
returns public.invitaciones
language plpgsql security definer set search_path = public
as $$
declare
  v_correo text := lower(trim(coalesce(p_correo, '')));
  v_inv public.invitaciones;
begin
  if not public.es_dueno(p_tienda) then
    raise exception 'Solo el dueño puede invitar usuarios';
  end if;
  if not public.suscripcion_activa(p_tienda) then
    raise exception 'Tu suscripción no está activa';
  end if;
  if v_correo !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Escribe un correo válido';
  end if;
  if coalesce(trim(p_nombre), '') = '' then
    raise exception 'Escribe el nombre del cajero';
  end if;
  if v_correo = (select lower(email) from auth.users where id = auth.uid()) then
    raise exception 'Ese es tu propio correo';
  end if;
  if exists (select 1 from public.tienda_usuarios where tienda_id = p_tienda and lower(correo) = v_correo and activo) then
    raise exception 'Ese correo ya es usuario de tu tienda';
  end if;
  if (select count(*) from public.tienda_usuarios where tienda_id = p_tienda and activo)
     + (select count(*) from public.invitaciones where tienda_id = p_tienda) >= 10 then
    raise exception 'Llegaste al máximo de 10 cajeros';
  end if;

  insert into public.invitaciones (tienda_id, correo, nombre)
  values (p_tienda, v_correo, trim(p_nombre))
  on conflict (tienda_id, correo) do update set nombre = excluded.nombre, creado = now()
  returning * into v_inv;

  return v_inv;
end;
$$;

-- La persona invitada acepta (con la cuenta del mismo correo, ya confirmada)
create or replace function public.aceptar_invitacion(p_invitacion uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_inv public.invitaciones;
begin
  select * into v_inv from public.invitaciones where id = p_invitacion and correo = public.mi_correo();
  if not found then
    raise exception 'Esa invitación ya no existe o es para otro correo';
  end if;
  if exists (select 1 from public.tiendas where owner_id = auth.uid()) then
    raise exception 'Esta cuenta ya tiene su propia tienda. Usa otro correo para ser cajero.';
  end if;
  if exists (select 1 from public.tienda_usuarios where user_id = auth.uid() and activo) then
    raise exception 'Esta cuenta ya es cajero de otra tienda';
  end if;

  insert into public.tienda_usuarios (tienda_id, user_id, nombre, correo)
  values (v_inv.tienda_id, auth.uid(), v_inv.nombre, v_inv.correo);
  delete from public.invitaciones where id = v_inv.id;

  return public.mi_acceso();
end;
$$;

create or replace function public.rechazar_invitacion(p_invitacion uuid)
returns void
language sql security definer set search_path = public
as $$
  delete from public.invitaciones where id = p_invitacion and correo = public.mi_correo()
$$;

-- El dueño quita el acceso a un cajero (su historial de ventas se conserva)
create or replace function public.quitar_usuario(p_usuario uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_tienda uuid;
begin
  select tienda_id into v_tienda from public.tienda_usuarios where id = p_usuario and activo;
  if v_tienda is null or not public.es_dueno(v_tienda) then
    raise exception 'Solo el dueño puede quitar usuarios';
  end if;
  update public.tienda_usuarios set activo = false, quitado = now() where id = p_usuario;
end;
$$;

-- ---------- 9. Importar productos desde Excel (solo el dueño) ----------
-- Si el código de barras ya existe (o, sin código, el mismo nombre), actualiza nombre,
-- precio, categoría, unidad, mínimo y costo. La existencia de un producto que ya existe
-- NO se cambia (para eso están las entradas). Los nuevos se crean con su existencia.
create or replace function public.importar_productos(p_tienda uuid, p_productos jsonb)
returns jsonb
language plpgsql security invoker set search_path = public
as $$
declare
  x jsonb;
  i int := 0;
  v_codigo text;
  v_nombre text;
  v_unidad text;
  v_precio numeric;
  v_id uuid;
  v_nuevos int := 0;
  v_actualizados int := 0;
begin
  if not public.es_dueno(p_tienda) then
    raise exception 'Solo el dueño puede importar productos';
  end if;
  if not public.suscripcion_activa(p_tienda) then
    raise exception 'Tu suscripción no está activa';
  end if;
  if jsonb_typeof(p_productos) <> 'array' or jsonb_array_length(p_productos) = 0 then
    raise exception 'El archivo no trae productos';
  end if;
  if jsonb_array_length(p_productos) > 5000 then
    raise exception 'Máximo 5,000 productos por archivo';
  end if;

  for x in select * from jsonb_array_elements(p_productos) loop
    i := i + 1;
    v_codigo := nullif(trim(x->>'codigo'), '');
    v_nombre := trim(coalesce(x->>'nombre', ''));
    v_unidad := nullif(x->>'unidad', '');
    v_precio := (x->>'precio')::numeric;
    if v_nombre = '' then
      raise exception 'Renglón %: falta el nombre', i;
    end if;
    if v_precio is null or v_precio <= 0 then
      raise exception 'Renglón % (%): el precio debe ser mayor a 0', i, v_nombre;
    end if;
    if v_unidad is not null and v_unidad not in ('pieza', 'kg') then
      raise exception 'Renglón % (%): la unidad debe ser pieza o kg', i, v_nombre;
    end if;

    v_id := null;
    if v_codigo is not null then
      select id into v_id from public.productos where tienda_id = p_tienda and codigo = v_codigo;
    else
      select id into v_id from public.productos
      where tienda_id = p_tienda and lower(nombre) = lower(v_nombre)
      order by creado limit 1;
    end if;

    if v_id is null then
      insert into public.productos (tienda_id, codigo, nombre, categoria, unidad, precio, existencia, minimo, costo)
      values (
        p_tienda, v_codigo, v_nombre, nullif(trim(x->>'categoria'), ''), coalesce(v_unidad, 'pieza'), v_precio,
        coalesce((x->>'existencia')::numeric, 0), coalesce((x->>'minimo')::numeric, 0), (x->>'costo')::numeric
      );
      v_nuevos := v_nuevos + 1;
    else
      update public.productos
      set nombre = v_nombre,
          precio = v_precio,
          unidad = coalesce(v_unidad, unidad),
          categoria = coalesce(nullif(trim(x->>'categoria'), ''), categoria),
          minimo = coalesce((x->>'minimo')::numeric, minimo),
          costo = coalesce((x->>'costo')::numeric, costo),
          actualizado = now()
      where id = v_id;
      v_actualizados := v_actualizados + 1;
    end if;
  end loop;

  return jsonb_build_object('nuevos', v_nuevos, 'actualizados', v_actualizados);
end;
$$;

-- ---------- 10. Permisos ----------
grant select on public.tienda_usuarios to authenticated;
grant select, delete on public.invitaciones to authenticated;
grant execute on function public.es_dueno(uuid) to authenticated;
grant execute on function public.mi_correo() to authenticated;
grant execute on function public.mi_acceso() to authenticated;
grant execute on function public.invitar_cajero(uuid, text, text) to authenticated;
grant execute on function public.aceptar_invitacion(uuid) to authenticated;
grant execute on function public.rechazar_invitacion(uuid) to authenticated;
grant execute on function public.quitar_usuario(uuid) to authenticated;
grant execute on function public.anular_corte(uuid, text) to authenticated;
grant execute on function public.importar_productos(uuid, jsonb) to authenticated;
