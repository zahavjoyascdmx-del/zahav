-- Respaldo: definición de v_ordenes ANTES de 20261216_v_ordenes_por_rango.sql (copiada de la base el 2026-12-16).
-- Solo correr si hubiera que regresar a la versión anterior (da los mismos números, pero calcula todo el historial cada vez).
create or replace view public.v_ordenes with (security_invoker = true) as
 WITH it AS (
         SELECT oi.order_id,
            sum(oi.quantity) AS piezas,
            sum(oi.quantity::numeric * oi.unit_price) AS venta,
            sum(oi.quantity::numeric * oi.sale_fee) AS sale_fee
           FROM meli_order_items oi
          GROUP BY oi.order_id
        ), pg AS (
         SELECT vp.order_id,
            sum(vp.ret_iva) AS ret_iva,
            sum(vp.ret_isr) AS ret_isr,
            sum(vp.cupon) AS cupon,
            sum(vp.neto_efectivo) AS neto_recibido,
            sum(vp.reembolsado) FILTER (WHERE NOT vp.cubierto_ml) AS reembolsado,
            bool_or(vp.en_disputa) AS en_disputa,
            sum(vp.fee_meli) AS fee_meli,
            sum(vp.fee_envio) AS fee_envio,
            bool_and(vp.con_cargos) AS con_cargos,
            bool_or(vp.cubierto_ml) AS cubierto_ml
           FROM v_pagos vp
          WHERE vp.status = ANY (ARRAY['approved'::text, 'in_mediation'::text, 'refunded'::text, 'charged_back'::text])
          GROUP BY vp.order_id
        ), base AS (
         SELECT o.order_id,
            o.pack_id,
            o.date_created,
            o.date_closed,
            o.last_updated,
            o.status,
            o.status_detail,
            o.buyer_id,
            o.buyer_nickname,
            o.total_amount,
            o.paid_amount,
            o.currency,
            o.shipping_id,
            o.tags,
            o.raw,
            o.synced_at,
            o.fecha,
            o.payment_ids,
            (o.date_created AT TIME ZONE 'America/Mexico_City'::text)::date AS fecha_calc,
                CASE
                    WHEN COALESCE(pg.cubierto_ml, false) AND COALESCE(pg.neto_recibido, 0::numeric) > 0.01 THEN 'paid'::text
                    WHEN o.status = 'paid'::text AND COALESCE(pg.reembolsado, 0::numeric) > 0::numeric AND COALESCE(pg.neto_recibido, 0::numeric) <= 0.01 THEN 'refunded'::text
                    ELSE o.status
                END AS status_calc,
            it.piezas,
            it.venta,
            it.sale_fee,
            pg.ret_iva AS pg_iva,
            pg.ret_isr AS pg_isr,
            pg.cupon AS pg_cupon,
            pg.neto_recibido AS pg_neto,
            pg.fee_meli,
            pg.fee_envio,
            pg.con_cargos,
            COALESCE(pg.reembolsado, 0::numeric) AS reembolsado,
            COALESCE(pg.en_disputa, false) AS en_disputa,
            s.logistic_type,
            s.status AS envio_status,
                CASE
                    WHEN s.seller_cost IS NULL THEN NULL::numeric
                    ELSE s.seller_cost / count(*) OVER (PARTITION BY o.shipping_id)::numeric
                END AS envio_ship,
                CASE
                    WHEN pg.neto_recibido IS NULL THEN 'sin_pago'::text
                    WHEN pg.con_cargos THEN 'directa'::text
                    WHEN it.sale_fee IS NULL THEN 'reventa'::text
                    ELSE 'directa_estimada'::text
                END AS modo,
            COALESCE(pg.cubierto_ml, false) AS cubierto_ml
           FROM meli_orders o
             LEFT JOIN it ON it.order_id = o.order_id
             LEFT JOIN pg ON pg.order_id = o.order_id
             LEFT JOIN meli_shipments s ON s.shipment_id = o.shipping_id
        ), calc AS (
         SELECT b.*,
                CASE
                    WHEN b.modo = 'directa'::text THEN b.fee_meli
                    WHEN b.modo = 'reventa'::text THEN 0::numeric
                    ELSE COALESCE(b.sale_fee, 0::numeric)
                END AS comision,
                CASE
                    WHEN b.modo = 'directa'::text THEN b.fee_envio
                    WHEN b.modo = 'reventa'::text THEN 0::numeric
                    ELSE b.envio_ship
                END AS envio,
                CASE
                    WHEN b.modo = 'directa'::text THEN COALESCE(b.pg_iva, 0::numeric)
                    WHEN b.modo = 'reventa'::text THEN 0::numeric
                    ELSE round(COALESCE(b.venta, 0::numeric) * 8::numeric / 116::numeric, 2)
                END AS ret_iva,
                CASE
                    WHEN b.modo = 'directa'::text THEN COALESCE(b.pg_isr, 0::numeric)
                    WHEN b.modo = 'reventa'::text THEN 0::numeric
                    ELSE round(COALESCE(b.venta, 0::numeric) * 2.5 / 116::numeric, 2)
                END AS ret_isr,
                CASE
                    WHEN b.modo = 'directa'::text THEN COALESCE(b.pg_cupon, 0::numeric)
                    ELSE 0::numeric
                END AS cupon
           FROM base b
        )
 SELECT order_id,
    pack_id,
    date_created,
    fecha_calc AS fecha,
    status_calc AS status,
    shipping_id,
    buyer_nickname,
    total_amount,
    paid_amount,
    piezas,
    venta,
    comision,
    envio,
    ret_iva,
    ret_isr,
    cupon,
        CASE
            WHEN modo = ANY (ARRAY['directa'::text, 'reventa'::text]) THEN pg_neto
            ELSE venta - COALESCE(comision, 0::numeric) - COALESCE(envio, 0::numeric) - ret_iva - ret_isr
        END AS neto_recibido,
    COALESCE(con_cargos, false) AS con_cargos,
    logistic_type,
    envio_status,
    modo,
    modo = ANY (ARRAY['sin_pago'::text, 'directa_estimada'::text]) AS estimado,
    en_disputa,
    reembolsado,
    cubierto_ml
   FROM calc c;
