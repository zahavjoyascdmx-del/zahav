-- Se quita la tarea "calentar-inicio" (20261222_calentar_inicio.sql): no ayudaba. Cada corrida de pg_cron abre una
-- conexión nueva (tardaba 5–10 s) y lo que "aprende" se pierde al cerrarla; las conexiones de la app no ganaban nada
-- y gastaba procesador de la base chica cada 4 minutos. La apertura rápida se resolvió en la app (lib/panel-inicio.ts).
select cron.unschedule('calentar-inicio') where exists (select 1 from cron.job where jobname = 'calentar-inicio');
drop function if exists private.calentar_inicio();
