-- Reporte del mes y pantalla Pedido: reporte_mensual tardaba ~4 s por mes con la sesión del dueño, y Pedido pide
-- 4 a 7 meses al mismo tiempo (la base corta a los 8 s). Misma causa que margenes_productos (14-dic-2026):
-- v_ordenes se calculaba dos veces. Arreglo: mismo resultado (verificado fila por fila sep–dic 2026), v_ordenes una sola vez.
-- Ahora: ~0.4 s por mes.
-- Aplicada en la base el 14-dic-2026 como migración "reporte_rapido".

create or replace function public.reporte_mensual(p_mes date)
 returns table(product_id integer, producto text, categoria text, proveedor text, kilates text, grams numeric, cost_fixed numeric, insumo_pieza numeric, activo boolean, sort_order integer, precio_oro numeric, precio_oro_mes date, piezas numeric, ordenes bigint, venta numeric, comision numeric, envio numeric, ret_iva numeric, ret_isr numeric, cupon numeric, recibido numeric, ordenes_sin_pago bigint, dias_con_venta bigint, stock_full integer, stock_transito integer, stock_casa integer, stock_amazon integer, variantes_activas bigint, agotadas bigint, dias_snapshot bigint, pct_dias_agotado numeric, piezas_reventa numeric, venta_reventa numeric, ordenes_estimadas bigint)
 language sql
 stable
 set search_path to 'public'
as $function$
  with lim as (
    select date_trunc('month', p_mes)::date as d1, (date_trunc('month', p_mes) + interval '1 month - 1 day')::date as d2
  ),
  -- Órdenes pagadas del mes: v_ordenes se calcula UNA sola vez.
  ords as materialized (
    select o.order_id, o.fecha, o.venta, o.comision, o.envio, o.ret_iva, o.ret_isr, o.cupon, o.neto_recibido, o.modo, o.estimado
    from lim join public.v_ordenes o on o.fecha between lim.d1 and lim.d2
    where o.status = 'paid'
  ),
  -- Igual que v_ventas (renglón por pieza vendida con su producto), sin volver a calcular v_ordenes.
  lineas as (
    select p.id as product_id, oi.quantity, oi.quantity::numeric * oi.unit_price as venta, o.fecha, o.order_id,
      case when coalesce(o.venta, 0) > 0 then (oi.quantity::numeric * oi.unit_price) / o.venta else 1 end as parte,
      o.comision, o.envio, o.ret_iva, o.ret_isr, o.cupon, o.neto_recibido, o.modo, o.estimado
    from ords o
    join public.meli_order_items oi on oi.order_id = o.order_id
    join public.variants va on va.id = oi.variant_id
    join public.products p on p.id = va.product_id
  ),
  ven as (
    select l.product_id,
      sum(l.quantity) as piezas, count(distinct l.order_id) as ordenes, sum(l.venta) as venta,
      sum(coalesce(l.comision, 0) * l.parte) as comision,
      sum(coalesce(l.envio, 0) * l.parte) as envio, sum(l.ret_iva * l.parte) as ret_iva, sum(l.ret_isr * l.parte) as ret_isr, sum(l.cupon * l.parte) as cupon,
      sum(coalesce(l.neto_recibido, 0) * l.parte) as recibido,
      count(distinct l.order_id) filter (where l.estimado) as ordenes_sin_pago,
      count(distinct l.fecha) as dias_con_venta,
      sum(l.quantity) filter (where l.modo = 'reventa') as piezas_reventa,
      sum(l.venta) filter (where l.modo = 'reventa') as venta_reventa
    from lineas l group by l.product_id
  ),
  stk as (
    select s.product_id, sum(s.available)::int as stock_full, sum(s.in_transit)::int as stock_transito,
      count(*) filter (where s.item_status = 'active') as variantes_activas,
      count(*) filter (where s.item_status = 'active' and s.available = 0) as agotadas
    from public.stock_full_actual() s where s.product_id is not null group by s.product_id
  ),
  bod as (
    select va.product_id, sum(b.casa)::int as casa
    from public.stock_bodega b join public.variants va on va.id = b.variant_id group by va.product_id
  ),
  snap as (
    select coalesce(mv.variant_id, mi.variant_id) as variant_id, va.product_id, ms.snapshot_date, ms.available
    from public.meli_stock_snapshots ms
    cross join lim
    left join public.meli_variations mv on mv.inventory_id = ms.inventory_id
    left join public.meli_items mi on mi.item_id = ms.item_id
    left join public.variants va on va.id = coalesce(mv.variant_id, mi.variant_id)
    where ms.snapshot_date between lim.d1 and lim.d2
  ),
  snapp as (
    select product_id, count(distinct snapshot_date) as dias_snapshot,
      round(100.0 * count(*) filter (where available = 0) / nullif(count(*), 0), 1) as pct_dias_agotado
    from snap where product_id is not null group by product_id
  )
  select p.id, p.name, p.category, p.proveedor, p.kilates, p.grams, p.cost_fixed, p.insumo_pieza, p.active, p.sort_order,
    gp.precio, gp.mes_origen,
    coalesce(v.piezas, 0), coalesce(v.ordenes, 0), coalesce(v.venta, 0), coalesce(v.comision, 0), coalesce(v.envio, 0),
    coalesce(v.ret_iva, 0), coalesce(v.ret_isr, 0), coalesce(v.cupon, 0), coalesce(v.recibido, 0), coalesce(v.ordenes_sin_pago, 0), coalesce(v.dias_con_venta, 0),
    coalesce(s.stock_full, 0), coalesce(s.stock_transito, 0), coalesce(b.casa, 0), p.stock_amazon, coalesce(s.variantes_activas, 0), coalesce(s.agotadas, 0),
    coalesce(sn.dias_snapshot, 0), sn.pct_dias_agotado,
    coalesce(v.piezas_reventa, 0), coalesce(v.venta_reventa, 0), coalesce(v.ordenes_sin_pago, 0)
  from public.products p
  left join ven v on v.product_id = p.id
  left join stk s on s.product_id = p.id
  left join bod b on b.product_id = p.id
  left join snapp sn on sn.product_id = p.id
  left join lateral (
    select * from public.gold_price_for(date_trunc('month', p_mes)::date, p.proveedor, p.kilates) where p.kilates is not null and p.grams is not null
  ) gp on true
  where p.active or coalesce(v.piezas, 0) > 0
  order by p.proveedor, p.kilates, p.sort_order, p.name;
$function$;
