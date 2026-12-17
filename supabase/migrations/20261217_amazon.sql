-- Amazon México (SP-API): credenciales privadas, lo que ya hay en Amazon, el catálogo armado desde
-- las publicaciones activas de Mercado Libre y el registro de corridas.
-- La función de borde "amazon" hace las llamadas a Amazon; la ERP solo la lanza con amazon_correr().

-- ------------------------------------------------------------------ credenciales (nunca salen de la base)
create table if not exists private.amazon_credentials (
  id int primary key default 1 check (id = 1),
  seller_id text not null,
  client_id text not null,
  client_secret text not null,
  refresh_token text not null,
  marketplace_id text not null default 'A1AM78C64UM0Y8', -- Amazon.com.mx
  access_token text,
  expires_at timestamptz,
  updated_at timestamptz not null default now()
);

-- La ERP guarda las llaves (solo la cuenta permitida). Un campo vacío conserva el valor anterior.
create or replace function public.amazon_guardar_credenciales(p_seller_id text, p_client_id text, p_client_secret text, p_refresh_token text)
returns void language plpgsql security definer set search_path to 'private', 'public'
as $$
declare v private.amazon_credentials;
begin
  if not public.is_allowed() then raise exception 'No autorizado'; end if;
  select * into v from private.amazon_credentials where id = 1;
  insert into private.amazon_credentials (id, seller_id, client_id, client_secret, refresh_token, access_token, expires_at, updated_at)
  values (
    1,
    coalesce(nullif(trim(p_seller_id), ''), v.seller_id),
    coalesce(nullif(trim(p_client_id), ''), v.client_id),
    coalesce(nullif(trim(p_client_secret), ''), v.client_secret),
    coalesce(nullif(trim(p_refresh_token), ''), v.refresh_token),
    null, null, now()
  )
  on conflict (id) do update set
    seller_id = excluded.seller_id, client_id = excluded.client_id, client_secret = excluded.client_secret,
    refresh_token = excluded.refresh_token, access_token = null, expires_at = null, updated_at = now();
end;
$$;
revoke all on function public.amazon_guardar_credenciales(text, text, text, text) from public, anon;
grant execute on function public.amazon_guardar_credenciales(text, text, text, text) to authenticated;

-- Solo para la función de borde (service_role).
create or replace function public.amazon_get_credentials()
returns table(seller_id text, client_id text, client_secret text, refresh_token text, marketplace_id text, access_token text, expires_at timestamptz)
language sql security definer set search_path to 'private', 'public'
as $$ select seller_id, client_id, client_secret, refresh_token, marketplace_id, access_token, expires_at from private.amazon_credentials where id = 1; $$;
revoke all on function public.amazon_get_credentials() from public, anon, authenticated;
grant execute on function public.amazon_get_credentials() to service_role;

create or replace function public.amazon_save_token(p_access text, p_expires timestamptz)
returns void language sql security definer set search_path to 'private', 'public'
as $$ update private.amazon_credentials set access_token = p_access, expires_at = p_expires where id = 1; $$;
revoke all on function public.amazon_save_token(text, timestamptz) from public, anon, authenticated;
grant execute on function public.amazon_save_token(text, timestamptz) to service_role;

-- ------------------------------------------------------------------ corridas
create table if not exists public.amazon_corridas (
  id bigserial primary key,
  accion text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running',
  stats jsonb,
  error text
);

-- ------------------------------------------------------------------ lo que ya está en Amazon (lo trae "traer")
create table if not exists public.amazon_items (
  sku text primary key,
  asin text,
  titulo text,
  status text[],
  product_type text,
  precio numeric,
  cantidad integer,
  canal text,            -- DEFAULT = envías tú · AMAZON_NA = Logística de Amazon (FBA)
  creado timestamptz,
  actualizado timestamptz,
  raw jsonb,
  synced_at timestamptz not null default now()
);

-- Esquemas de Amazon por tipo de producto (para saber qué datos pide cada categoría).
create table if not exists public.amazon_esquemas (
  product_type text primary key,
  requeridos text[],
  temas_variacion text[],
  schema jsonb,
  synced_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ catálogo para Amazon (armado desde ML)
create table if not exists public.amazon_catalogo (
  sku text primary key,
  parent_sku text,                 -- en un hijo: el SKU del padre; null = publicación suelta
  es_padre boolean not null default false,
  familia text not null,
  orden integer not null default 0,
  item_id text,
  variation_id bigint,
  product_id integer,
  variant_id integer,
  tipo text,                       -- argolla · anillo · pulsera · collar · aretes · otro
  product_type text,               -- tipo de producto de Amazon (RING, NECKLACE…)
  tema_variacion text,             -- talla · color · talla_color
  titulo text not null,
  color text,
  talla text,
  precio_ml numeric,
  precio_ml_promo numeric,
  precio_amazon numeric,
  stock_ml integer,
  stock_casa integer,
  fotos text[],
  descripcion text,
  atributos jsonb,                 -- atributos de ML: {"BRAND": "Zahav", "METAL_PURITY": "10", ...}
  -- comparación con Amazon y envío
  amazon_sku text,                 -- SKU que ya existe en Amazon para esta pieza (si existe)
  asin text,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'ya_existe', 'omitido', 'validado', 'con_errores', 'enviado', 'publicado', 'rechazado')),
  problemas jsonb,
  revisado_at timestamptz,
  enviado_at timestamptz,
  armado_at timestamptz not null default now()
);
create index if not exists amazon_catalogo_familia on public.amazon_catalogo (familia, orden);

-- RLS: solo la cuenta permitida lee; las escrituras van por funciones o por la función de borde.
do $$
declare t text;
begin
  foreach t in array array['amazon_corridas', 'amazon_items', 'amazon_esquemas', 'amazon_catalogo'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists allowed_read on public.%I', t);
    execute format('create policy allowed_read on public.%I for select to authenticated using ((select public.is_allowed()))', t);
  end loop;
end $$;
drop policy if exists allowed_update on public.amazon_catalogo;
create policy allowed_update on public.amazon_catalogo for update to authenticated using ((select public.is_allowed())) with check ((select public.is_allowed()));

-- Ajustes de Amazon: precio base (lista o promo de ML), % de aumento y canal de envío.
insert into public.settings (key, value, updated_at)
values ('amazon', '{"aumento_pct": 10, "precio_base": null, "canal": "DEFAULT"}'::jsonb, now())
on conflict (key) do nothing;

-- ------------------------------------------------------------------ armar el catálogo desde ML
-- Toma las publicaciones ACTIVAS de ML. Las publicaciones con variaciones quedan como familia (padre + tallas).
-- Las publicaciones sueltas que solo cambian de talla (Paris 5, Paris 5.5…) se juntan en una familia.
-- Los SKU repetidos en ML se publican una sola vez. Respeta el estado y la liga con Amazon de lo ya armado.
create or replace function public.amazon_armar_catalogo()
returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare
  v_aj jsonb := coalesce((select value from public.settings where key = 'amazon'), '{}'::jsonb);
  v_pct numeric := coalesce((v_aj->>'aumento_pct')::numeric, 10);
  v_base text := v_aj->>'precio_base';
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

  -- Lo que ya no está activo en ML y nunca se envió a Amazon, sale del catálogo.
  delete from public.amazon_catalogo c
  where c.armado_at < now() - interval '1 second' and c.estado in ('pendiente', 'validado', 'con_errores', 'omitido');

  -- Liga con lo que ya está en Amazon por el mismo SKU.
  update public.amazon_catalogo c set amazon_sku = a.sku, asin = coalesce(c.asin, a.asin),
    estado = case when c.estado in ('pendiente', 'validado', 'con_errores') then 'ya_existe' else c.estado end
  from public.amazon_items a where a.sku = c.sku and c.amazon_sku is null;

  select count(*) into v_n from public.amazon_catalogo;
  return jsonb_build_object('filas', v_n, 'precio_base', v_base, 'aumento_pct', v_pct);
end;
$$;
revoke all on function public.amazon_armar_catalogo() from public, anon;
grant execute on function public.amazon_armar_catalogo() to authenticated, service_role;

-- ------------------------------------------------------------------ lanzar la función de borde desde la ERP
create or replace function public.amazon_correr(p_accion text, p_payload jsonb default '{}'::jsonb)
returns bigint language plpgsql security definer set search_path to 'private', 'public', 'extensions'
as $$
begin
  if not public.is_allowed() then raise exception 'No autorizado'; end if;
  if p_accion not in ('probar', 'traer', 'esquemas', 'validar', 'publicar') then raise exception 'Acción no válida'; end if;
  return private.call_edge('amazon', jsonb_build_object('accion', p_accion) || coalesce(p_payload, '{}'::jsonb));
end;
$$;
revoke all on function public.amazon_correr(text, jsonb) from public, anon;
grant execute on function public.amazon_correr(text, jsonb) to authenticated;

create or replace function public.amazon_conexion_estado()
returns jsonb language sql security definer set search_path to 'private', 'public'
as $$
  select case when not public.is_allowed() then null else jsonb_build_object(
    'conectado', exists (select 1 from private.amazon_credentials),
    'seller_id', (select seller_id from private.amazon_credentials where id = 1),
    'guardado', (select updated_at from private.amazon_credentials where id = 1),
    'ultima', (select jsonb_build_object('accion', accion, 'status', status, 'fin', finished_at, 'error', error, 'stats', stats)
               from public.amazon_corridas order by id desc limit 1)
  ) end;
$$;
revoke all on function public.amazon_conexion_estado() from public, anon;
grant execute on function public.amazon_conexion_estado() to authenticated;
