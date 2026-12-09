-- =========================================================
-- Orbe Tienda · Prueba gratis de 7 días y costo en cada venta (para ganancias)
-- Va DESPUÉS de 10_devoluciones.sql. Se puede correr más de una vez.
-- Copia TODO este archivo, pégalo en Supabase > SQL Editor > New query y da "Run".
-- =========================================================

-- ---------- 1. Prueba gratis ----------
-- Cada tienda nueva empieza con 7 días de prueba, sin tarjeta, con todo lo del plan Plus (5 cajas).
-- Se guarda en la misma tabla de suscripciones: estado 'prueba' y periodo_fin = fin de la prueba.
-- Cuando paga, el aviso de Stripe reemplaza estos datos con los de su suscripción.

create or replace function public.suscripcion_activa(t uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.suscripciones s
    where s.tienda_id = t
      and (
        (s.estado in ('active', 'trialing', 'past_due')
          and (s.periodo_fin is null or s.periodo_fin > now() - interval '2 days'))
        or (s.estado = 'prueba' and s.periodo_fin > now())
      )
  )
$$;

grant execute on function public.suscripcion_activa(uuid) to authenticated;

-- Al crear una tienda, se le da su prueba
create or replace function public.dar_prueba()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.suscripciones (tienda_id, estado, plan, nivel, periodo_fin)
  values (new.id, 'prueba', 'prueba', 'plus', now() + interval '7 days')
  on conflict (tienda_id) do nothing;
  return new;
end;
$$;

drop trigger if exists tienda_con_prueba on public.tiendas;
create trigger tienda_con_prueba
  after insert on public.tiendas
  for each row execute function public.dar_prueba();

-- Tiendas que ya existían y nunca pagaron (ni son de cortesía): también reciben sus 7 días, desde hoy.
-- Solo pasa una vez: después ya tienen su fila con estado 'prueba'.
insert into public.suscripciones (tienda_id, estado, plan, nivel, periodo_fin)
select t.id, 'prueba', 'prueba', 'plus', now() + interval '7 days'
from public.tiendas t
where not exists (select 1 from public.suscripciones s where s.tienda_id = t.id)
on conflict (tienda_id) do nothing;

update public.suscripciones
set estado = 'prueba', plan = 'prueba', nivel = 'plus', periodo_fin = now() + interval '7 days', actualizado = now()
where stripe_subscription_id is null
  and coalesce(plan, '') not in ('cortesia', 'prueba')
  and estado not in ('active', 'trialing', 'past_due', 'prueba');

-- ---------- 2. Costo de cada producto vendido ----------
-- Se guarda el costo unitario al momento de la venta, para que la ganancia no cambie
-- cuando después sube o baja el costo del producto.
alter table public.venta_partidas add column if not exists costo numeric(10,2);

create or replace function public.poner_costo_partida()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.costo is null and new.producto_id is not null then
    select p.costo into new.costo from public.productos p where p.id = new.producto_id;
  end if;
  return new;
end;
$$;

drop trigger if exists partida_con_costo on public.venta_partidas;
create trigger partida_con_costo
  before insert on public.venta_partidas
  for each row execute function public.poner_costo_partida();

-- Ventas de antes: se usa el costo que el producto tiene hoy (es una aproximación)
update public.venta_partidas vp
set costo = p.costo
from public.productos p
where vp.producto_id = p.id
  and vp.costo is null
  and p.costo is not null;
