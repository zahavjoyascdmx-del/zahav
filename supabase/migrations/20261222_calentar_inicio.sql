-- Mantener "despierta" la base para que el Resumen abra rápido.
--
-- Por qué: en la base chica (Micro), después de un rato sin uso, la primera consulta tarda mucho aunque los datos
-- quepan en memoria (el 22-dic: el Resumen tardó 8.5 s la primera vez y 0.4 s la segunda; el 21-dic varias
-- consultas pasaron de 8 s y se cancelaron). Cada 4 minutos se corren las mismas 2 consultas del Resumen y se
-- descarta el resultado, así lo que usa el Resumen sigue en memoria cuando alguien abre la app.
-- Costo: ~1.5 s de procesador cada 4 minutos (menos del 1%).

create or replace function private.calentar_inicio()
returns void
language plpgsql
set search_path = public
as $$
declare
  h date := (now() at time zone 'America/Mexico_City')::date;
  e text;
begin
  -- Las consultas del Resumen piden un usuario autorizado: se usa el primero de la lista, solo para leer.
  select email into e from public.allowed_users order by email limit 1;
  if e is null then return; end if;
  perform set_config('request.jwt.claims', json_build_object('email', e, 'role', 'authenticated')::text, true);
  perform public.panel_inicio_resumen(h, (date_trunc('month', h) - interval '1 month')::date);
  perform public.panel_inicio_pendientes(h, null, date_trunc('month', h)::date);
end $$;

revoke all on function private.calentar_inicio() from public, anon, authenticated;

select cron.unschedule('calentar-inicio') where exists (select 1 from cron.job where jobname = 'calentar-inicio');
select cron.schedule('calentar-inicio', '*/4 * * * *', 'select private.calentar_inicio()');
