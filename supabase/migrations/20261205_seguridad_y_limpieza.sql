-- Tanda 2: seguridad, topes de 1,000 filas, historial de reputación y limpieza. Una sola migración.
-- Todo es aditivo o de permisos, salvo borrar dos funciones de prueba (_tmp_test, _tmp_test3) y el historial
-- de cron de más de 14 días.

-- ============================================================ 1. Vistas: que respeten RLS de quien consulta
alter view public.v_pagos set (security_invoker = true);
alter view public.v_ordenes set (security_invoker = true);
alter view public.v_ventas set (security_invoker = true);
revoke select on public.v_ingresos_full, public.v_reclamos from anon;

-- ============================================================ 2. Funciones: anon y PUBLIC sin EXECUTE
drop function if exists public._tmp_test();
drop function if exists public._tmp_test3();

do $$
declare
  r record;
  -- Únicas que se llaman sin sesión (páginas públicas y la llave del cierre); is_allowed la usan las políticas.
  abiertas text[] := array['pedido_por_token', 'recibo_por_token', 'catalogo_publico', 'is_allowed', 'cierre_mes_llave'];
begin
  for r in
    select p.oid, p.proname, pg_get_function_identity_arguments(p.oid) args
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind in ('f', 'p')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    -- Conservar lo que hoy tienen authenticated y service_role (muchas lo tienen solo por PUBLIC).
    if has_function_privilege('authenticated', r.oid, 'execute') then
      execute format('grant execute on function public.%I(%s) to authenticated', r.proname, r.args);
    end if;
    if has_function_privilege('service_role', r.oid, 'execute') then
      execute format('grant execute on function public.%I(%s) to service_role', r.proname, r.args);
    end if;
    if not (r.proname = any (abiertas)) then
      execute format('revoke execute on function public.%I(%s) from public, anon', r.proname, r.args);
    end if;
  end loop;
end $$;

-- Las funciones nuevas ya no quedan abiertas a anon.
alter default privileges for role postgres in schema public revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon;

-- ============================================================ 3. Enlaces públicos: solo lo que usa el PDF
-- Antes devolvían la fila completa (costo, gramos, proveedor del oro, costo de piedra...).
create or replace function public.pedido_por_token(p_token uuid)
returns jsonb language sql stable security definer set search_path to 'public'
as $function$
  select jsonb_build_object(
    'venta', (select jsonb_build_object(
                'id', s.id, 'fecha', s.fecha, 'canal', s.canal, 'cliente', s.cliente, 'telefono', s.telefono,
                'product_id', s.product_id, 'descripcion', s.descripcion, 'talla', s.talla, 'kilates', s.kilates,
                'color', s.color, 'piedra', s.piedra, 'precio_total', s.precio_total, 'pagado', s.pagado,
                'entrega_estimada', s.entrega_estimada, 'estado', s.estado, 'notas', s.notas,
                'products', case when p.id is null then null else jsonb_build_object('name', p.name) end)
              from public.direct_sales s left join public.products p on p.id = s.product_id where s.share_token = p_token),
    'pagos', (select coalesce(jsonb_agg(jsonb_build_object('id', pg.id, 'sale_id', pg.sale_id, 'fecha', pg.fecha,
                'monto', pg.monto, 'metodo', pg.metodo, 'nota', pg.nota) order by pg.fecha, pg.id), '[]'::jsonb)
              from public.direct_sale_payments pg where pg.sale_id = (select id from public.direct_sales where share_token = p_token)),
    'negocio', (select value from public.settings where key = 'negocio')
  )
  where exists (select 1 from public.direct_sales where share_token = p_token);
$function$;

create or replace function public.recibo_por_token(p_token uuid)
returns jsonb language sql stable security definer set search_path to 'public'
as $function$
  select jsonb_build_object(
    'venta', (select jsonb_build_object(
                'id', s.id, 'fecha', s.fecha, 'canal', s.canal, 'cliente', s.cliente, 'telefono', s.telefono,
                'product_id', s.product_id, 'descripcion', s.descripcion, 'talla', s.talla, 'kilates', s.kilates,
                'color', s.color, 'piedra', s.piedra, 'precio_total', s.precio_total, 'pagado', s.pagado,
                'entrega_estimada', s.entrega_estimada, 'estado', s.estado, 'notas', s.notas,
                'products', case when p.id is null then null else jsonb_build_object('name', p.name) end)
              from public.direct_sales s left join public.products p on p.id = s.product_id where s.id = pg0.sale_id),
    'pago', jsonb_build_object('id', pg0.id, 'sale_id', pg0.sale_id, 'fecha', pg0.fecha, 'monto', pg0.monto,
              'metodo', pg0.metodo, 'nota', pg0.nota),
    'pagos', (select coalesce(jsonb_agg(jsonb_build_object('id', pg.id, 'sale_id', pg.sale_id, 'fecha', pg.fecha,
                'monto', pg.monto, 'metodo', pg.metodo, 'nota', pg.nota) order by pg.fecha, pg.id), '[]'::jsonb)
              from public.direct_sale_payments pg where pg.sale_id = pg0.sale_id),
    'negocio', (select value from public.settings where key = 'negocio')
  )
  from public.direct_sale_payments pg0 where pg0.share_token = p_token;
$function$;

-- ============================================================ 4. Visitas de 30 días sumadas en la base
-- (la pantalla leía meli_visits fila por fila y la API corta en 1,000).
create or replace function public.visitas_por_publicacion(p_desde date, p_hasta date)
returns table(item_id text, visitas bigint)
language sql stable security invoker set search_path to 'public'
as $function$
  select v.item_id, sum(v.visits)::bigint from public.meli_visits v
  where v.visit_date between p_desde and p_hasta group by v.item_id;
$function$;
revoke execute on function public.visitas_por_publicacion(date, date) from public, anon;
grant execute on function public.visitas_por_publicacion(date, date) to authenticated, service_role;

-- ============================================================ 5. Historial de reputación
-- meli_reputation guarda una fila por día y se reescribe cada 30 min: aquí queda cada cambio de nivel o de reclamos.
create table if not exists public.meli_reputation_cambios (
  id bigserial primary key,
  registrado_at timestamptz not null default now(),
  fecha date not null,
  level_id text,
  real_level text,
  reclamos_real integer,
  reclamos_real_rate numeric,
  ventas_60 integer,
  demoras_real integer,
  canceladas_real integer
);
alter table public.meli_reputation_cambios enable row level security;
drop policy if exists allowed_all on public.meli_reputation_cambios;
create policy allowed_all on public.meli_reputation_cambios for select to authenticated using ((select public.is_allowed()));

create or replace function public.meli_reputation_registrar_cambio()
returns trigger language plpgsql security definer set search_path to 'public'
as $function$
declare u public.meli_reputation_cambios;
begin
  select * into u from public.meli_reputation_cambios order by id desc limit 1;
  if u.id is null
     or u.level_id is distinct from new.level_id
     or u.real_level is distinct from new.real_level
     or u.reclamos_real is distinct from new.reclamos_real then
    insert into public.meli_reputation_cambios (fecha, level_id, real_level, reclamos_real, reclamos_real_rate, ventas_60, demoras_real, canceladas_real)
    values (new.fecha, new.level_id, new.real_level, new.reclamos_real, new.reclamos_real_rate, new.ventas_60, new.demoras_real, new.canceladas_real);
  end if;
  return new;
end $function$;
revoke execute on function public.meli_reputation_registrar_cambio() from public, anon, authenticated;

drop trigger if exists meli_reputation_cambio on public.meli_reputation;
create trigger meli_reputation_cambio after insert or update on public.meli_reputation
  for each row execute function public.meli_reputation_registrar_cambio();

-- Punto de partida: la foto más reciente.
insert into public.meli_reputation_cambios (fecha, level_id, real_level, reclamos_real, reclamos_real_rate, ventas_60, demoras_real, canceladas_real)
select fecha, level_id, real_level, reclamos_real, reclamos_real_rate, ventas_60, demoras_real, canceladas_real
from public.meli_reputation
where not exists (select 1 from public.meli_reputation_cambios)
order by fecha desc limit 1;

-- ============================================================ 6. Tareas programadas
-- Historial de cron: borrar lo de más de 14 días y dejar una tarea diaria que lo limpie.
delete from cron.job_run_details where start_time < now() - interval '14 days';
select cron.schedule('limpiar-historial-cron', '17 4 * * *',
  $$delete from cron.job_run_details where start_time < now() - interval '14 days'$$);

-- Videos/imágenes: revisar cada 5 min en vez de cada 2 (solo llama a la función si hay algo pendiente).
select cron.alter_job((select jobid from cron.job where jobname = 'higgsfield-poll'), schedule := '*/5 * * * *');

-- Órdenes: la corrida de cada hora ahora revisa 7 días; una vez al día se repasan 60 días (cambios de estado tardíos).
select cron.schedule('meli-sync-orders-60d', '37 8 * * *',
  $$select private.call_sync('orders', '{"days": 60}'::jsonb)$$);

-- Facturación: corridas de reintento el mismo día. meli-sync guarda el avance y sigue donde se quedó;
-- si ya terminó, la corrida no consulta nada. Los días 1 a 10 el mes anterior va primero.
select cron.schedule('meli-sync-billing-reintento', '45 11,14,17 * * *',
  $$select private.call_sync('billing', '{"periods": 2}'::jsonb)$$);

-- Inventario de Full que ya no se consulta cada hora: piezas atoradas en tránsito, para que el dueño las reclame a ML.
insert into public.settings (key, value)
values ('full_ops_excluidos', '[{"inventory_id": "CELH42097", "motivo": "2 piezas en tránsito desde el 4-sep; reclamar a ML"}]'::jsonb)
on conflict (key) do nothing;

-- Reclamos sin orden: los de tipo envío se ligan a la orden de ese envío.
update public.meli_claims c set order_id = o.order_id
from (select shipping_id, min(order_id) order_id from public.meli_orders where shipping_id is not null group by shipping_id) o
where c.order_id is null and c.resource = 'shipment' and o.shipping_id::text = c.raw->>'resource_id';
