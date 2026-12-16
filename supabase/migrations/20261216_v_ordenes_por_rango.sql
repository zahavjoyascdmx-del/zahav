-- Velocidad · v_ordenes calcula solo las órdenes del rango pedido.
-- Antes la vista armaba las ~6,300 órdenes completas (sumas de artículos y pagos de todo el historial y un
-- conteo por envío con función de ventana) y hasta después filtraba la fecha: cada consulta de "hoy" o
-- "últimos 30 días" costaba ~300 ms y la página de inicio lanza más de una docena a la vez.
-- Ahora las sumas por orden se hacen por índice (LATERAL) y el conteo de órdenes por envío es una subconsulta,
-- así el filtro de fecha llega al índice meli_orders_fecha_idx: 30 días pasan de ~306 ms a ~24 ms.
-- Mismas columnas, tipos y resultados: se comparó fila por fila contra la vista anterior (6,304 órdenes, 0 diferencias).
-- Para regresar a la versión anterior: supabase/pendientes/v_ordenes_anterior.sql

create or replace view public.v_ordenes with (security_invoker = true) as
SELECT o.order_id, o.pack_id, o.date_created, o.fecha, c.status, o.shipping_id, o.buyer_nickname, o.total_amount, o.paid_amount,
  it.piezas, it.venta, c.comision, c.envio, c.ret_iva, c.ret_isr, c.cupon,
  CASE WHEN c.modo = ANY (ARRAY['directa','reventa']) THEN pg.neto_recibido
       ELSE it.venta - COALESCE(c.comision, 0) - COALESCE(c.envio, 0) - c.ret_iva - c.ret_isr END AS neto_recibido,
  COALESCE(pg.con_cargos, false) AS con_cargos, s.logistic_type, s.status AS envio_status, c.modo,
  c.modo = ANY (ARRAY['sin_pago','directa_estimada']) AS estimado,
  COALESCE(pg.en_disputa, false) AS en_disputa, COALESCE(pg.reembolsado, 0::numeric) AS reembolsado, COALESCE(pg.cubierto_ml, false) AS cubierto_ml
FROM meli_orders o
LEFT JOIN LATERAL (
  SELECT sum(oi.quantity) AS piezas, sum(oi.quantity::numeric * oi.unit_price) AS venta, sum(oi.quantity::numeric * oi.sale_fee) AS sale_fee
  FROM meli_order_items oi WHERE oi.order_id = o.order_id) it ON true
LEFT JOIN LATERAL (
  SELECT sum(vp.ret_iva) AS ret_iva, sum(vp.ret_isr) AS ret_isr, sum(vp.cupon) AS cupon, sum(vp.neto_efectivo) AS neto_recibido,
         sum(vp.reembolsado) FILTER (WHERE NOT vp.cubierto_ml) AS reembolsado, bool_or(vp.en_disputa) AS en_disputa,
         sum(vp.fee_meli) AS fee_meli, sum(vp.fee_envio) AS fee_envio, bool_and(vp.con_cargos) AS con_cargos, bool_or(vp.cubierto_ml) AS cubierto_ml
  FROM v_pagos vp WHERE vp.order_id = o.order_id
    AND vp.status = ANY (ARRAY['approved','in_mediation','refunded','charged_back'])) pg ON true
LEFT JOIN meli_shipments s ON s.shipment_id = o.shipping_id
CROSS JOIN LATERAL (
  SELECT m.modo,
    CASE WHEN COALESCE(pg.cubierto_ml, false) AND COALESCE(pg.neto_recibido, 0) > 0.01 THEN 'paid'
         WHEN o.status = 'paid' AND COALESCE(pg.reembolsado, 0) > 0 AND COALESCE(pg.neto_recibido, 0) <= 0.01 THEN 'refunded'
         ELSE o.status END AS status,
    CASE WHEN m.modo = 'directa' THEN pg.fee_meli WHEN m.modo = 'reventa' THEN 0::numeric ELSE COALESCE(it.sale_fee, 0) END AS comision,
    CASE WHEN m.modo = 'directa' THEN pg.fee_envio WHEN m.modo = 'reventa' THEN 0::numeric
         ELSE CASE WHEN s.seller_cost IS NULL THEN NULL::numeric
                   ELSE s.seller_cost / (SELECT count(*) FROM meli_orders o2 WHERE o2.shipping_id = o.shipping_id)::numeric END END AS envio,
    CASE WHEN m.modo = 'directa' THEN COALESCE(pg.ret_iva, 0) WHEN m.modo = 'reventa' THEN 0::numeric
         ELSE round(COALESCE(it.venta, 0) * 8 / 116, 2) END AS ret_iva,
    CASE WHEN m.modo = 'directa' THEN COALESCE(pg.ret_isr, 0) WHEN m.modo = 'reventa' THEN 0::numeric
         ELSE round(COALESCE(it.venta, 0) * 2.5 / 116, 2) END AS ret_isr,
    CASE WHEN m.modo = 'directa' THEN COALESCE(pg.cupon, 0) ELSE 0::numeric END AS cupon
  FROM (SELECT CASE WHEN pg.neto_recibido IS NULL THEN 'sin_pago' WHEN pg.con_cargos THEN 'directa'
                    WHEN it.sale_fee IS NULL THEN 'reventa' ELSE 'directa_estimada' END AS modo) m
) c;
