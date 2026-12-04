-- PENDIENTE: NO APLICAR hasta que el dueño confirme qué pieza física es cada inventario de Full.
--
-- Problema: un mismo inventario de Full (inventory_id) aparece en varias publicaciones (la cerrada vieja y la activa
-- nueva, o en Paris y en Atenas). Hoy:
--   * meli-sync (syncStock) guarda en la foto de stock la ÚLTIMA publicación que encuentra, muchas veces la cerrada.
--   * stock_full_actual hace "left join meli_variations v on v.inventory_id = ..." (cualquier variación con ese
--     inventario) y coalesce(v.variant_id, i.variant_id): puede ligar la talla equivocada o duplicar la fila.
-- Resultado: piezas que salen bajo publicaciones cerradas y la misma pieza contada como dos modelos.
--
-- Corrección (dos partes, van juntas):
--  1) meli-sync: elegir para cada inventario la publicación por prioridad de estado (activa > pausada > en revisión >
--     inactiva > cerrada). Ver meli-sync-liga-activa.md en esta carpeta.
--  2) Esta función: la talla sale de la publicación/variación elegida en la foto, no de cualquier variación.
--
-- Antes de aplicar, revisar con el dueño estos inventarios que están en dos modelos distintos:
--   GXJW14011 y HIKE13560 (variación de una publicación Paris cerrada y publicación Atenas activa).
-- Si la pieza física es Atenas, la corrección deja bien la cifra; si es Paris, hay que cambiar el producto de la
-- publicación activa en el catálogo, no aplicar esto.

create or replace function public.stock_full_actual()
returns table(inventory_id text, snapshot_date date, item_id text, variation_id bigint, variant_id integer, product_id integer,
  producto text, categoria text, color text, talla text, available integer, in_transit integer, not_available integer, item_status text, title text)
language sql stable set search_path to 'public'
as $function$
  with ult as (
    select distinct on (inventory_id) * from public.meli_stock_snapshots
    order by inventory_id, snapshot_date desc
  ),
  -- publicación preferida por inventario: activa > pausada > en revisión > inactiva > cerrada
  pref as (
    select distinct on (c.inventory_id) c.inventory_id, c.item_id, c.variation_id
    from (
      select v.inventory_id, v.item_id, v.variation_id from public.meli_variations v where v.inventory_id is not null
      union all
      select i.inventory_id, i.item_id, null::bigint from public.meli_items i where i.inventory_id is not null
    ) c
    join public.meli_items i on i.item_id = c.item_id
    order by c.inventory_id,
      case i.status when 'active' then 0 when 'paused' then 1 when 'under_review' then 2 when 'inactive' then 3 else 4 end,
      c.variation_id nulls last, i.last_updated desc nulls last
  )
  select s.inventory_id, s.snapshot_date, coalesce(pr.item_id, s.item_id), coalesce(pr.variation_id, s.variation_id),
    coalesce(v.variant_id, i.variant_id) as variant_id,
    p.id, p.name, p.category, va.color, va.talla,
    s.available, s.in_transit, s.not_available, i.status, i.title
  from ult s
  left join pref pr on pr.inventory_id = s.inventory_id
  left join public.meli_items i on i.item_id = coalesce(pr.item_id, s.item_id)
  left join public.meli_variations v on v.variation_id = coalesce(pr.variation_id, s.variation_id)
  left join public.variants va on va.id = coalesce(v.variant_id, i.variant_id)
  left join public.products p on p.id = va.product_id
  order by p.sort_order, p.name, va.color, nullif(regexp_replace(va.talla, '[^0-9.]', '', 'g'), '')::numeric nulls last;
$function$;
revoke execute on function public.stock_full_actual() from anon, public;
grant execute on function public.stock_full_actual() to authenticated, service_role;
