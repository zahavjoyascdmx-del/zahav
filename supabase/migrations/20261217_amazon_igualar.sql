-- Amazon: en una familia con tallas a precios distintos, todas toman el precio más alto (ajuste "igualar").
update public.settings set value = value || '{"igualar": "alto"}'::jsonb, updated_at = now() where key = 'amazon';

create or replace function public.amazon_armar_catalogo()
returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare
  v_aj jsonb := coalesce((select value from public.settings where key = 'amazon'), '{}'::jsonb);
  v_pct numeric := coalesce((v_aj->>'aumento_pct')::numeric, 10);
  v_base text := v_aj->>'precio_base';
  v_igualar text := v_aj->>'igualar';
  v_n int;
begin
  if auth.uid() is not null and not public.is_allowed() then raise exception 'No autorizado'; end if;

  create temp table _c on commit drop as
  with attrs as (
    select i.item_id,
      (select jsonb_object_agg(a->>'id', a->>'value_name') from jsonb_array_elements(coalesce(i.raw->'attributes', '[]')) a
        where a->>'value_name' is not null and a->>'id' not like 'SELLER_PACKAGE%' and a->>'id' not in ('SYI_PYMES_ID', 'GIFTABLE', 'IS_TOM_BRAND', 'IS_HIGHLIGHT_BRAND', 'PACKAGE_DATA_SOURCE')) a,
      (select array_agg(p->>'secure_url' order by o) from jsonb_array_elements(coalesce(i.raw->'pictures', '[]')) with ordinality p(p, o)) fotos
    from public.meli_items i where i.status = 'active'
  ),
  hijos as (
    -- 1) variaciones de publicaciones activas
    select i.item_id, v.variation_id, i.product_id, v.variant_id, i.category_id, i.title, i.descripcion, i.date_created,
      v.color, v.talla,
      nullif(trim(v.seller_sku), '') ml_sku,
      v.price precio_ml,
      round(v.price * coalesce(nullif(i.sale_price, 0), i.price) / nullif(i.price, 0), 2) precio_promo,
      v.available_quantity stock_ml,
      'ML:' || i.item_id grupo,
      i.title titulo_padre,
      coalesce((select array_agg(p->>'secure_url' order by o)
         from jsonb_array_elements(coalesce(i.raw->'pictures', '[]')) with ordinality p(p, o)
         join jsonb_array_elements(coalesce(
           (select rv->'picture_ids' from jsonb_array_elements(coalesce(i.raw->'variations', '[]')) rv where (rv->>'id')::bigint = v.variation_id), '[]')) pid on pid #>> '{}' = p->>'id'),
         a.fotos) fotos,
      a.a atributos
    from public.meli_items i
    join public.meli_variations v on v.item_id = i.item_id
    join attrs a on a.item_id = i.item_id
    where i.status = 'active'
    union all
    -- 2) publicaciones sueltas
    select i.item_id, null, i.product_id, i.variant_id, i.category_id, i.title, i.descripcion, i.date_created,
      coalesce(nullif(va.color, ''), a.a->>'COLOR'),
      case when coalesce(a.a->>'SIZE', '') ~ '^[0-9]+(\.[0-9]+)?$' then a.a->>'SIZE' else nullif(va.talla, '') end,
      nullif(trim(i.seller_sku), ''),
      i.price,
      coalesce(nullif(i.sale_price, 0), i.price),
      i.available_quantity,
      case when coalesce(a.a->>'SIZE', '') ~ '^[0-9]+(\.[0-9]+)?$'
        then 'T:' || coalesce(i.product_id::text, '') || ':' || coalesce(a.a->>'COLOR', '') || ':' || lower(regexp_replace(trim(i.title), '\s+[0-9]+(\.[0-9]+)?$', ''))
        else 'S:' || i.item_id end,
      regexp_replace(trim(i.title), '\s+[0-9]+(\.[0-9]+)?$', ''),
      a.fotos, a.a
    from public.meli_items i
    join attrs a on a.item_id = i.item_id
    left join public.variants va on va.id = i.variant_id
    where i.status = 'active' and not coalesce(i.has_variations, false)
  ),
  con_sku as (
    select h.*, coalesce(h.ml_sku, 'ZH-' || substr(h.item_id, 4) || coalesce('-' || right(h.variation_id::text, 6), '')) sku
    from hijos h
  ),
  -- Un SKU repetido en dos publicaciones de ML: se queda la que tiene descripción y es más reciente.
  unicos as (
    select * from (
      select c.*, row_number() over (partition by c.sku order by (c.descripcion is not null) desc, c.date_created desc nulls last) rn
      from con_sku c) x where rn = 1
  ),
  grupos as (
    select grupo, count(*) n, count(distinct coalesce(color, '')) ncolor, count(distinct coalesce(talla, '')) ntalla,
      min(item_id) item_ref
    from unicos group by grupo
  )
  select u.*, g.n, g.ncolor, g.ntalla,
    case when g.n > 1 then 'PADRE-' || substr(g.item_ref, 4) || case when u.grupo like 'T:%' then '-' || left(md5(u.grupo), 4) else '' end end parent_sku,
    case u.category_id
      when 'MLM191645' then 'argolla' when 'MLM1438' then 'anillo' when 'MLM1434' then 'pulsera'
      when 'MLM1436' then 'collar' when 'MLM457383' then 'collar' when 'MLM1432' then 'aretes' else 'otro' end tipo
  from unicos u join grupos g using (grupo);

  -- Familias en orden: argollas, anillos, pulseras, collares, aretes, otros; dentro, por producto y talla.
  create temp table _f on commit drop as
  select c.*,
    case c.tipo when 'argolla' then 1 when 'anillo' then 2 when 'pulsera' then 3 when 'collar' then 4 when 'aretes' then 5 else 9 end * 100000
      + coalesce(p.sort_order, 999) * 10 orden_base,
    lpad(coalesce(p.sort_order, 999)::text, 4, '0') || ' ' || lower(c.titulo_padre) familia
  from _c c left join public.products p on p.id = c.product_id;

  -- padres
  insert into public.amazon_catalogo as ac (sku, parent_sku, es_padre, familia, orden, item_id, product_id, tipo, product_type, tema_variacion,
    titulo, precio_ml, precio_ml_promo, precio_amazon, stock_ml, stock_casa, fotos, descripcion, atributos, armado_at)
  select distinct on (f.parent_sku)
    f.parent_sku, null, true, f.familia, f.orden_base, f.item_id, f.product_id, f.tipo, null,
    case when f.ncolor > 1 and f.ntalla > 1 then 'talla_color' when f.ntalla > 1 then 'talla' else 'color' end,
    regexp_replace(f.titulo_padre, '\s+', ' ', 'g'), null, null, null, null, null, f.fotos, f.descripcion, f.atributos, now()
  from _f f where f.parent_sku is not null
  order by f.parent_sku, f.date_created desc nulls last
  on conflict (sku) do update set
    parent_sku = excluded.parent_sku, es_padre = true, familia = excluded.familia, orden = excluded.orden, item_id = excluded.item_id,
    product_id = excluded.product_id, tipo = excluded.tipo, tema_variacion = excluded.tema_variacion, titulo = excluded.titulo,
    fotos = excluded.fotos, descripcion = excluded.descripcion, atributos = excluded.atributos, armado_at = now();

  -- hijos y sueltas
  insert into public.amazon_catalogo as ac (sku, parent_sku, es_padre, familia, orden, item_id, variation_id, product_id, variant_id, tipo, tema_variacion,
    titulo, color, talla, precio_ml, precio_ml_promo, precio_amazon, stock_ml, stock_casa, fotos, descripcion, atributos, armado_at)
  select f.sku, f.parent_sku, false, f.familia,
    f.orden_base + 1 + coalesce(round(case when f.talla ~ '^[0-9]+(\.[0-9]+)?$' then f.talla::numeric * 2 end)::int, 0),
    f.item_id, f.variation_id, f.product_id, f.variant_id, f.tipo,
    case when f.parent_sku is null then null when f.ncolor > 1 and f.ntalla > 1 then 'talla_color' when f.ntalla > 1 then 'talla' else 'color' end,
    left(regexp_replace(
      f.titulo_padre
        || case when f.variation_id is not null and f.color is not null and position(lower(f.color) in lower(f.titulo_padre)) = 0 then ' ' || f.color else '' end
        || case when f.talla is not null and f.tipo in ('argolla', 'anillo') then ' Talla ' || f.talla
                when f.talla is not null and f.variation_id is not null then ' ' || f.talla else '' end,
      '\s+', ' ', 'g'), 200),
    f.color, f.talla, f.precio_ml, f.precio_promo,
    case v_base when 'lista' then round(f.precio_ml * (1 + v_pct / 100)) when 'promo' then round(f.precio_promo * (1 + v_pct / 100)) end,
    f.stock_ml, coalesce(sb.casa, 0), f.fotos, f.descripcion, f.atributos, now()
  from _f f left join public.stock_bodega sb on sb.variant_id = f.variant_id
  on conflict (sku) do update set
    parent_sku = excluded.parent_sku, es_padre = false, familia = excluded.familia, orden = excluded.orden, item_id = excluded.item_id,
    variation_id = excluded.variation_id, product_id = excluded.product_id, variant_id = excluded.variant_id, tipo = excluded.tipo,
    tema_variacion = excluded.tema_variacion, titulo = excluded.titulo, color = excluded.color, talla = excluded.talla,
    precio_ml = excluded.precio_ml, precio_ml_promo = excluded.precio_ml_promo, precio_amazon = excluded.precio_amazon,
    stock_ml = excluded.stock_ml, stock_casa = excluded.stock_casa, fotos = excluded.fotos, descripcion = excluded.descripcion,
    atributos = excluded.atributos, armado_at = now();

  -- Una familia con tallas a precios distintos (publicaciones sueltas en ML con promociones distintas):
  -- todas las tallas toman el precio más alto (o el más bajo) de la familia, según el ajuste "igualar".
  if v_igualar in ('alto', 'bajo') then
    update public.amazon_catalogo c set precio_amazon = m.p
    from (select parent_sku, case when v_igualar = 'alto' then max(precio_amazon) else min(precio_amazon) end p
          from public.amazon_catalogo where parent_sku is not null and not es_padre and armado_at = now() group by parent_sku) m
    where c.parent_sku = m.parent_sku and not c.es_padre and c.armado_at = now() and c.precio_amazon is distinct from m.p;
  end if;

  -- Lo que ya no está activo en ML y nunca se envió a Amazon, sale del catálogo.
  delete from public.amazon_catalogo c
  where c.armado_at < now() - interval '1 second' and c.estado in ('pendiente', 'validado', 'con_errores', 'omitido');

  -- Liga con lo que ya está en Amazon por el mismo SKU.
  update public.amazon_catalogo c set amazon_sku = a.sku, asin = coalesce(c.asin, a.asin),
    estado = case when c.estado in ('pendiente', 'validado', 'con_errores') then 'ya_existe' else c.estado end
  from public.amazon_items a where a.sku = c.sku and c.amazon_sku is null;

  select count(*) into v_n from public.amazon_catalogo;
  return jsonb_build_object('filas', v_n, 'precio_base', v_base, 'aumento_pct', v_pct, 'igualar', v_igualar);
end;
$$;
revoke all on function public.amazon_armar_catalogo() from public, anon;
grant execute on function public.amazon_armar_catalogo() to authenticated, service_role;
