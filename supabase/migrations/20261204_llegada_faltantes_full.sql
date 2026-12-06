-- Al registrar la llegada de una compra, aplicar los faltantes de envíos a Full de esas mismas tallas.
-- Caso: bodega_aplicar_envios_full guarda en bodega_envios_full.faltante lo que llegó a Full sin que hubiera
-- piezas en bodega (la compra todavía no se había registrado). Si después se suma la compra completa a bodega,
-- esas piezas quedarían contadas dos veces (en Full y en bodega).
-- Regla: por cada talla que entra, se toman sus faltantes no ignorados con fecha desde 7 días antes de la compra
-- (los más viejos primero) y se descuenta min(faltante, piezas que entran) de bodega, moviéndolo a "descontado".
-- Cada descuento queda en stock_movements con kind 'a_full', ref 'full:<fecha>:<inventory_id>'.
begin;

create or replace function public.compra_faltantes_full(p_compra_id bigint)
returns table (fecha date, inventory_id text, variant_id int, faltante int)
language sql stable set search_path = public as $$
  select e.fecha, e.inventory_id, e.variant_id, e.faltante
  from public.bodega_envios_full e, public.proveedor_movimientos c
  where c.id = p_compra_id and c.tipo = 'compra'
    and e.variant_id is not null and not e.ignorado and coalesce(e.faltante, 0) > 0
    and e.fecha >= c.fecha - 7
  order by e.variant_id, e.fecha, e.inventory_id
$$;
revoke execute on function public.compra_faltantes_full(bigint) from anon;

create or replace function public.compra_registrar_llegada(p_compra_id bigint, p_items jsonb, p_nota text default null, p_completa boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
declare c public.proveedor_movimientos; v_prov text; v_total int; it record; f record; v_resto int; v_x int;
begin
  if not public.is_allowed() then raise exception 'No autorizado'; end if;
  select * into c from public.proveedor_movimientos where id = p_compra_id and tipo = 'compra' for update;
  if not found then raise exception 'La compra % no existe', p_compra_id; end if;
  select nombre into v_prov from public.proveedores where id = c.proveedor_id;
  perform set_config('app.mov_ref', 'compra:' || p_compra_id, true);
  v_total := public.bodega_entrada(
    coalesce(p_items, '[]'::jsonb),
    coalesce(nullif(trim(p_nota), ''), 'Llegada de compra #' || p_compra_id || ' · ' || coalesce(v_prov, '') || ' · ' || to_char(c.fecha, 'DD/MM/YYYY')));
  if v_total = 0 and not p_completa then raise exception 'Escribe cuántas piezas llegaron en cada talla'; end if;

  -- Faltantes de envíos a Full de esas tallas: esas piezas ya están en Full, no se quedan en bodega.
  perform set_config('app.mov_kind', 'a_full', true);
  for it in select x.variant_id, sum(x.qty)::int qty from jsonb_to_recordset(coalesce(p_items, '[]'::jsonb)) as x(variant_id int, qty int)
            where x.qty > 0 group by x.variant_id loop
    v_resto := it.qty;
    for f in select e.fecha, e.inventory_id, e.faltante from public.bodega_envios_full e
             where e.variant_id = it.variant_id and not e.ignorado and coalesce(e.faltante, 0) > 0 and e.fecha >= c.fecha - 7
             order by e.fecha, e.inventory_id for update loop
      exit when v_resto <= 0;
      v_x := least(f.faltante, v_resto);
      perform set_config('app.mov_ref', 'full:' || f.fecha::text || ':' || f.inventory_id, true);
      perform set_config('app.mov_note', 'Faltante del envío a Full del ' || to_char(f.fecha, 'DD/MM/YYYY') || ' aplicado al recibir la compra ' || p_compra_id, true);
      update public.stock_bodega set casa = casa - v_x, updated_at = now() where variant_id = it.variant_id;
      update public.bodega_envios_full set descontado = descontado + v_x, faltante = faltante - v_x, updated_at = now()
       where fecha = f.fecha and inventory_id = f.inventory_id;
      v_resto := v_resto - v_x;
    end loop;
  end loop;
  perform set_config('app.mov_ref', '', true);
  perform set_config('app.mov_note', '', true);
  perform set_config('app.mov_kind', '', true);

  update public.proveedor_movimientos
     set estado_recepcion = case when p_completa then 'recibida' else 'parcial' end
   where id = p_compra_id;
  return v_total;
end $$;
revoke execute on function public.compra_registrar_llegada(bigint, jsonb, text, boolean) from public, anon;
grant execute on function public.compra_registrar_llegada(bigint, jsonb, text, boolean) to authenticated;

commit;
