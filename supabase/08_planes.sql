-- =========================================================
-- Orbe Tienda · Planes Básico y Plus (límite de cajas)
-- Va después de 07_usuarios.sql. Copia TODO este archivo, pégalo en
-- Supabase > SQL Editor > New query y da "Run". Se puede correr más de una vez.
-- =========================================================
--
-- Cada usuario que entra a la tienda ocupa una "caja" (el dueño cuenta como 1).
--  * Plan Básico ($149/mes, $1,490/año): 2 cajas (dueño + 1 cajero)
--  * Plan Plus   ($249/mes, $2,499/año): 5 cajas (dueño + 4 cajeros)
-- Si una tienda tiene más cajeros de los que permite su plan (por ejemplo, bajó de
-- Plus a Básico), NINGÚN cajero puede entrar hasta que el dueño quite a los que sobran
-- o vuelva a Plus. El dueño siempre puede entrar.

-- ---------- 1. Nivel del plan ----------
alter table public.suscripciones add column if not exists nivel text not null default 'basico';
alter table public.suscripciones drop constraint if exists suscripciones_nivel_check;
alter table public.suscripciones add constraint suscripciones_nivel_check check (nivel in ('basico', 'plus'));

-- Las tiendas de cortesía quedan como Plus
update public.suscripciones set nivel = 'plus' where plan = 'cortesia';

-- ---------- 2. Cajas permitidas y usadas ----------
create or replace function public.limite_cajas(t uuid)
returns int
language sql stable security definer set search_path = public
as $$
  select case when coalesce((select nivel from public.suscripciones where tienda_id = t), 'basico') = 'plus' then 5 else 2 end
$$;

-- El dueño + los cajeros activos
create or replace function public.cajas_usadas(t uuid)
returns int
language sql stable security definer set search_path = public
as $$
  select 1 + (select count(*)::int from public.tienda_usuarios where tienda_id = t and activo)
$$;

create or replace function public.tienda_excedida(t uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.cajas_usadas(t) > public.limite_cajas(t)
$$;

-- ---------- 3. Los cajeros solo entran si la tienda no rebasa su plan ----------
create or replace function public.es_mi_tienda(t uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.es_dueno(t)
      or (
        exists (select 1 from public.tienda_usuarios u where u.tienda_id = t and u.user_id = auth.uid() and u.activo)
        and not public.tienda_excedida(t)
      )
$$;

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
    return jsonb_build_object(
      'rol', v_miembro.rol,
      'nombre', v_miembro.nombre,
      'tienda', to_jsonb(v_tienda),
      'excedida', public.tienda_excedida(v_miembro.tienda_id)
    );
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

-- ---------- 4. Invitar y aceptar respetan el límite ----------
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
  -- Las invitaciones pendientes también apartan caja (si ya estaba invitado, solo se actualiza)
  if not exists (select 1 from public.invitaciones where tienda_id = p_tienda and correo = v_correo)
     and public.cajas_usadas(p_tienda) + (select count(*) from public.invitaciones where tienda_id = p_tienda) >= v_limite then
    raise exception 'Tu plan incluye % cajas contándote a ti. Para agregar más, cambia al plan Plus.', v_limite;
  end if;

  insert into public.invitaciones (tienda_id, correo, nombre)
  values (p_tienda, v_correo, trim(p_nombre))
  on conflict (tienda_id, correo) do update set nombre = excluded.nombre, creado = now()
  returning * into v_inv;

  return v_inv;
end;
$$;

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
    raise exception 'La tienda ya ocupó todas las cajas de su plan. Avísale al dueño.';
  end if;

  insert into public.tienda_usuarios (tienda_id, user_id, nombre, correo)
  values (v_inv.tienda_id, auth.uid(), v_inv.nombre, v_inv.correo);
  delete from public.invitaciones where id = v_inv.id;

  return public.mi_acceso();
end;
$$;

-- ---------- 5. Permisos ----------
grant execute on function public.limite_cajas(uuid) to authenticated;
grant execute on function public.cajas_usadas(uuid) to authenticated;
grant execute on function public.tienda_excedida(uuid) to authenticated;
