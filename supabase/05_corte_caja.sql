-- =========================================================
-- Orbe Tienda · Corte de caja
-- Copia TODO este archivo, pégalo en Supabase > SQL Editor > New query y da "Run".
-- =========================================================
--
-- Cómo funciona:
--  * La "caja abierta" va desde el último corte hasta ahora.
--  * Efectivo esperado = fondo inicial + ventas en efectivo + abonos de fiado
--                        + entradas de efectivo − salidas de efectivo.
--  * Al hacer el corte se cuenta el dinero, se guarda la diferencia
--    (sobrante o faltante) y se indica cuánto se queda de fondo para el siguiente.

-- Entradas y salidas de efectivo (pago a proveedores, gastos, cambio que se agrega…)
create table public.movimientos_caja (
  id uuid primary key default gen_random_uuid(),
  tienda_id uuid not null references public.tiendas(id) on delete cascade,
  tipo text not null check (tipo in ('entrada', 'salida')),
  monto numeric(10,2) not null check (monto > 0),
  concepto text not null check (length(trim(concepto)) > 0),
  fecha timestamptz not null default now()
);

create index movimientos_caja_tienda_fecha on public.movimientos_caja (tienda_id, fecha desc);

-- Cortes de caja ya cerrados
create table public.cortes (
  id uuid primary key default gen_random_uuid(),
  tienda_id uuid not null references public.tiendas(id) on delete cascade,
  folio int not null,
  desde timestamptz not null,
  hasta timestamptz not null,
  fondo_inicial numeric(12,2) not null default 0,
  num_ventas int not null default 0,
  ventas_efectivo numeric(12,2) not null default 0,
  ventas_fiado numeric(12,2) not null default 0,
  abonos numeric(12,2) not null default 0,
  entradas numeric(12,2) not null default 0,
  salidas numeric(12,2) not null default 0,
  esperado numeric(12,2) not null,
  contado numeric(12,2) not null check (contado >= 0),
  diferencia numeric(12,2) not null,            -- contado − esperado (negativo = faltante)
  fondo_siguiente numeric(12,2) not null default 0 check (fondo_siguiente >= 0),
  retiro numeric(12,2) not null default 0,       -- lo que se saca de la caja: contado − fondo
  conteo jsonb,                                  -- billetes y monedas: {"500": 2, "200": 3, …}
  notas text,
  creado_por uuid default auth.uid(),
  unique (tienda_id, folio)
);

create index cortes_tienda_hasta on public.cortes (tienda_id, hasta desc);

-- Seguridad: ver lo de mi tienda; registrar solo con suscripción activa
alter table public.movimientos_caja enable row level security;
alter table public.cortes enable row level security;

create policy "Ver movimientos de caja de mi tienda" on public.movimientos_caja
  for select using (public.es_mi_tienda(tienda_id));
create policy "Registrar movimientos de caja con suscripción activa" on public.movimientos_caja
  for insert with check (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id));

create policy "Ver cortes de mi tienda" on public.cortes
  for select using (public.es_mi_tienda(tienda_id));
-- Los cortes solo se crean con la función registrar_corte (no hay insert directo)

-- ¿Desde cuándo está abierta la caja? Desde el último corte.
-- Si nunca se ha hecho un corte: desde el inicio del día de hoy (hora del centro de México),
-- o desde el primer movimiento de caja si es anterior.
create or replace function public.caja_abierta_desde(t uuid)
returns timestamptz
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select max(hasta) from public.cortes where tienda_id = t),
    least(
      date_trunc('day', now() at time zone 'America/Mexico_City') at time zone 'America/Mexico_City',
      coalesce((select min(fecha) from public.movimientos_caja where tienda_id = t), 'infinity'::timestamptz)
    )
  )
$$;

-- Solo se puede borrar una entrada/salida mientras su caja siga abierta
create policy "Borrar movimientos de caja abierta" on public.movimientos_caja
  for delete using (
    public.es_mi_tienda(tienda_id)
    and public.suscripcion_activa(tienda_id)
    and fecha > public.caja_abierta_desde(tienda_id)
  );

-- Resumen de la caja abierta (lo que se muestra antes de hacer el corte)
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
  if not public.es_mi_tienda(p_tienda) then
    raise exception 'No tienes acceso a esta tienda';
  end if;

  v_desde := public.caja_abierta_desde(p_tienda);

  select coalesce((select fondo_siguiente from public.cortes
                   where tienda_id = p_tienda order by hasta desc limit 1), 0)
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

-- Hacer el corte: guarda el resumen, lo contado y el fondo que se queda
create or replace function public.registrar_corte(
  p_tienda uuid,
  p_contado numeric,
  p_fondo_siguiente numeric,
  p_conteo jsonb default null,
  p_notas text default null
)
returns public.cortes
-- security definer: los cortes solo se pueden crear con esta función (calcula todo aquí mismo)
language plpgsql security definer set search_path = public
as $$
declare
  r jsonb;
  v_folio int;
  v_corte public.cortes;
  v_ahora timestamptz := now();
begin
  if not public.es_mi_tienda(p_tienda) then
    raise exception 'No tienes acceso a esta tienda';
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

  -- Evita dos cortes al mismo tiempo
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

-- Permisos (solo usuarios que iniciaron sesión)
grant select, insert, delete on public.movimientos_caja to authenticated;
grant select on public.cortes to authenticated;
grant execute on function public.caja_abierta_desde(uuid) to authenticated;
grant execute on function public.resumen_caja(uuid) to authenticated;
grant execute on function public.registrar_corte(uuid, numeric, numeric, jsonb, text) to authenticated;
