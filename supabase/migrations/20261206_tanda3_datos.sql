-- Tanda 3: dinero real de ML, devoluciones de Full, ligas manuales del catálogo y reconexión con ML.
-- Una sola migración; la aprueba el dueño.

-- ============================================================ c. Ventas cubiertas por ML (bpp_covered) y reembolsadas por ML (reimbursed)
-- ML cubrió el reclamo y liberó el dinero: cuentan como cobradas. Antes bpp_covered contaba $0 (pago "refunded" y orden cancelada)
-- y reimbursed salía "en disputa". Columnas nuevas al final (status_detail, cubierto_ml); las existentes no cambian.
create or replace view public.v_pagos with (security_invoker = true) as
 select payment_id,
    order_id,
    status,
    date_approved,
    transaction_amount,
    net_received_amount,
    ret_iva,
    ret_isr,
    fee_meli,
    fee_mp,
    fee_envio,
    cupon,
    (jsonb_array_length(charges) > 0) as con_cargos,
    charges,
    coalesce(((raw ->> 'transaction_amount_refunded'))::numeric, (0)::numeric) as reembolsado,
    (status = 'in_mediation' or (status = 'charged_back' and coalesce(status_detail, '') <> 'reimbursed')) as en_disputa,
        case
            when coalesce(status_detail, '') in ('bpp_covered', 'reimbursed') then net_received_amount
            when (status = any (array['refunded'::text, 'cancelled'::text, 'rejected'::text])) then (0)::numeric
            when ((coalesce(((raw ->> 'transaction_amount_refunded'))::numeric, (0)::numeric) > (0)::numeric) and (coalesce(transaction_amount, (0)::numeric) > (0)::numeric)) then greatest((0)::numeric, (coalesce(net_received_amount, (0)::numeric) * ((1)::numeric - (((raw ->> 'transaction_amount_refunded'))::numeric / transaction_amount))))
            else net_received_amount
        end as neto_efectivo,
    status_detail,
    (coalesce(status_detail, '') in ('bpp_covered', 'reimbursed')) as cubierto_ml
   from public.meli_payments p;

create or replace view public.v_ordenes with (security_invoker = true) as
 with it as (
         select oi.order_id,
            sum(oi.quantity) as piezas,
            sum(((oi.quantity)::numeric * oi.unit_price)) as venta,
            sum(((oi.quantity)::numeric * oi.sale_fee)) as sale_fee
           from public.meli_order_items oi
          group by oi.order_id
        ), pg as (
         select vp.order_id,
            sum(vp.ret_iva) as ret_iva,
            sum(vp.ret_isr) as ret_isr,
            sum(vp.cupon) as cupon,
            sum(vp.neto_efectivo) as neto_recibido,
            sum(vp.reembolsado) filter (where not vp.cubierto_ml) as reembolsado,
            bool_or(vp.en_disputa) as en_disputa,
            sum(vp.fee_meli) as fee_meli,
            sum(vp.fee_envio) as fee_envio,
            bool_and(vp.con_cargos) as con_cargos,
            bool_or(vp.cubierto_ml) as cubierto_ml
           from public.v_pagos vp
          where (vp.status = any (array['approved'::text, 'in_mediation'::text, 'refunded'::text, 'charged_back'::text]))
          group by vp.order_id
        ), base as (
         select o.order_id,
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
            ((o.date_created at time zone 'America/Mexico_City'::text))::date as fecha_calc,
                case
                    -- ML cubrió el reclamo y liberó el dinero: es una venta cobrada aunque la orden diga cancelada
                    when coalesce(pg.cubierto_ml, false) and coalesce(pg.neto_recibido, (0)::numeric) > 0.01 then 'paid'::text
                    when ((o.status = 'paid'::text) and (coalesce(pg.reembolsado, (0)::numeric) > (0)::numeric) and (coalesce(pg.neto_recibido, (0)::numeric) <= 0.01)) then 'refunded'::text
                    else o.status
                end as status_calc,
            it.piezas,
            it.venta,
            it.sale_fee,
            pg.ret_iva as pg_iva,
            pg.ret_isr as pg_isr,
            pg.cupon as pg_cupon,
            pg.neto_recibido as pg_neto,
            pg.fee_meli,
            pg.fee_envio,
            pg.con_cargos,
            coalesce(pg.reembolsado, (0)::numeric) as reembolsado,
            coalesce(pg.en_disputa, false) as en_disputa,
            s.logistic_type,
            s.status as envio_status,
                case
                    when (s.seller_cost is null) then null::numeric
                    else (s.seller_cost / (count(*) over (partition by o.shipping_id))::numeric)
                end as envio_ship,
                case
                    when (pg.neto_recibido is null) then 'sin_pago'::text
                    when pg.con_cargos then 'directa'::text
                    when (it.sale_fee is null) then 'reventa'::text
                    else 'directa_estimada'::text
                end as modo,
            coalesce(pg.cubierto_ml, false) as cubierto_ml
           from (((public.meli_orders o
             left join it on ((it.order_id = o.order_id)))
             left join pg on ((pg.order_id = o.order_id)))
             left join public.meli_shipments s on ((s.shipment_id = o.shipping_id)))
        ), calc as (
         select b.*,
                case
                    when (b.modo = 'directa'::text) then b.fee_meli
                    when (b.modo = 'reventa'::text) then (0)::numeric
                    else coalesce(b.sale_fee, (0)::numeric)
                end as comision,
                case
                    when (b.modo = 'directa'::text) then b.fee_envio
                    when (b.modo = 'reventa'::text) then (0)::numeric
                    else b.envio_ship
                end as envio,
                case
                    when (b.modo = 'directa'::text) then coalesce(b.pg_iva, (0)::numeric)
                    when (b.modo = 'reventa'::text) then (0)::numeric
                    else round(((coalesce(b.venta, (0)::numeric) * (8)::numeric) / (116)::numeric), 2)
                end as ret_iva,
                case
                    when (b.modo = 'directa'::text) then coalesce(b.pg_isr, (0)::numeric)
                    when (b.modo = 'reventa'::text) then (0)::numeric
                    else round(((coalesce(b.venta, (0)::numeric) * 2.5) / (116)::numeric), 2)
                end as ret_isr,
                case
                    when (b.modo = 'directa'::text) then coalesce(b.pg_cupon, (0)::numeric)
                    else (0)::numeric
                end as cupon
           from base b
        )
 select order_id,
    pack_id,
    date_created,
    fecha_calc as fecha,
    status_calc as status,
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
        case
            when (modo = any (array['directa'::text, 'reventa'::text])) then pg_neto
            else ((((venta - coalesce(comision, (0)::numeric)) - coalesce(envio, (0)::numeric)) - ret_iva) - ret_isr)
        end as neto_recibido,
    coalesce(con_cargos, false) as con_cargos,
    logistic_type,
    envio_status,
    modo,
    (modo = any (array['sin_pago'::text, 'directa_estimada'::text])) as estimado,
    en_disputa,
    reembolsado,
    cubierto_ml
   from calc c;

-- ============================================================ a. Cobrado que después se canceló o devolvió
-- Órdenes canceladas o devueltas cuyo pago sí se aprobó (el dinero entró y luego se regresó), por día de la venta.
create or replace function public.ventas_devueltas_por_dia(p_desde date, p_hasta date)
returns table(fecha date, ordenes bigint, cobrado numeric, depositado numeric)
language sql stable security invoker set search_path to 'public'
as $function$
  select o.fecha, count(distinct o.order_id), coalesce(sum(p.transaction_amount), 0), coalesce(sum(p.net_received_amount), 0)
  from public.v_ordenes o
  join public.meli_payments p on p.order_id = o.order_id and p.date_approved is not null
  where o.status in ('cancelled', 'refunded') and o.fecha between p_desde and p_hasta
  group by o.fecha order by o.fecha;
$function$;

-- ============================================================ e. Lo que ML paga por pieza (neto depositado ÷ piezas) por publicación
create or replace function public.neto_por_pieza(p_dias integer default 60)
returns table(item_id text, piezas numeric, neto numeric, venta numeric)
language sql stable security invoker set search_path to 'public'
as $function$
  select oi.item_id, sum(oi.quantity)::numeric,
    sum(o.neto_recibido * ((oi.quantity * oi.unit_price) / nullif(o.venta, 0))),
    sum(oi.quantity * oi.unit_price)
  from public.v_ordenes o
  join public.meli_order_items oi on oi.order_id = o.order_id
  where o.status = 'paid' and o.fecha >= (now() at time zone 'America/Mexico_City')::date - p_dias
    and o.neto_recibido is not null and o.venta > 0
  group by oi.item_id;
$function$;

-- ============================================================ d. Lo que regresa de Full (solo lectura)
-- retiro: piezas en retiro de Full (withdrawal) · perdidas: perdidas por ML (lost), según la foto de stock más reciente.
-- domicilio: devoluciones de reclamos que van a la dirección del vendedor (no a Full), entregadas o en camino.
create or replace function public.full_regresos(p_desde date default '2026-10-12')
returns table(tipo text, fecha date, inventory_id text, item_id text, producto text, title text, piezas integer, precio numeric, claim_id bigint, order_id bigint, estado text)
language sql stable security invoker set search_path to 'public'
as $function$
  with ult as (
    select distinct on (s.inventory_id) s.* from public.meli_stock_snapshots s order by s.inventory_id, s.snapshot_date desc
  ), nad as (
    select u.snapshot_date, u.inventory_id, u.item_id, d->>'status' st, (d->>'quantity')::int q
    from ult u, jsonb_array_elements(coalesce(u.detail->'not_available_detail', '[]'::jsonb)) d
    where d->>'status' in ('withdrawal', 'lost')
  )
  select case n.st when 'withdrawal' then 'retiro' else 'perdida' end, n.snapshot_date, n.inventory_id, n.item_id,
    p.name, i.title, n.q, i.price, null::bigint, null::bigint, n.st
  from nad n
  left join public.meli_items i on i.item_id = n.item_id
  left join public.products p on p.id = i.product_id
  where n.q > 0
  union all
  select 'domicilio', (c.date_created at time zone 'America/Mexico_City')::date, null, oi.item_id, p.name, oi.title,
    oi.quantity, oi.unit_price, c.claim_id, c.order_id, r->>'status'
  from public.meli_claims c
  cross join lateral jsonb_array_elements(case jsonb_typeof(c.returns) when 'array' then c.returns when 'object' then jsonb_build_array(c.returns) else '[]'::jsonb end) r
  join public.meli_order_items oi on oi.order_id = c.order_id
  left join public.meli_items i on i.item_id = oi.item_id
  left join public.products p on p.id = i.product_id
  where c.date_created >= p_desde
    and r->>'status' in ('delivered', 'shipped', 'label_generated')
    and coalesce(r->'shipments'->0->'destination'->>'name', '') = 'seller_address';
$function$;

-- ============================================================ f. Ligas manuales publicación → producto que la tarea de cada hora respeta
create table if not exists public.meli_items_producto_manual (
  item_id text primary key,
  product_id integer references public.products(id),
  nota text,
  updated_at timestamptz not null default now(),
  updated_by text default (auth.jwt() ->> 'email')
);
alter table public.meli_items_producto_manual enable row level security;
drop policy if exists allowed_all on public.meli_items_producto_manual;
create policy allowed_all on public.meli_items_producto_manual for all to authenticated
  using ((select public.is_allowed())) with check ((select public.is_allowed()));

-- La Churumbela 10k 1.5mm (publicación con publicidad) que el título no reconoce y la tarea de cada hora dejaba sin producto.
insert into public.meli_items_producto_manual (item_id, product_id, nota, updated_by)
select 'MLM2456121681', p.id, 'Liga manual (la tarea de cada hora la borraba)', 'sistema'
from public.products p where p.id = 18 and p.name ilike 'Churumbela 10k 1.5mm%'
on conflict (item_id) do nothing;

create or replace function public.map_catalog()
returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare
  n_items int; n_vars int; n_items_nv int; n_oi int;
begin
  -- 1. publicaciones -> producto (lo ligado a mano manda sobre el título)
  update public.meli_items i set product_id = coalesce(m.product_id, public.product_for_title(i.title))
  from public.meli_items i2 left join public.meli_items_producto_manual m on m.item_id = i2.item_id
  where i2.item_id = i.item_id
    and i.product_id is distinct from coalesce(m.product_id, public.product_for_title(i.title));
  get diagnostics n_items = row_count;

  -- 2. variantes desde variaciones
  insert into public.variants (product_id, color, talla)
  select distinct i.product_id, public.eff_color(v.color, i.title), public.eff_talla(v.talla, v.color)
  from public.meli_variations v join public.meli_items i on i.item_id = v.item_id
  where i.product_id is not null
  on conflict (product_id, color, talla) do nothing;

  update public.meli_variations v set variant_id = va.id
  from public.meli_items i, public.variants va
  where i.item_id = v.item_id and i.product_id is not null
    and va.product_id = i.product_id
    and va.color = public.eff_color(v.color, i.title)
    and va.talla = public.eff_talla(v.talla, v.color)
    and v.variant_id is distinct from va.id;
  get diagnostics n_vars = row_count;

  -- 3. publicaciones sin variaciones -> variante desde el título
  insert into public.variants (product_id, color, talla)
  select distinct i.product_id, public.color_from_title(i.title), public.talla_from_title(i.title)
  from public.meli_items i
  where i.product_id is not null and coalesce(i.has_variations, false) = false
  on conflict (product_id, color, talla) do nothing;

  update public.meli_items i set variant_id = va.id
  from public.variants va
  where i.product_id is not null and coalesce(i.has_variations, false) = false
    and va.product_id = i.product_id
    and va.color = public.color_from_title(i.title)
    and va.talla = public.talla_from_title(i.title)
    and i.variant_id is distinct from va.id;
  get diagnostics n_items_nv = row_count;

  -- 4a. líneas de orden por variación conocida
  update public.meli_order_items oi set variant_id = v.variant_id
  from public.meli_variations v
  where v.variation_id = oi.variation_id and oi.variation_id <> 0
    and v.variant_id is not null and oi.variant_id is distinct from v.variant_id;

  -- 4b. líneas de orden de publicaciones sin variaciones
  update public.meli_order_items oi set variant_id = i.variant_id
  from public.meli_items i
  where i.item_id = oi.item_id and oi.variation_id = 0
    and i.variant_id is not null and oi.variant_id is distinct from i.variant_id;

  -- 4c. resto: producto por título de la línea, color/talla por atributos o título
  insert into public.variants (product_id, color, talla)
  select distinct public.product_for_title(oi.title),
    case when public.norm_color(oi.color) <> '' then public.norm_color(oi.color) else public.color_from_title(oi.title) end,
    case when public.eff_talla(oi.talla, oi.color) <> '' then public.eff_talla(oi.talla, oi.color) else public.talla_from_title(oi.title) end
  from public.meli_order_items oi
  where oi.variant_id is null and public.product_for_title(oi.title) is not null
  on conflict (product_id, color, talla) do nothing;

  update public.meli_order_items oi set variant_id = va.id
  from public.variants va
  where oi.variant_id is null
    and va.product_id = public.product_for_title(oi.title)
    and va.color = case when public.norm_color(oi.color) <> '' then public.norm_color(oi.color) else public.color_from_title(oi.title) end
    and va.talla = case when public.eff_talla(oi.talla, oi.color) <> '' then public.eff_talla(oi.talla, oi.color) else public.talla_from_title(oi.title) end;
  get diagnostics n_oi = row_count;

  return jsonb_build_object('items', n_items, 'variations', n_vars, 'items_sin_variacion', n_items_nv, 'order_items', n_oi);
end;
$function$;

-- ============================================================ h. Conexión con Mercado Libre (aviso y reconexión del dueño)
-- Estado: app_id (público, va en la URL de autorización de ML), vencimiento del token y último error de renovación.
create or replace function public.meli_conexion_estado()
returns jsonb language plpgsql stable security definer set search_path to 'public', 'private'
as $function$
declare r jsonb;
begin
  if not public.is_allowed() then raise exception 'No autorizado'; end if;
  select jsonb_build_object(
    'app_id', c.app_id,
    'expira', c.expires_at,
    'claims_estado', (select value #>> '{}' from public.settings where key = 'meli_claims_estado'),
    'error_token', (select jsonb_build_object('fecha', s.started_at, 'error', left(s.error, 300))
                    from public.sync_runs s
                    where s.started_at > now() - interval '3 hours' and s.error ilike '%renovar el token%'
                    order by s.id desc limit 1),
    'ultima_ok', (select max(s.finished_at) from public.sync_runs s where s.kind = 'incremental' and s.status in ('ok', 'partial'))
  ) into r
  from private.meli_credentials c order by c.id limit 1;
  return coalesce(r, '{}'::jsonb);
end $function$;
revoke execute on function public.meli_conexion_estado() from public, anon;
grant execute on function public.meli_conexion_estado() to authenticated;

-- Reconexión: la app recibe el code de ML y lo canjea meli-claims (kind "code"), que valida que sea la misma cuenta de ML.
create or replace function public.meli_reconectar(p_code text, p_redirect text)
returns bigint language plpgsql security definer set search_path to 'private', 'public', 'extensions'
as $function$
begin
  if not public.is_allowed() then raise exception 'No autorizado'; end if;
  if p_code !~ '^TG-[A-Za-z0-9-]+$' then raise exception 'Código de autorización inválido'; end if;
  if p_redirect !~ '^https://[a-z0-9.-]+/meli/callback$' then raise exception 'Dirección de regreso inválida'; end if;
  return private.call_edge('meli-claims', jsonb_build_object('kind', 'code', 'code', p_code, 'redirect_uri', p_redirect));
end $function$;
revoke execute on function public.meli_reconectar(text, text) from public, anon;
grant execute on function public.meli_reconectar(text, text) to authenticated;

-- Funciones nuevas: solo para sesiones permitidas.
revoke execute on function public.ventas_devueltas_por_dia(date, date) from public, anon;
grant execute on function public.ventas_devueltas_por_dia(date, date) to authenticated, service_role;
revoke execute on function public.neto_por_pieza(integer) from public, anon;
grant execute on function public.neto_por_pieza(integer) to authenticated, service_role;
revoke execute on function public.full_regresos(date) from public, anon;
grant execute on function public.full_regresos(date) to authenticated, service_role;
