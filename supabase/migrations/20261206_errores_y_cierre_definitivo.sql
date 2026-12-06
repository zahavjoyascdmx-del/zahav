-- Tanda 3: errores de la app y cierre definitivo.
--  1) app_errores: lo que vio la persona (pantalla de error o falla al guardar), por 90 días. Sin datos sensibles:
--     solo fecha, origen, página, mensaje recortado, código de soporte y tipo de dispositivo.
--     registrar_error() la llena (también sin sesión, para registrar justo los "sesión vencida"), con tope por hora.
--  2) cierres_mes: el cierre DEFINITIVO de cada mes se guarda a partir del día 7 del mes siguiente y ya no cambia.
--     cierre_utilidad() regresa la utilidad guardada si el mes ya está cerrado; si no, la calcula (cierre_utilidad_calc).
begin;

-- 1) errores
create table if not exists public.app_errores (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  origen text not null check (origen in ('pantalla', 'accion', 'global')),
  pagina text,
  mensaje text,
  digest text,
  dispositivo text
);
create index if not exists app_errores_fecha on public.app_errores (created_at desc);
alter table public.app_errores enable row level security;
drop policy if exists allowed_all on public.app_errores;
create policy allowed_all on public.app_errores for all to authenticated using ((select public.is_allowed())) with check ((select public.is_allowed()));

create or replace function public.registrar_error(p_origen text, p_pagina text, p_mensaje text, p_digest text default null, p_dispositivo text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_origen not in ('pantalla', 'accion', 'global') then return; end if;
  -- tope: no más de 300 errores por hora (evita que alguien llene la tabla)
  if (select count(*) from public.app_errores where created_at > now() - interval '1 hour') >= 300 then return; end if;
  insert into public.app_errores (origen, pagina, mensaje, digest, dispositivo)
  values (p_origen, left(p_pagina, 200), left(p_mensaje, 300), left(p_digest, 60), left(p_dispositivo, 30));
  delete from public.app_errores where created_at < now() - interval '90 days';
end $$;
revoke execute on function public.registrar_error(text, text, text, text, text) from public;
grant execute on function public.registrar_error(text, text, text, text, text) to anon, authenticated;

-- 2) cierre definitivo
create table if not exists public.cierres_mes (
  mes date primary key check (mes = date_trunc('month', mes)::date),
  datos jsonb not null,
  cerrado_at timestamptz not null default now()
);
alter table public.cierres_mes enable row level security;
drop policy if exists allowed_all on public.cierres_mes;
create policy allowed_all on public.cierres_mes for all to authenticated using ((select public.is_allowed())) with check ((select public.is_allowed()));

-- La utilidad tal como se calcula hoy: la función actual (20261204_utilidad_iva_devoluciones) cambia de nombre,
-- sin cambiar su fórmula, y cierre_utilidad pasa a revisar primero si el mes ya está cerrado.
alter function public.cierre_utilidad(date) rename to cierre_utilidad_calc;

-- Si el mes ya tiene cierre definitivo, su utilidad es la guardada (ya no cambia); si no, se calcula.
create or replace function public.cierre_utilidad(p_mes date)
returns jsonb language sql stable set search_path = public as $$
  select coalesce(
    (select c.datos->'utilidad' || jsonb_build_object('definitivo', true, 'cerrado_at', c.cerrado_at)
       from public.cierres_mes c where c.mes = date_trunc('month', p_mes)::date),
    public.cierre_utilidad_calc(p_mes))
$$;

-- Guarda el cierre definitivo de un mes, solo desde el día 7 del mes siguiente y una sola vez. Respeta RLS.
create or replace function public.cierre_guardar(p_mes date)
returns boolean language plpgsql volatile set search_path = public as $$
declare v_mes date := date_trunc('month', p_mes)::date;
begin
  if (now() at time zone 'America/Mexico_City')::date < (v_mes + interval '1 month' + interval '6 days')::date then return false; end if;
  if exists (select 1 from public.cierres_mes where mes = v_mes) then return false; end if;
  insert into public.cierres_mes (mes, datos) values (v_mes, public.cierre_mes(v_mes)) on conflict (mes) do nothing;
  return true;
end $$;
revoke execute on function public.cierre_guardar(date) from anon;
revoke execute on function public.cierre_utilidad_calc(date) from anon;
revoke execute on function public.cierre_utilidad(date) from anon;

commit;
