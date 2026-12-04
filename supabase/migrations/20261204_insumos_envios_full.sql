-- Insumos: descontar cajas/estuches con los envíos a Full que la app ya detecta (bodega_envios_full),
-- los mismos días que usa bodega_aplicar_envios_full (total del día >= full_ingreso_minimo, no ignorados).
-- Sin contar doble lo que ya se descontó por CSV de colecta: por talla se toma el mayor de los dos.
-- No corrige existencias pasadas solo: lo anterior a insumos_full_auto_desde queda como "pendiente"
-- y el dueño decide aplicarlo desde la página (eso mueve insumos_full_auto_desde a la fecha del conteo).
-- Aditivo: función nueva (insumos_resumen sigue igual) y un ajuste nuevo en settings.

insert into public.settings (key, value)
values ('insumos_full_auto_desde', to_jsonb('2026-12-04'::text))
on conflict (key) do nothing;

create or replace function public.insumos_resumen_v2()
returns table(insumo_id text, nombre text, conteo_inicial integer, minimo integer, compras bigint, a_full bigint,
  ventas_bodega bigint, directas bigint, devoluciones numeric, ajustes bigint, existencia numeric, a_full_pendiente bigint)
language sql stable security definer set search_path to 'public'
as $function$
  with cfg as (
    select
      coalesce((select (value #>> '{}')::date from settings where key = 'insumos_fecha_conteo'), current_date) as desde,
      coalesce((select (value #>> '{}')::date from settings where key = 'insumos_full_auto_desde'), current_date) as auto_desde,
      coalesce((select (value #>> '{}')::numeric from settings where key = 'insumos_devolucion_pct'), 90) / 100 as pct,
      coalesce((select (value #>> '{}')::int from settings where key = 'full_ingreso_minimo'), 5) as minimo_dia,
      (select nullif(value #>> '{}', '') from settings where key = 'insumos_empaque_directas') as emp_directas
  ),
  mov as (
    select m.insumo_id,
      sum(m.cantidad) filter (where m.tipo = 'compra') compras,
      sum(m.cantidad) filter (where m.tipo = 'devolucion') devol,
      sum(m.cantidad) filter (where m.tipo = 'ajuste') ajustes
    from insumo_movimientos m, cfg where m.fecha >= cfg.desde group by 1
  ),
  -- CSV de colecta subidos después del conteo, por talla
  csv as (
    select it.variant_id, sum(it.declaradas) n
    from bodega_inbound_items it
    join bodega_inbounds b on b.inbound_id = it.inbound_id, cfg
    where (b.subido_at at time zone 'America/Mexico_City')::date > cfg.desde
    group by 1
  ),
  -- días con envío real a Full (mismo criterio que el descuento de bodega)
  dias as (
    select e.fecha from bodega_envios_full e, cfg
    where not e.ignorado group by e.fecha, cfg.minimo_dia having sum(e.enviado) >= cfg.minimo_dia
  ),
  det as (
    select e.variant_id,
      sum(e.enviado) filter (where e.fecha > greatest(cfg.desde, cfg.auto_desde)) auto_n,
      sum(e.enviado) n_total
    from bodega_envios_full e join dias d on d.fecha = e.fecha, cfg
    where not e.ignorado and e.variant_id is not null and e.enviado > 0 and e.fecha > cfg.desde
    group by 1
  ),
  por_talla as (
    select coalesce(c.variant_id, d.variant_id) variant_id,
      greatest(coalesce(c.n, 0), coalesce(d.auto_n, 0)) contado,
      greatest(coalesce(c.n, 0), coalesce(d.n_total, 0)) completo
    from csv c full join det d on d.variant_id = c.variant_id
  ),
  full_ as (
    select p.insumo_id, sum(t.contado)::bigint n, sum(t.completo - t.contado)::bigint pend
    from por_talla t join variants v on v.id = t.variant_id join products p on p.id = v.product_id
    where p.insumo_id is not null group by 1
  ),
  bodega as (
    select p.insumo_id, sum(oi.quantity) n
    from meli_orders o
    join meli_order_items oi on oi.order_id = o.order_id
    left join meli_shipments s on s.shipment_id = o.shipping_id
    left join variants v on v.id = oi.variant_id
    left join meli_items i on i.item_id = oi.item_id
    join products p on p.id = coalesce(v.product_id, i.product_id), cfg
    where o.fecha > cfg.desde and o.status <> 'cancelled'
      and s.logistic_type is distinct from 'fulfillment' and p.insumo_id is not null
    group by 1
  ),
  dir as (
    select cfg.emp_directas insumo_id, count(*) n
    from direct_sales d, cfg where d.fecha > cfg.desde and d.estado <> 'cancelada' and cfg.emp_directas is not null
    group by 1
  )
  select i.id, i.nombre, i.conteo_inicial, i.minimo,
    coalesce(mov.compras, 0), coalesce(full_.n, 0), coalesce(bodega.n, 0), coalesce(dir.n, 0),
    floor(coalesce(mov.devol, 0) * cfg.pct), coalesce(mov.ajustes, 0),
    i.conteo_inicial + coalesce(mov.compras, 0) + floor(coalesce(mov.devol, 0) * cfg.pct) + coalesce(mov.ajustes, 0)
      - coalesce(full_.n, 0) - coalesce(bodega.n, 0) - coalesce(dir.n, 0),
    coalesce(full_.pend, 0)
  from insumos i cross join cfg
  left join mov on mov.insumo_id = i.id
  left join full_ on full_.insumo_id = i.id
  left join bodega on bodega.insumo_id = i.id
  left join dir on dir.insumo_id = i.id
  where public.is_allowed() or auth.role() = 'service_role'
  order by i.orden, i.nombre;
$function$;

revoke execute on function public.insumos_resumen_v2() from anon, public;
grant execute on function public.insumos_resumen_v2() to authenticated, service_role;
