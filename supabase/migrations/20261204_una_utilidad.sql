-- Una sola utilidad para todas las pestañas + bonificación de publicidad en su lugar.
--   * La "Anulación del cargo por campaña de publicidad de Product Ads" (BPAD) es una bonificación de publicidad:
--     antes se restaba dentro de "otros cargos ML" (en nov-2026 −$9,495 tapaba ~$9,800 de cargos de Full).
--     Ahora se descuenta de la publicidad y otros cargos ML queda solo con cargos reales.
--   * cierre_utilidad es LA fórmula de utilidad (Reporte, Cierre y Anual la usan). Devuelve además
--     publicidad_bruta, publicidad_bonificacion y lo depositado de ventas sin producto en catálogo (no entra en la utilidad
--     porque no se conoce su costo).
--   * El Resumen anual llama cierre_utilidad mes por mes (en paralelo desde la app).
begin;

create or replace function public.publicidad_bonificacion_mes(p_mes date)
returns numeric language sql stable set search_path = public as $$
  select coalesce(sum(d.amount), 0)
  from public.meli_billing_details d
  where d.creation_date >= date_trunc('month', p_mes) and d.creation_date < date_trunc('month', p_mes) + interval '1 month'
    and not d.debited_from_operation
    and d.detail_type = 'BONUS' and d.detail_sub_type = 'BPAD'
$$;
revoke execute on function public.publicidad_bonificacion_mes(date) from anon;

create or replace function public.cargos_ml_mes(p_mes date)
 returns table(detail_sub_type text, concepto text, amount numeric, n bigint)
 language sql stable set search_path to 'public'
as $function$
  with base as (
    select case when d.detail_type = 'BONUS' then regexp_replace(coalesce(d.detail_sub_type, ''), '^B', 'C') else coalesce(d.detail_sub_type, '') end as familia,
      case when d.detail_type = 'BONUS' then -d.amount else d.amount end as monto,
      case when d.detail_type = 'BONUS' then null else d.transaction_detail end as concepto
    from public.meli_billing_details d
    where d.creation_date >= date_trunc('month', p_mes) and d.creation_date < date_trunc('month', p_mes) + interval '1 month'
      and not d.debited_from_operation
      -- publicidad (Product Ads, Seguidores) y su bonificación van en la línea de publicidad, no aquí
      and coalesce(d.detail_sub_type, '') not in ('PADS', 'CDLIT', 'BDLIT', 'BPAD')
  )
  select familia, coalesce(min(concepto), familia), sum(monto), count(*)
  from base group by familia having abs(sum(monto)) >= 0.01
  order by 3 desc;
$function$;

create or replace function public.cierre_utilidad(p_mes date)
 returns jsonb language sql stable set search_path to 'public'
as $function$
  with m as (select date_trunc('month', p_mes)::date d1, (date_trunc('month', p_mes) + interval '1 month - 1 day')::date d2),
  r as (select * from public.reporte_mensual((select d1 from m))),
  ads as (select coalesce(sum(cost), 0) total, coalesce(sum(cost) filter (where product_id is null), 0) sin_producto from public.publicidad_mes((select d1 from m))),
  bon as (select public.publicidad_bonificacion_mes((select d1 from m)) total),
  pub as (select (select total from ads) - (select total from bon) total),
  carg as (select coalesce(sum(amount), 0) total from public.cargos_ml_mes((select d1 from m))),
  fij as (select coalesce((select value from public.settings where key = 'gastos_fijos'), '{}'::jsonb) value),
  fij_tot as (select coalesce(sum(v::numeric), 0) total from fij, jsonb_each_text(fij.value) e(k, v) where k <> 'publicidad' or (select total from ads) = 0),
  gm as (select coalesce(sum(monto), 0) total from public.gastos_mensuales where mes = (select d1 from m)),
  dir as (
    select count(*) n, count(*) filter (where costo is not null) con_costo,
      coalesce(sum(precio_total) filter (where costo is not null), 0) - coalesce(sum(costo) filter (where costo is not null), 0) utilidad,
      coalesce(sum(precio_total), 0) venta
    from public.direct_sales, m where estado <> 'cancelada' and fecha between m.d1 and m.d2
  ),
  tot as (
    select coalesce(sum(recibido), 0) recibido, coalesce(sum(piezas), 0) piezas,
      coalesce(sum(piezas * (coalesce(grams, 0) * coalesce(precio_oro, 0) + coalesce(cost_fixed, 0))), 0) material,
      coalesce(sum(piezas * coalesce(insumo_pieza, 0)), 0) insumos
    from r
  ),
  vr as (select coalesce(neto_recibido, 0) neto from public.ventas_resumen((select d1 from m), (select d2 from m))),
  sincosto as (select coalesce(jsonb_agg(jsonb_build_object('producto', producto, 'piezas', piezas, 'recibido', round(recibido))), '[]'::jsonb) lista from r where piezas > 0 and grams is null and coalesce(cost_fixed, 0) = 0),
  oro as (
    select coalesce(jsonb_agg(jsonb_build_object('proveedor', proveedor, 'kilates', kilates, 'precio', precio, 'mes_precio', mes_precio, 'capturado_este_mes', mes_precio = (select d1 from m))), '[]'::jsonb) lista
    from (select distinct proveedor, kilates, precio_oro precio, precio_oro_mes mes_precio from r where piezas > 0 and kilates is not null and grams is not null) x
  )
  select jsonb_build_object(
    'mes', (select d1 from m),
    'recibido', round((select recibido from tot)), 'piezas', (select piezas from tot),
    'recibido_total', round(coalesce((select neto from vr), 0)),
    'recibido_sin_producto', round(greatest(coalesce((select neto from vr), 0) - (select recibido from tot), 0)),
    'material', round((select material from tot)), 'insumos', round((select insumos from tot)),
    'publicidad', round((select total from pub)), 'publicidad_sin_producto', round((select sin_producto from ads)),
    'publicidad_bruta', round((select total from ads)), 'publicidad_bonificacion', round((select total from bon)),
    'otros_cargos', round((select total from carg)),
    'gastos_fijos', (select value from fij), 'gastos_fijos_total', round((select total from fij_tot)),
    'gastos_mes', round((select total from gm)),
    'directas', (select jsonb_build_object('n', n, 'con_costo', con_costo, 'sin_costo', n - con_costo, 'utilidad', round(utilidad), 'venta', round(venta)) from dir),
    'utilidad_bruta', round((select recibido - material - insumos from tot)),
    'utilidad_neta', round((select recibido - material - insumos from tot) - (select total from pub)),
    'utilidad_final', round((select recibido - material - insumos from tot) - (select total from pub) - (select total from carg) - (select total from fij_tot) - (select total from gm) + (select utilidad from dir)),
    'productos_sin_costo', (select lista from sincosto),
    'precios_oro', (select lista from oro)
  );
$function$;

commit;
