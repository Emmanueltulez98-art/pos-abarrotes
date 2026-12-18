-- Orbe Tienda · Beta gratis (17 dic 2026)
-- Durante la beta todas las tiendas pueden operar sin pagar.
-- Cada tienda tiene 2 cajas (el dueño + 1 cajero). Los apoyos son voluntarios
-- y se reciben con una liga de Stripe fuera de la app; no cambian nada aquí.
-- Para volver a cobrar más adelante, basta con correr de nuevo la función
-- suscripcion_activa de 11_prueba_ganancias.sql.

-- 1. Toda tienda que existe está activa
create or replace function public.suscripcion_activa(t uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.tiendas where id = t)
$$;

grant execute on function public.suscripcion_activa(uuid) to authenticated;

-- 2. Dos cajas por tienda, para todas
create or replace function public.limite_cajas(t uuid)
returns int
language sql stable security definer set search_path = public
as $$
  select 2
$$;

grant execute on function public.limite_cajas(uuid) to authenticated;

-- 3. Mensajes sin planes al invitar y al aceptar
create or replace function public.invitar_cajero(p_tienda uuid, p_correo text, p_nombre text)
returns public.invitaciones
language plpgsql security definer set search_path = public
as $$
declare
  v_correo text := lower(trim(coalesce(p_correo, '')));
  v_inv public.invitaciones;
  v_limite int := public.limite_cajas(p_tienda);
begin
  if not public.es_dueno(p_tienda) then
    raise exception 'Solo el dueño puede invitar usuarios';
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
  -- Las invitaciones pendientes también apartan caja (si ya estaba invitado, solo se actualiza)
  if not exists (select 1 from public.invitaciones where tienda_id = p_tienda and correo = v_correo)
     and public.cajas_usadas(p_tienda) + (select count(*) from public.invitaciones where tienda_id = p_tienda) >= v_limite then
    raise exception 'Durante la beta cada tienda tiene % cajas contándote a ti. Quita un usuario o cancela una invitación para invitar a otro.', v_limite;
  end if;

  insert into public.invitaciones (tienda_id, correo, nombre)
  values (p_tienda, v_correo, trim(p_nombre))
  on conflict (tienda_id, correo) do update set nombre = excluded.nombre, creado = now()
  returning * into v_inv;

  return v_inv;
end;
$$;

grant execute on function public.invitar_cajero(uuid, text, text) to authenticated;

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

  perform pg_advisory_xact_lock(hashtext('cajas:' || v_inv.tienda_id::text));
  if public.cajas_usadas(v_inv.tienda_id) >= public.limite_cajas(v_inv.tienda_id) then
    raise exception 'La tienda ya ocupó sus 2 cajas. Avísale al dueño.';
  end if;

  insert into public.tienda_usuarios (tienda_id, user_id, nombre, correo)
  values (v_inv.tienda_id, auth.uid(), v_inv.nombre, v_inv.correo);
  delete from public.invitaciones where id = v_inv.id;

  return public.mi_acceso();
end;
$$;

grant execute on function public.aceptar_invitacion(uuid) to authenticated;

-- 4. Revisión: tiendas que hoy tienen más de 2 cajas (venían de la prueba como Plus).
--    Sus cajeros no podrán entrar hasta que el dueño quite usuarios en "Usuarios".
select t.nombre, public.cajas_usadas(t.id) as cajas_usadas
from public.tiendas t
where public.cajas_usadas(t.id) > 2;
