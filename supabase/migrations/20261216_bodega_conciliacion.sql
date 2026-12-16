-- Revisión de entradas sin registrar en Bodega (16-dic-2026, pedido del dueño).
--
-- Problema: a veces una compra llega y no se registra por talla en Bodega. Las piezas se quedan
-- juntas en bodega, se mandan directo a Full o entran con el conteo semanal sin registrarse como entrada.
--
-- Esta función junta las tres huellas que dejan esas piezas:
--   1) llegaron a Full sin estar en bodega (bodega_envios_full.faltante);
--   2) aparecieron de más en un conteo o ajuste y no están ligadas a una compra (stock_movements);
--   3) compras pendientes o parciales cuyos gramos todavía no aparecen en ningún lado.
--
-- La usa el supervisor diario: si lo que apareció cuadra por gramos con una compra, registra la llegada
-- (compra_registrar_llegada suma a bodega y resta en el acto lo que ya se fue a Full, así que el stock no
-- cambia); si una compra no aparece, avisa que probablemente está en bodega sin registrar.
-- Ojo: los gramos de la app llevan 0.1-0.2 g de más por pieza a propósito; los de la compra son reales.

create or replace function public.bodega_conciliacion(p_dias int default 30)
returns table(
  tipo text,                     -- 'compra' | 'full_sin_compra' | 'conteo_sin_compra'
  proveedor text,
  compra_id bigint,
  fecha date,                    -- fecha de la compra, del envío a Full o del conteo
  dias int,                      -- días desde esa fecha
  gramos_compra numeric,
  piezas_registradas int,
  g_registrados numeric,
  piezas_full_sin_entrada int,
  g_full_sin_entrada numeric,
  piezas_conteo_de_mas int,
  g_conteo_de_mas numeric,
  g_sin_explicar numeric,        -- gramos de la compra menos lo ya visto (registrado + Full sin entrada + conteo de más)
  detalle text)
language sql stable
set search_path to 'public'
as $function$
with hoy as (select (now() at time zone 'America/Mexico_City')::date as d),
compras as (
  select m.id, pr.nombre as proveedor, m.fecha, m.gramos
  from public.proveedor_movimientos m
  join public.proveedores pr on pr.id = m.proveedor_id
  cross join hoy
  where m.tipo = 'compra' and m.fecha >= hoy.d - p_dias
    and public.compra_estado_recepcion(m) in ('pendiente', 'parcial')
),
falt as (
  select e.fecha, p.proveedor, p.name, e.faltante as pz, e.faltante * coalesce(p.grams, 0) as g
  from public.bodega_envios_full e
  join public.variants v on v.id = e.variant_id
  join public.products p on p.id = v.product_id
  where not e.ignorado and coalesce(e.faltante, 0) > 0
),
cont as (
  select s.fecha, p.proveedor, p.name, s.qty as pz, s.qty * coalesce(p.grams, 0) as g
  from public.stock_movements s
  join public.products p on p.id = s.product_id
  where s.location = 'bodega' and s.kind in ('conteo', 'ajuste')
    and coalesce(s.ref, '') not like 'compra:%'
),
reg as (
  select substring(s.ref from 8)::bigint as compra_id, sum(s.qty) as pz, sum(s.qty * coalesce(p.grams, 0)) as g
  from public.stock_movements s
  join public.products p on p.id = s.product_id
  where s.ref ~ '^compra:[0-9]+$' and s.qty > 0
  group by 1
)
select 'compra'::text, c.proveedor, c.id, c.fecha, (h.d - c.fecha)::int, c.gramos,
       coalesce(r.pz, 0)::int, round(coalesce(r.g, 0), 1),
       coalesce(f.pz, 0)::int, round(coalesce(f.g, 0), 1),
       coalesce(k.pz, 0)::int, round(coalesce(k.g, 0), 1),
       round(c.gramos - coalesce(r.g, 0) - coalesce(f.g, 0) - coalesce(k.g, 0), 1),
       nullif(concat_ws(' · ', 'A Full sin entrada: ' || f.det, 'De más en conteo: ' || k.det), '')
from compras c
cross join hoy h
left join reg r on r.compra_id = c.id
left join lateral (
  select sum(y.pz) pz, sum(y.g) g, string_agg(y.name || ' ' || y.pz, ', ' order by y.name) det
  from (select x.name, sum(x.pz) pz, sum(x.g) g from falt x
        where x.proveedor = c.proveedor and x.fecha >= c.fecha - 7 group by x.name) y
) f on true
left join lateral (
  select sum(y.pz) pz, sum(y.g) g, string_agg(y.name || ' ' || y.pz, ', ' order by y.name) det
  from (select x.name, sum(x.pz) pz, sum(x.g) g from cont x
        where x.proveedor = c.proveedor and x.fecha >= c.fecha - 7 and x.pz > 0 group by x.name) y
) k on true
union all
select 'full_sin_compra', y.proveedor, null, y.fecha, (h.d - y.fecha)::int, null,
       null, null, sum(y.pz)::int, round(sum(y.g), 1), null, null, null,
       string_agg(y.name || ' ' || y.pz, ', ' order by y.name)
from (select x.proveedor, x.fecha, x.name, sum(x.pz) pz, sum(x.g) g from falt x group by 1, 2, 3) y
cross join hoy h
where y.fecha >= h.d - p_dias
  and not exists (select 1 from compras c where c.proveedor = y.proveedor and y.fecha >= c.fecha - 7)
group by y.proveedor, y.fecha, h.d
union all
select 'conteo_sin_compra', y.proveedor, null, y.fecha, (h.d - y.fecha)::int, null,
       null, null, null, null, sum(y.pz)::int, round(sum(y.g), 1), null,
       string_agg(y.name || ' ' || y.pz, ', ' order by y.name) filter (where y.pz <> 0)
from (select x.proveedor, x.fecha, x.name, sum(x.pz) pz, sum(x.g) g from cont x group by 1, 2, 3) y
cross join hoy h
where y.fecha >= h.d - p_dias
  and not exists (select 1 from compras c where c.proveedor = y.proveedor and y.fecha >= c.fecha - 7)
group by y.proveedor, y.fecha, h.d
having sum(y.pz) > 0
order by 1, 4, 2;
$function$;

comment on function public.bodega_conciliacion(int) is
  'Entradas sin registrar: compras abiertas contra piezas que llegaron a Full sin bodega o aparecieron de más en conteos (supervisor diario).';

revoke all on function public.bodega_conciliacion(int) from public, anon, authenticated;
grant execute on function public.bodega_conciliacion(int) to service_role;
