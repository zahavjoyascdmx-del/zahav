-- Utilidad: UNA regla de IVA para la publicidad y cargos de órdenes canceladas.
--   * Antes: Product Ads de la API (sin IVA) menos la bonificación BPAD (con IVA) → mezclaba reglas.
--     Ahora se elige en Configuración (settings.publicidad_iva = 'con' | 'sin'); por omisión 'con' = lo que cobra ML.
--   * Se restan los cargos que ML descontó de órdenes canceladas o reembolsadas (nov-2026: $2,423 de cargo por devolución).
begin;

create or replace function public.cierre_utilidad(p_mes date)
 returns jsonb language sql stable set search_path to 'public'
as $function$
  with m as (select date_trunc('month', p_mes)::date d1, (date_trunc('month', p_mes) + interval '1 month - 1 day')::date d2),
  r as (select * from public.reporte_mensual((select d1 from m))),
  ads as (select coalesce(sum(cost), 0) total, coalesce(sum(cost) filter (where product_id is null), 0) sin_producto from public.publicidad_mes((select d1 from m))),
  bon as (select public.publicidad_bonificacion_mes((select d1 from m)) total),
  -- Regla de IVA de la publicidad (Configuración): 'con' = lo que cobra ML (Product Ads × 1.16 − bonificación con IVA);
  -- 'sin' = sin IVA (Product Ads − bonificación ÷ 1.16). Por omisión 'con'.
  iva as (select coalesce((select value->>'valor' from public.settings where key = 'publicidad_iva'), 'con') regla),
  pub as (select case when (select regla from iva) = 'sin'
                      then (select total from ads) - (select total from bon) / 1.16
                      else (select total from ads) * 1.16 - (select total from bon) end total),
  -- Cargos que ML descontó de órdenes que al final se cancelaron o reembolsaron (p. ej. cargo por devolución).
  dev as (
    select coalesce(sum(case when d.detail_type = 'BONUS' then -d.amount else d.amount end), 0) total
    from public.meli_billing_details d join public.v_ordenes o on o.order_id::text = d.order_id::text, m
    where d.creation_date >= m.d1 and d.creation_date < m.d2 + 1
      and d.debited_from_operation and o.status in ('cancelled', 'refunded')
  ),
  carg as (select coalesce(sum(amount), 0) total from public.cargos_ml_mes((select d1 from m))),
  fij as (select coalesce((select value from public.settings where key = 'gastos_fijos'), '{}'::jsonb) value),
  fij_tot as (select coalesce(sum(v::numeric), 0) total from fij, jsonb_each_text(fij.value) e(k, v) where k <> 'publicidad' or (select total from ads) = 0),
  gm as (select coalesce(sum(monto), 0) total, coalesce(sum(monto) filter (where por_confirmar), 0) por_confirmar from public.gastos_mensuales where mes = (select d1 from m)),
  ret as (select coalesce(sum(monto), 0) total from public.retiros_dueno, m where fecha between m.d1 and m.d2),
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
    'publicidad_bruta', round((select total from ads) * case when (select regla from iva) = 'sin' then 1 else 1.16 end), 'publicidad_iva', (select regla from iva),
    'cargos_canceladas', round((select total from dev)), 'publicidad_bonificacion', round((select total from bon) / case when (select regla from iva) = 'sin' then 1.16 else 1 end),
    'otros_cargos', round((select total from carg)),
    'gastos_fijos', (select value from fij), 'gastos_fijos_total', round((select total from fij_tot)),
    'gastos_mes', round((select total from gm)),
    'gastos_por_confirmar', round((select por_confirmar from gm)),
    'retiros', round((select total from ret)),
    'queda_en_negocio', round((select recibido - material - insumos from tot) - (select total from pub) - (select total from carg) - (select total from dev) - (select total from fij_tot) - (select total from gm) + (select utilidad from dir) - (select total from ret)),
    'directas', (select jsonb_build_object('n', n, 'con_costo', con_costo, 'sin_costo', n - con_costo, 'utilidad', round(utilidad), 'venta', round(venta)) from dir),
    'utilidad_bruta', round((select recibido - material - insumos from tot)),
    'utilidad_neta', round((select recibido - material - insumos from tot) - (select total from pub)),
    'utilidad_final', round((select recibido - material - insumos from tot) - (select total from pub) - (select total from carg) - (select total from dev) - (select total from fij_tot) - (select total from gm) + (select utilidad from dir)),
    'productos_sin_costo', (select lista from sincosto),
    'precios_oro', (select lista from oro)
  );
$function$;

commit;
