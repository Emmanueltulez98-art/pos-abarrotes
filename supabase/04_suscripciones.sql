-- =========================================================
-- Orbe Tienda · Suscripciones (cobro con Stripe)
-- Copia TODO este archivo, pégalo en Supabase > SQL Editor > New query y da "Run".
-- =========================================================

-- Una suscripción por tienda. Solo la función stripe-webhook (con la llave de servicio)
-- escribe aquí; los usuarios únicamente pueden leer la de su tienda.
create table public.suscripciones (
  tienda_id uuid primary key references public.tiendas(id) on delete cascade,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  estado text not null default 'incompleta',   -- active, past_due, canceled, incomplete… (los de Stripe)
  plan text,                                   -- 'mensual' | 'anual' | 'cortesia'
  periodo_fin timestamptz,                     -- hasta cuándo está pagado (vacío en cortesía)
  cancelar_al_final boolean not null default false,
  actualizado timestamptz not null default now()
);

alter table public.suscripciones enable row level security;

create policy "Veo la suscripción de mi tienda" on public.suscripciones
  for select using (public.es_mi_tienda(tienda_id));

grant select on public.suscripciones to authenticated;
-- Las funciones de Stripe (crear-checkout y stripe-webhook) escriben aquí con la llave de servicio
grant select, insert, update, delete on public.suscripciones to service_role;

-- ¿La tienda puede operar? Activa, o con un cobro en reintento (past_due),
-- con 2 días de margen por si el aviso de renovación de Stripe tarda.
create or replace function public.suscripcion_activa(t uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.suscripciones s
    where s.tienda_id = t
      and s.estado in ('active', 'trialing', 'past_due')
      and (s.periodo_fin is null or s.periodo_fin > now() - interval '2 days')
  )
$$;

grant execute on function public.suscripcion_activa(uuid) to authenticated;

-- Modo "solo consulta": sin suscripción activa se puede VER todo,
-- pero no vender, registrar entradas ni cambiar productos.
drop policy "Productos de mi tienda" on public.productos;
create policy "Ver productos de mi tienda" on public.productos
  for select using (public.es_mi_tienda(tienda_id));
create policy "Cambiar productos con suscripción activa" on public.productos
  for insert with check (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Editar productos con suscripción activa" on public.productos
  for update using (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id))
  with check (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Borrar productos con suscripción activa" on public.productos
  for delete using (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id));

drop policy "Ventas de mi tienda" on public.ventas;
create policy "Ver ventas de mi tienda" on public.ventas
  for select using (public.es_mi_tienda(tienda_id));
create policy "Vender con suscripción activa" on public.ventas
  for insert with check (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Cambiar ventas con suscripción activa" on public.ventas
  for update using (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id))
  with check (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Borrar ventas con suscripción activa" on public.ventas
  for delete using (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id));

drop policy "Entradas de mi tienda" on public.entradas;
create policy "Ver entradas de mi tienda" on public.entradas
  for select using (public.es_mi_tienda(tienda_id));
create policy "Registrar entradas con suscripción activa" on public.entradas
  for insert with check (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Cambiar entradas con suscripción activa" on public.entradas
  for update using (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id))
  with check (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id));
create policy "Borrar entradas con suscripción activa" on public.entradas
  for delete using (public.es_mi_tienda(tienda_id) and public.suscripcion_activa(tienda_id));

-- Cortesía: las tiendas que YA existen (la tuya y la del piloto) siguen funcionando sin pagar.
-- Las tiendas nuevas tendrán que suscribirse.
insert into public.suscripciones (tienda_id, estado, plan, periodo_fin)
select id, 'active', 'cortesia', null from public.tiendas
on conflict (tienda_id) do nothing;

-- Para dar cortesía a una tienda más adelante (cambia el nombre):
-- insert into public.suscripciones (tienda_id, estado, plan, periodo_fin)
-- select id, 'active', 'cortesia', null from public.tiendas where nombre = 'Nombre de la tienda'
-- on conflict (tienda_id) do update set estado = 'active', plan = 'cortesia', periodo_fin = null;
