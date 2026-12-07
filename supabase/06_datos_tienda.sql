-- =========================================================
-- Orbe Tienda · Datos de la tienda para el ticket impreso
-- Copia TODO este archivo, pégalo en Supabase > SQL Editor > New query y da "Run".
-- =========================================================

alter table public.tiendas add column if not exists direccion text;
alter table public.tiendas add column if not exists telefono text;
alter table public.tiendas add column if not exists mensaje_ticket text default '¡Gracias por su compra!';
alter table public.tiendas add column if not exists ancho_ticket int not null default 58;

alter table public.tiendas drop constraint if exists tiendas_ancho_ticket_check;
alter table public.tiendas add constraint tiendas_ancho_ticket_check check (ancho_ticket in (58, 80));

-- Las tiendas que ya existen también llevan el mensaje de agradecimiento
update public.tiendas set mensaje_ticket = '¡Gracias por su compra!' where mensaje_ticket is null;
