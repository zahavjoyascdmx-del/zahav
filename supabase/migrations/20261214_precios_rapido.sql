-- Pantalla Precios (y Pendientes del Resumen): margenes_productos y liquidacion_sugerida tardaban 12 s y 7 s
-- con la sesión del dueño (la base corta a los 8 s → "Algo no salió bien", código 1630653003, 14-dic-2026).
-- Causa: v_ordenes se calculaba dos veces (y con la seguridad por filas el plan la repetía cientos de veces),
-- y liquidacion_sugerida calculaba v_ventas completa una vez por producto.
-- Arreglo: mismo resultado (verificado fila por fila con 30/60/90 días), pero cada vista se calcula una sola vez.
-- Ahora: ~0.4 s cada una.
-- Aplicada en la base el 14-dic-2026 como migración "precios_rapido".

create or replace function public.margenes_productos(p_dias integer default 60)
 returns table(product_id integer, producto text, liquidacion boolean, colores text, objetivo numeric, costo numeric, insumo numeric, publicaciones bigint, en_reventa bigint, items text[], precio_min numeric, precio_max numeric, rev_piezas numeric, rev_neto_pz numeric, rev_neto_pz_reciente numeric, rev_min_pz numeric, dir_piezas numeric, dir_neto_pz numeric, dir_ratio numeric, margen_rev numeric, margen_dir numeric, utilidad_pz numeric, cumple boolean, min_reventa numeric, min_lista_directa numeric)
 language sql
 stable
 set search_path to 'public'
as $function$
  with obj as (
    select coalesce((select (value->>'valor')::numeric from public.settings where key = 'margen_objetivo'), 1.8) general,
           coalesce((select (value->>'valor')::numeric from public.settings where key = 'margen_liquidacion'), 1.15) liq,
           coalesce((select (value->>'valor')::numeric from public.settings where key = 'margen_reducido'), 1.4) reducido,
           coalesce((select (value->>'valor')::numeric from public.settings where key = 'utilidad_minima_pz'), 1100) util_min
  ),
  minimo as (
    select c.product_id, g.liquidacion,
      case when g.liquidacion then (select liq from obj) * c.costo_u
           else least((select general from obj) * c.costo_u, greatest((select reducido from obj) * c.costo_u, c.costo_u + (select util_min from obj))) end min_neto
    from (select product_id, costo_u from (
      select p.id product_id, coalesce(p.grams, 0) * coalesce(gp.precio, 0) + coalesce(p.cost_fixed, 0) costo_u
      from public.products p left join lateral (select precio from public.gold_price_for(current_date, p.proveedor, p.kilates) limit 1) gp on true) x) c
    cross join (values (false), (true)) g(liquidacion)
  ),
  costo as (
    select p.id product_id, p.name, p.insumo_pieza, coalesce(p.grams, 0) * coalesce(gp.precio, 0) + coalesce(p.cost_fixed, 0) costo_u
    from public.products p left join lateral (select precio from public.gold_price_for(current_date, p.proveedor, p.kilates) limit 1) gp on true
  ),
  reglas as (select product_id, color from public.liquidaciones),
  grupos as (
    select c.product_id, false liquidacion from costo c
    union
    select r.product_id, true from reglas r
  ),
  -- Órdenes pagadas del periodo: v_ordenes se calcula UNA sola vez.
  ords as materialized (
    select o.order_id, o.modo, o.fecha, o.neto_recibido, o.venta
    from public.v_ordenes o
    where o.status = 'paid' and o.modo in ('directa', 'reventa') and o.fecha >= current_date - p_dias
  ),
  -- Igual que v_ventas (renglón por pieza vendida con su producto y color), sin volver a calcular v_ordenes.
  lin as (
    select oi.item_id, p.id product_id, v.color, o.modo, o.fecha, oi.quantity, oi.quantity::numeric * oi.unit_price venta,
      o.neto_recibido * (oi.quantity::numeric * oi.unit_price) / nullif(o.venta, 0) neto,
      exists (select 1 from reglas r where r.product_id = p.id and (r.color is null or r.color = v.color)) liq
    from ords o
    join public.meli_order_items oi on oi.order_id = o.order_id
    join public.variants v on v.id = oi.variant_id
    join public.products p on p.id = v.product_id
  ),
  agg as (
    select l.product_id, g.liquidacion, l.modo,
      sum(l.quantity) pz, sum(l.neto) / nullif(sum(l.quantity), 0) neto_pz, sum(l.neto) / nullif(sum(l.venta), 0) ratio,
      min(l.neto / nullif(l.quantity, 0)) min_pz,
      sum(l.neto) filter (where l.fecha >= current_date - 21) / nullif(sum(l.quantity) filter (where l.fecha >= current_date - 21), 0) neto_pz_reciente
    from lin l join grupos g on g.product_id = l.product_id
    where (g.liquidacion and l.liq) or (not g.liquidacion and not l.liq)
    group by 1, 2, 3
  ),
  pubs as (
    select i.product_id, count(*) n, count(*) filter (where (i.raw->'tags') ? 'resale_enabled') rev, array_agg(i.item_id order by i.price) items, min(i.price) pmin, max(i.price) pmax
    from public.meli_items i where i.status in ('active', 'paused') group by 1
  ),
  glob as (select coalesce((select sum(neto) / nullif(sum(venta), 0) from lin where modo = 'directa'), 0.72) ratio_dir)
  select g.product_id, c.name, g.liquidacion,
    case when g.liquidacion then (select string_agg(coalesce(r.color, 'todo el producto'), ', ') from reglas r where r.product_id = g.product_id) end,
    case when g.liquidacion then (select liq from obj) else (select general from obj) end,
    round(c.costo_u), c.insumo_pieza,
    coalesce(pb.n, 0), coalesce(pb.rev, 0), pb.items, pb.pmin, pb.pmax,
    coalesce(r.pz, 0), round(r.neto_pz), round(r.neto_pz_reciente), round(r.min_pz),
    coalesce(d.pz, 0), round(d.neto_pz), round(coalesce(d.ratio, (select ratio_dir from glob)), 3),
    round(r.neto_pz / nullif(c.costo_u, 0), 2),
    round(pb.pmin * coalesce(d.ratio, (select ratio_dir from glob)) / nullif(c.costo_u, 0), 2),
    round(r.neto_pz - c.costo_u),
    case when r.neto_pz is null then null else r.neto_pz >= mn.min_neto end,
    round(mn.min_neto),
    round(mn.min_neto / coalesce(d.ratio, (select ratio_dir from glob)))
  from grupos g
  join costo c on c.product_id = g.product_id
  join minimo mn on mn.product_id = g.product_id and mn.liquidacion = g.liquidacion
  left join pubs pb on pb.product_id = g.product_id
  left join agg r on r.product_id = g.product_id and r.liquidacion = g.liquidacion and r.modo = 'reventa'
  left join agg d on d.product_id = g.product_id and d.liquidacion = g.liquidacion and d.modo = 'directa'
  where pb.n > 0 or g.liquidacion;
$function$;

create or replace function public.liquidacion_sugerida()
 returns table(product_id integer, producto text, color text, desde date, stock integer, vendidas integer, pct numeric, costo_u numeric, valor_costo numeric, dias integer, umbral numeric, pospuesta_hasta date, alerta boolean)
 language sql
 stable
 set search_path to 'public'
as $function$
  with cfg as (
    select coalesce((select (value->>'valor')::int from settings where key = 'liquidacion_dias'), 60) dias,
           coalesce((select (value->>'valor')::numeric from settings where key = 'liquidacion_pct'), 10) pct
  ),
  stk as (
    select v.product_id, coalesce(v.color, '') color, sum(x.q)::int q from (
      select s.variant_id, s.available + s.in_transit q from stock_full_actual() s where s.variant_id is not null
      union all select b.variant_id, b.casa from stock_bodega b
    ) x join variants v on v.id = x.variant_id group by 1, 2
  ),
  -- Ventas pagadas: v_ventas se calcula UNA sola vez (antes, una vez por producto).
  vendidos as materialized (
    select vv.product_id, coalesce(vv.color, '') color, vv.fecha, vv.quantity
    from v_ventas vv where vv.status = 'paid' and vv.product_id is not null
  ),
  ven as (
    select vd.product_id, vd.color, sum(vd.quantity)::int q
    from vendidos vd where vd.fecha >= current_date - (select dias from cfg)
    group by 1, 2
  ),
  primera as (select vd.product_id, min(vd.fecha) f from vendidos vd group by 1),
  inicio as (
    select p.id product_id, least((select min(i.date_created)::date from meli_items i where i.product_id = p.id),
                                  pr.f,
                                  p.created_at::date) desde
    from products p left join primera pr on pr.product_id = p.id
  ),
  costo as (
    select p.id product_id, coalesce(p.grams, 0) * coalesce(gp.precio, 0) + coalesce(p.cost_fixed, 0) costo_u
    from products p left join lateral (select precio from gold_price_for(current_date, p.proveedor, p.kilates) limit 1) gp on true
  )
  select s.product_id, p.name, s.color, ini.desde, s.q, coalesce(v.q, 0),
    round(100.0 * coalesce(v.q, 0) / (s.q + coalesce(v.q, 0)), 1),
    round(c.costo_u), round(c.costo_u * s.q), (select dias from cfg), (select pct from cfg), pp.hasta,
    100.0 * coalesce(v.q, 0) / (s.q + coalesce(v.q, 0)) < (select pct from cfg) and (pp.hasta is null or pp.hasta < current_date)
  from stk s
  join products p on p.id = s.product_id
  join inicio ini on ini.product_id = s.product_id
  join costo c on c.product_id = s.product_id
  left join ven v on v.product_id = s.product_id and v.color = s.color
  left join liquidacion_pospuestas pp on pp.product_id = s.product_id and pp.color = s.color
  where s.q > 0
    and ini.desde <= current_date - (select dias from cfg)
    and not exists (select 1 from liquidaciones l where l.product_id = s.product_id and (l.color is null or l.color = s.color))
    and (public.is_allowed() or auth.role() = 'service_role')
  order by 7, 9 desc;
$function$;
