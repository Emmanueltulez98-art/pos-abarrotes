-- =========================================================
-- Orbe Tienda · Una cuenta, un equipo
-- Va después de 08_planes.sql. Copia TODO este archivo, pégalo en
-- Supabase > SQL Editor > New query y da "Run". Se puede correr más de una vez.
-- =========================================================
--
-- Cada cuenta puede estar abierta en pocos equipos a la vez:
--  * Cajero: 1 equipo.
--  * Dueño: 2 equipos (por ejemplo, la computadora de la caja y su celular).
-- Si la cuenta se abre en un equipo más, la app pregunta "¿Usar aquí?" y, si acepta,
-- se cierra en el equipo que lleva más tiempo sin usarse. El equipo que quedó fuera
-- ya no puede ver ni registrar nada (lo revisan las reglas de seguridad).
--
-- Cada inicio de sesión de Supabase tiene un "session_id" que viene dentro del token;
-- ese es el que se guarda aquí. Nadie lo puede inventar.

-- ---------- 1. Sesiones activas ----------
create table if not exists public.sesiones_activas (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  dispositivo text,            -- identificador que guarda el navegador
  descripcion text,            -- "Chrome en Windows", "Safari en iPhone"…
  desde timestamptz not null default now(),
  ultimo_uso timestamptz not null default now(),
  primary key (user_id, session_id)
);

alter table public.sesiones_activas enable row level security;
-- Nadie la lee ni la escribe directo: solo con las funciones de abajo.

-- El inicio de sesión de este token
create or replace function public.mi_sesion()
returns uuid
language sql stable
as $$
  select nullif(auth.jwt()->>'session_id', '')::uuid
$$;

-- ¿Cuántos equipos puede tener abiertos esta cuenta?
create or replace function public.limite_equipos()
returns int
language sql stable security definer set search_path = public
as $$
  select case when exists (select 1 from public.tiendas where owner_id = auth.uid()) then 2 else 1 end
$$;

-- ¿Este equipo sigue autorizado? (Si la cuenta todavía no registra ningún equipo, sí.)
create or replace function public.sesion_vigente()
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.mi_sesion() is null
      or not exists (select 1 from public.sesiones_activas where user_id = auth.uid())
      or exists (select 1 from public.sesiones_activas where user_id = auth.uid() and session_id = public.mi_sesion())
$$;

-- ---------- 2. Usar la cuenta en este equipo ----------
-- p_forzar = false: si ya no hay lugar, NO cierra nada y regresa los otros equipos para preguntar.
-- p_forzar = true: cierra los equipos que lleven más tiempo sin usarse hasta que haya lugar.
create or replace function public.usar_sesion(p_dispositivo text, p_descripcion text, p_forzar boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_sesion uuid := public.mi_sesion();
  v_limite int := public.limite_equipos();
  v_otras int;
begin
  if auth.uid() is null then
    raise exception 'Inicia sesión';
  end if;
  if v_sesion is null then
    return jsonb_build_object('ok', true);
  end if;

  perform pg_advisory_xact_lock(hashtext('sesiones:' || auth.uid()::text));

  -- Equipos olvidados (más de 30 días sin uso) ya no cuentan
  delete from public.sesiones_activas where user_id = auth.uid() and ultimo_uso < now() - interval '30 days';
  -- Si este mismo navegador tenía una sesión anterior (salió y volvió a entrar), se reemplaza
  delete from public.sesiones_activas
  where user_id = auth.uid() and session_id <> v_sesion and p_dispositivo is not null and dispositivo = p_dispositivo;

  if exists (select 1 from public.sesiones_activas where user_id = auth.uid() and session_id = v_sesion) then
    update public.sesiones_activas
    set ultimo_uso = now(), dispositivo = coalesce(p_dispositivo, dispositivo), descripcion = coalesce(p_descripcion, descripcion)
    where user_id = auth.uid() and session_id = v_sesion;
    return jsonb_build_object('ok', true, 'limite', v_limite);
  end if;

  select count(*) into v_otras from public.sesiones_activas where user_id = auth.uid();
  if v_otras >= v_limite then
    if not p_forzar then
      return jsonb_build_object(
        'ok', false,
        'limite', v_limite,
        'otras', (
          select jsonb_agg(jsonb_build_object('descripcion', descripcion, 'ultimo_uso', ultimo_uso) order by ultimo_uso)
          from public.sesiones_activas where user_id = auth.uid()
        )
      );
    end if;
    delete from public.sesiones_activas
    where (user_id, session_id) in (
      select user_id, session_id from public.sesiones_activas
      where user_id = auth.uid()
      order by ultimo_uso
      limit v_otras - v_limite + 1
    );
  end if;

  insert into public.sesiones_activas (user_id, session_id, dispositivo, descripcion)
  values (auth.uid(), v_sesion, p_dispositivo, p_descripcion);
  return jsonb_build_object('ok', true, 'limite', v_limite);
end;
$$;

-- La app avisa cada minuto que sigue en uso. Regresa false si este equipo ya quedó fuera.
create or replace function public.tocar_sesion()
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if public.mi_sesion() is null then
    return true;
  end if;
  update public.sesiones_activas set ultimo_uso = now()
  where user_id = auth.uid() and session_id = public.mi_sesion();
  return found or not exists (select 1 from public.sesiones_activas where user_id = auth.uid());
end;
$$;

-- Al salir, se libera el lugar de este equipo
create or replace function public.cerrar_mi_sesion()
returns void
language sql security definer set search_path = public
as $$
  delete from public.sesiones_activas where user_id = auth.uid() and session_id = public.mi_sesion()
$$;

-- ---------- 3. Las reglas de seguridad piden un equipo autorizado ----------
create or replace function public.es_dueno(t uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.tiendas where id = t and owner_id = auth.uid())
     and public.sesion_vigente()
$$;

create or replace function public.es_mi_tienda(t uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.sesion_vigente()
     and (
       exists (select 1 from public.tiendas where id = t and owner_id = auth.uid())
       or (
         exists (select 1 from public.tienda_usuarios u where u.tienda_id = t and u.user_id = auth.uid() and u.activo)
         and not public.tienda_excedida(t)
       )
     )
$$;

drop policy if exists "Mis tiendas" on public.tiendas;
create policy "Mis tiendas" on public.tiendas
  for all using (owner_id = auth.uid() and public.sesion_vigente())
  with check (owner_id = auth.uid() and public.sesion_vigente());

-- ---------- 4. Permisos ----------
grant execute on function public.mi_sesion() to authenticated;
grant execute on function public.limite_equipos() to authenticated;
grant execute on function public.sesion_vigente() to authenticated;
grant execute on function public.usar_sesion(text, text, boolean) to authenticated;
grant execute on function public.tocar_sesion() to authenticated;
grant execute on function public.cerrar_mi_sesion() to authenticated;
