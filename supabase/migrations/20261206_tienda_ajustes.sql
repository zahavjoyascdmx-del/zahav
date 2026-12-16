-- Ajustes de la tienda encontrados al probar el flujo completo de una compra (crear pedido → pago → venta en el ERP).
--
-- 1. tienda.arr(): convierte en lista vacía cualquier dato de Mercado Libre que no sea lista (null, texto…),
--    para que una publicación con datos raros no tumbe el catálogo ni los pedidos.
-- 2. tienda_pedido_crear: la variable del ciclo `l` chocaba con el alias `l` de dos consultas ("column reference
--    is ambiguous") y las fotos de una pieza sin fotos propias venían como null de JSON. Ningún pedido se podía crear.
-- 3. tienda_admin_guardar_config revisa el tipo de cada dato antes de guardarlo.
-- 4. tienda_srv_pago: Mercado Pago avisa varias veces del mismo pago; solo se anota en el historial cuando algo cambia,
--    y un aviso con menos datos no borra los que ya se tenían (método, meses, lo que recibes neto).
-- 5. Los folios vuelven a empezar en ZJ-1001 (las pruebas, que se deshicieron, habían gastado algunos números).
-- 6. El catálogo trae la familia de Mercado Libre (family_id / family_name): las publicaciones de un mismo modelo
--    (una por talla o color) se muestran en la tienda como una sola pieza con sus opciones.

create or replace function tienda.arr(j jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(j) = 'array' then j else '[]'::jsonb end
$$;
revoke all on function tienda.arr(jsonb) from public, anon, authenticated;

create or replace function tienda.ofertas()
returns table (
  item_id text, variation_id bigint, variant_id int, product_id int, titulo text, dominio text,
  color text, talla text, precio_ml numeric, precio_regular numeric, precio numeric,
  disp text, dias int, max_qty int, foto_ids text[]
)
language sql stable security definer set search_path = '' as $$
  with c as (select tienda.cfg() as cfg),
  it as (
    select i.item_id, i.title, i.raw, i.price, i.variant_id, i.product_id, i.logistic_type, i.available_quantity,
           i.has_variations, i.sale_price, i.sale_regular,
           (i.sale_price is not null and i.sale_price > 0 and i.sale_synced_at > now() - interval '36 hours'
            and (i.sale_hasta is null or i.sale_hasta > now())) as con_precio,
           (i.sale_hasta is not null and i.sale_hasta <= now() and i.sale_regular > 0) as promo_vencida,
           (select (st->'value_struct'->>'number')::int
              from jsonb_array_elements(tienda.arr(i.raw->'sale_terms')) st
             where st->>'id' = 'MANUFACTURING_TIME' and st->'value_struct'->>'number' ~ '^[0-9]+$' limit 1) as fab_dias
    from public.meli_items i, c
    where i.status = 'active'
      and i.raw->>'domain_id' in (select jsonb_array_elements_text(tienda.arr(c.cfg->'dominios')))
      and i.item_id not in (select jsonb_array_elements_text(tienda.arr(c.cfg->'excluir_items')))
  ),
  filas as (
    select it.item_id, v.variation_id, v.variant_id, it.product_id, it.title, it.raw->>'domain_id' as dominio,
           v.color, v.talla,
           case when it.con_precio then it.sale_price when it.promo_vencida then it.sale_regular
                else coalesce(v.price, it.price) end as p_ml,
           case when it.con_precio and it.sale_regular > it.sale_price then it.sale_regular end as p_reg,
           v.available_quantity as qty, it.logistic_type, it.fab_dias,
           (select array_agg(e.value) from jsonb_array_elements_text(tienda.arr(vr.j->'picture_ids')) e) as foto_ids
    from it
    join public.meli_variations v on v.item_id = it.item_id
    left join lateral (
      select e.value as j from jsonb_array_elements(tienda.arr(it.raw->'variations')) e
      where (e.value->>'id') = v.variation_id::text limit 1
    ) vr on true
    where it.has_variations
    union all
    select it.item_id, null::bigint, it.variant_id, it.product_id, it.title, it.raw->>'domain_id',
           (select coalesce(a->>'value_name', a->'values'->0->>'name')
              from jsonb_array_elements(tienda.arr(it.raw->'attributes')) a where a->>'id' = 'COLOR' limit 1),
           (select coalesce(a->>'value_name', a->'values'->0->>'name')
              from jsonb_array_elements(tienda.arr(it.raw->'attributes')) a where a->>'id' = 'SIZE' limit 1),
           case when it.con_precio then it.sale_price when it.promo_vencida then it.sale_regular else it.price end,
           case when it.con_precio and it.sale_regular > it.sale_price then it.sale_regular end,
           it.available_quantity, it.logistic_type, it.fab_dias, null::text[]
    from it
    where not it.has_variations
  )
  select f.item_id, f.variation_id, f.variant_id, f.product_id, f.title, f.dominio, f.color, f.talla,
         f.p_ml, f.p_reg,
         floor(f.p_ml * (100 - least(50, greatest(0, coalesce((c.cfg->>'descuento_pct')::numeric, 5)))) / 100),
         d.disp,
         case when d.disp = 'fabricacion' then f.fab_dias end,
         least(10, case d.disp
           when 'inmediata' then case when coalesce(sb.casa, 0) > 0 then sb.casa else f.qty end
           when 'fabricacion' then f.qty
           when 'sobre_pedido' then least(f.qty, 3)
           else 0 end),
         f.foto_ids
  from filas f
  cross join c
  left join public.stock_bodega sb on sb.variant_id = f.variant_id
  cross join lateral (
    select case
      when coalesce(sb.casa, 0) > 0 then 'inmediata'
      when f.logistic_type is distinct from 'fulfillment' and f.qty > 0 and coalesce(f.fab_dias, 0) > 0 then 'fabricacion'
      when f.logistic_type is distinct from 'fulfillment' and f.qty > 0 then 'inmediata'
      when f.qty > 0 and coalesce((c.cfg->>'sobre_pedido')::boolean, true) then 'sobre_pedido'
      else 'agotado' end as disp
  ) d
  where f.p_ml > 0
$$;

create or replace function tienda.foto(p_item text, p_ids text[]) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p->>'secure_url' from public.meli_items i, jsonb_array_elements(tienda.arr(i.raw->'pictures')) p
      where i.item_id = p_item and p->>'id' = any(coalesce(p_ids, '{}')) limit 1),
    (select i.raw->'pictures'->0->>'secure_url' from public.meli_items i where i.item_id = p_item))
$$;

create or replace function public.tienda_catalogo(p_llave text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_cfg jsonb;
begin
  if not tienda.llave_ok(p_llave) then raise exception 'no autorizado' using errcode = '42501'; end if;
  v_cfg := tienda.cfg();
  return jsonb_build_object(
    'config', tienda.cfg_publica(v_cfg),
    'generado', now(),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.item_id,
        'titulo', i.title,
        'familia', i.raw->>'family_id',
        'nombre', nullif(trim(i.raw->>'family_name'), ''),
        'dominio', i.raw->>'domain_id',
        'product_id', i.product_id,
        'vendidos', i.sold_quantity,
        'garantia', (select st->>'value_name' from jsonb_array_elements(tienda.arr(i.raw->'sale_terms')) st
                      where st->>'id' = 'WARRANTY_TIME' limit 1),
        'fotos', coalesce((select jsonb_agg(jsonb_build_object('id', p->>'id', 'url', p->>'secure_url') order by o)
                             from jsonb_array_elements(tienda.arr(i.raw->'pictures')) with ordinality as x(p, o)), '[]'::jsonb),
        'atributos', coalesce((select jsonb_agg(jsonb_build_object('id', a->>'id', 'n', a->>'name', 'v', a->>'value_name'))
                                 from jsonb_array_elements(tienda.arr(i.raw->'attributes')) a
                                where a->>'id' in ('MATERIAL', 'MAIN_MATERIAL', 'METAL_PURITY', 'GEMSTONE_TYPES', 'STONE_SHAPE',
                                                   'WEIGHT', 'LENGTH', 'WIDTH', 'FINISH', 'FINISH_TYPE', 'CLASP_TYPE',
                                                   'UNITS_PER_PACK', 'RING_TYPE', 'LINE', 'FILTRABLE_GENDER')
                                  and nullif(a->>'value_name', '') is not null), '[]'::jsonb),
        'variantes', o.variantes
      ) order by i.title)
      from public.meli_items i
      join (
        select ofe.item_id,
               jsonb_agg(jsonb_build_object('vid', ofe.variation_id, 'color', ofe.color, 'talla', ofe.talla,
                 'precio_ml', ofe.precio_ml, 'precio_regular', ofe.precio_regular, 'precio', ofe.precio,
                 'disp', ofe.disp, 'dias', ofe.dias, 'max', ofe.max_qty, 'fotos', ofe.foto_ids)) as variantes
        from tienda.ofertas() ofe
        group by ofe.item_id
      ) o on o.item_id = i.item_id
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.tienda_pedido_crear(p_llave text, p_sesion text, p_datos jsonb, p_ip text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_cfg jsonb := tienda.cfg();
  v_cli uuid := tienda.cliente_de(p_sesion);
  v_email text := lower(trim(coalesce(p_datos->>'email', '')));
  v_nombre text := left(trim(coalesce(p_datos->>'nombre', '')), 120);
  v_tel text := left(regexp_replace(coalesce(p_datos->>'telefono', ''), '\D', '', 'g'), 15);
  v_dir_id uuid := tienda.uuid_o_null(p_datos->>'direccion_id');
  v_dir jsonb;
  v_err text;
  v_lineas jsonb;
  l jsonb;
  v_rango text[];
  v_t numeric;
  v_sub numeric := 0;
  v_ahorro numeric := 0;
  v_envio numeric := 0;
  v_errores jsonb := '[]'::jsonb;
  v_id bigint;
  v_folio text;
  v_token uuid;
  v_horas numeric;
  v_n int;
begin
  if not tienda.llave_ok(p_llave) then raise exception 'no autorizado' using errcode = '42501'; end if;
  if not coalesce((v_cfg->>'activa')::boolean, true) then
    return jsonb_build_object('ok', false, 'error', 'Por el momento la tienda no está recibiendo pedidos. Escríbenos por WhatsApp.');
  end if;
  if v_cli is not null then
    select c.email into v_email from tienda.clientes c where c.id = v_cli;
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or length(v_email) > 200 then
    return jsonb_build_object('ok', false, 'error', 'Revisa tu correo electrónico.');
  end if;
  if length(v_nombre) < 3 then return jsonb_build_object('ok', false, 'error', 'Escribe tu nombre completo.'); end if;
  if length(v_tel) < 10 then return jsonb_build_object('ok', false, 'error', 'Escribe un teléfono de 10 dígitos.'); end if;

  select count(*) into v_n from tienda.pedidos
   where estado = 'pendiente' and created_at > now() - interval '1 hour'
     and (email = v_email or (p_ip is not null and ip = left(p_ip, 64)));
  if v_n >= 6 then
    return jsonb_build_object('ok', false, 'error', 'Tienes varios pedidos sin pagar. Espera unos minutos o escríbenos por WhatsApp.');
  end if;

  if v_cli is not null and v_dir_id is not null then
    select tienda.dir_limpia(to_jsonb(d)) into v_dir from tienda.direcciones d where d.id = v_dir_id and d.cliente_id = v_cli;
    if v_dir is null then return jsonb_build_object('ok', false, 'error', 'Elige una dirección de envío.'); end if;
  else
    v_err := tienda.dir_valida(p_datos->'direccion');
    if v_err is not null then return jsonb_build_object('ok', false, 'error', v_err); end if;
    v_dir := tienda.dir_limpia(p_datos->'direccion');
  end if;

  if coalesce(jsonb_typeof(p_datos->'items'), '') <> 'array' or jsonb_array_length(p_datos->'items') = 0 then
    return jsonb_build_object('ok', false, 'error', 'Tu carrito está vacío.');
  end if;
  if jsonb_array_length(p_datos->'items') > 30 then
    return jsonb_build_object('ok', false, 'error', 'Son demasiadas piezas para un solo pedido. Escríbenos por WhatsApp.');
  end if;

  with req as (
    select x->>'item_id' as item_id,
           case when coalesce(x->>'variation_id', '') ~ '^[0-9]{1,18}$' then (x->>'variation_id')::bigint end as variation_id,
           nullif(left(trim(coalesce(x->>'talla', '')), 10), '') as talla_elegida,
           sum(least(20, greatest(1, case when coalesce(x->>'cantidad', '') ~ '^[0-9]{1,3}$' then (x->>'cantidad')::int else 1 end)))::int as cantidad
    from jsonb_array_elements(p_datos->'items') x
    group by 1, 2, 3
  )
  select jsonb_agg(jsonb_build_object('req', to_jsonb(req), 'o', to_jsonb(o)) order by req.item_id) into v_lineas
  from req
  left join tienda.ofertas() o on o.item_id = req.item_id and o.variation_id is not distinct from req.variation_id;

  for l in select * from jsonb_array_elements(v_lineas) loop
    if jsonb_typeof(l->'o') is distinct from 'object' or (l->'o'->>'item_id') is null or (l->'o'->>'precio') is null then
      v_errores := v_errores || jsonb_build_object('item_id', l->'req'->'item_id', 'variation_id', l->'req'->'variation_id',
                                                   'error', 'Esta pieza ya no está disponible.');
      continue;
    end if;
    if l->'o'->>'disp' = 'agotado' then
      v_errores := v_errores || jsonb_build_object('item_id', l->'req'->'item_id', 'variation_id', l->'req'->'variation_id',
                                                   'error', 'Esta pieza se agotó.');
    elsif (l->'req'->>'cantidad')::int > (l->'o'->>'max_qty')::int then
      v_errores := v_errores || jsonb_build_object('item_id', l->'req'->'item_id', 'variation_id', l->'req'->'variation_id',
                                                   'error', format('Solo hay %s disponible(s).', l->'o'->>'max_qty'), 'max', (l->'o'->>'max_qty')::int);
    end if;
    -- Anillos "a medida" (talla 4-9 en ML): el cliente elige su talla dentro del rango.
    v_rango := regexp_match(coalesce(l->'o'->>'talla', ''), '^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$');
    if v_rango is not null then
      v_t := case when coalesce(l->'req'->>'talla_elegida', '') ~ '^\d{1,2}(\.\d)?$' then (l->'req'->>'talla_elegida')::numeric end;
      if v_t is null or v_t < v_rango[1]::numeric or v_t > v_rango[2]::numeric then
        v_errores := v_errores || jsonb_build_object('item_id', l->'req'->'item_id', 'variation_id', l->'req'->'variation_id',
                                                     'error', format('Elige tu talla (de %s a %s).', v_rango[1], v_rango[2]));
      end if;
    end if;
  end loop;
  if jsonb_array_length(v_errores) > 0 then
    return jsonb_build_object('ok', false, 'error', 'Algunas piezas de tu carrito cambiaron. Revísalas.', 'items', v_errores);
  end if;

  select sum((ln->'o'->>'precio')::numeric * (ln->'req'->>'cantidad')::int),
         sum(greatest(0, (ln->'o'->>'precio_ml')::numeric - (ln->'o'->>'precio')::numeric) * (ln->'req'->>'cantidad')::int)
    into v_sub, v_ahorro
    from jsonb_array_elements(v_lineas) as ls(ln);
  if coalesce(v_sub, 0) <= 0 then return jsonb_build_object('ok', false, 'error', 'Tu carrito está vacío.'); end if;
  v_envio := case when v_sub >= coalesce((v_cfg->>'envio_gratis_desde')::numeric, 299) then 0
                  else coalesce((v_cfg->>'envio_costo')::numeric, 99) end;
  v_horas := least(48, greatest(1, coalesce((v_cfg->>'pago_horas')::numeric, 3)));

  v_id := nextval(pg_get_serial_sequence('tienda.pedidos', 'id'));
  v_folio := 'ZJ-' || v_id;
  insert into tienda.pedidos (id, folio, cliente_id, email, nombre, telefono, direccion, guardar_direccion,
                              subtotal, envio, total, ahorro, notas, ip, expira)
  values (v_id, v_folio, coalesce(v_cli, (select c.id from tienda.clientes c where c.email = v_email)), v_email, v_nombre, v_tel,
          v_dir, v_dir_id is null and coalesce((p_datos->>'guardar_direccion')::boolean, true),
          v_sub, v_envio, v_sub + v_envio, v_ahorro, nullif(left(trim(coalesce(p_datos->>'notas', '')), 500), ''),
          left(p_ip, 64), now() + make_interval(mins => (v_horas * 60)::int))
  returning token into v_token;

  insert into tienda.pedido_items (pedido_id, item_id, variation_id, variant_id, product_id, titulo, color, talla, imagen,
                                   cantidad, precio_ml, precio, disponibilidad, dias)
  select v_id, ln->'o'->>'item_id', (ln->'o'->>'variation_id')::bigint, (ln->'o'->>'variant_id')::int, (ln->'o'->>'product_id')::int,
         ln->'o'->>'titulo', ln->'o'->>'color',
         case when ln->'req'->>'talla_elegida' is not null and (ln->'o'->>'talla') ~ '^\s*\d+(\.\d+)?\s*-\s*\d+(\.\d+)?\s*$'
              then ln->'req'->>'talla_elegida' else ln->'o'->>'talla' end,
         tienda.foto(ln->'o'->>'item_id', (select array_agg(e.value) from jsonb_array_elements_text(tienda.arr(ln->'o'->'foto_ids')) e)),
         (ln->'req'->>'cantidad')::int, (ln->'o'->>'precio_ml')::numeric, (ln->'o'->>'precio')::numeric,
         ln->'o'->>'disp', (ln->'o'->>'dias')::int
    from jsonb_array_elements(v_lineas) as ls(ln);

  if v_cli is not null and v_dir_id is null and coalesce((p_datos->>'guardar_direccion')::boolean, true) then
    perform tienda.dir_insertar(v_cli, v_dir, false);
  end if;
  if v_cli is not null then
    update tienda.clientes set nombre = coalesce(nombre, v_nombre), telefono = coalesce(telefono, v_tel) where id = v_cli;
  end if;
  insert into tienda.eventos (pedido_id, tipo, detalle) values (v_id, 'creado', jsonb_build_object('total', v_sub + v_envio));
  return jsonb_build_object('ok', true, 'token', v_token, 'folio', v_folio, 'total', v_sub + v_envio);
end $$;

create or replace function public.tienda_admin_guardar_config(p_cfg jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v jsonb; k text;
begin
  if not public.is_allowed() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if coalesce(jsonb_typeof(p_cfg), 'object') <> 'object' then raise exception 'Configuración inválida'; end if;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v
    from jsonb_each(coalesce(p_cfg, '{}'::jsonb)) e
   where e.key in ('activa', 'descuento_pct', 'envio_gratis_desde', 'envio_costo', 'sobre_pedido', 'sobre_pedido_dias',
                   'inmediata_dias', 'pago_horas', 'cuotas_max', 'excluir_pagos', 'paqueterias', 'paquete', 'contenido',
                   'asegurar', 'origen', 'correo_avisos', 'remitente', 'url', 'excluir_items');
  -- Cada dato con su tipo: un valor raro aquí podría tumbar el catálogo o los cobros.
  foreach k in array array['excluir_pagos', 'paqueterias', 'excluir_items'] loop
    if v ? k and jsonb_typeof(v->k) <> 'array' then raise exception 'El dato % debe ser una lista', k; end if;
  end loop;
  foreach k in array array['paquete', 'origen'] loop
    if v ? k and jsonb_typeof(v->k) <> 'object' then raise exception 'El dato % no es válido', k; end if;
  end loop;
  foreach k in array array['descuento_pct', 'envio_gratis_desde', 'envio_costo', 'pago_horas', 'cuotas_max'] loop
    if v ? k and jsonb_typeof(v->k) <> 'number' then raise exception 'El dato % debe ser un número', k; end if;
    if v ? k and (v->>k)::numeric < 0 then raise exception 'El dato % no puede ser negativo', k; end if;
  end loop;
  foreach k in array array['activa', 'sobre_pedido', 'asegurar'] loop
    if v ? k and jsonb_typeof(v->k) <> 'boolean' then raise exception 'El dato % debe ser sí o no', k; end if;
  end loop;
  foreach k in array array['sobre_pedido_dias', 'inmediata_dias', 'contenido', 'correo_avisos', 'remitente', 'url'] loop
    if v ? k and jsonb_typeof(v->k) <> 'string' then raise exception 'El dato % debe ser texto', k; end if;
  end loop;
  if v ? 'descuento_pct' and (v->>'descuento_pct')::numeric > 50 then
    raise exception 'El descuento debe estar entre 0 y 50%%';
  end if;
  if v ? 'cuotas_max' and (v->>'cuotas_max')::numeric not between 1 and 24 then
    raise exception 'Los meses deben estar entre 1 y 24';
  end if;
  if v ? 'pago_horas' and (v->>'pago_horas')::numeric not between 1 and 48 then
    raise exception 'El tiempo para pagar debe estar entre 1 y 48 horas';
  end if;
  if v ? 'url' and v->>'url' !~ '^https://[a-z0-9.-]+\.[a-z]{2,}(/.*)?$' then
    raise exception 'La dirección de la tienda debe empezar con https://';
  end if;
  if coalesce(v->>'correo_avisos', '') <> '' and v->>'correo_avisos' !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' then
    raise exception 'Revisa el correo para avisos';
  end if;
  if v ? 'url' then v := v || jsonb_build_object('url', rtrim(v->>'url', '/')); end if;
  insert into public.settings (key, value, updated_at)
  values ('tienda', v, now())
  on conflict (key) do update set value = coalesce(public.settings.value, '{}'::jsonb) || excluded.value, updated_at = now();
  return tienda.cfg() - 'negocio';
end $$;

revoke all on function tienda.ofertas() from public, anon, authenticated;
revoke all on function tienda.foto(text, text[]) from public, anon, authenticated;

create or replace function public.tienda_srv_pago(p_pago jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  p tienda.pedidos;
  v_status text := p_pago->>'status';
  v_monto numeric := nullif(p_pago->>'transaction_amount', '')::numeric;
  v_neto numeric := nullif(p_pago->'transaction_details'->>'net_received_amount', '')::numeric;
  v_cuotas int := case when p_pago->>'installments' ~ '^[0-9]{1,3}$' then (p_pago->>'installments')::int end;
  v_mismo boolean;
  v_nuevo boolean := false;
begin
  select * into p from tienda.pedidos where folio = p_pago->>'external_reference' for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'pedido no encontrado'); end if;
  v_mismo := p.mp_pago_id is not distinct from (p_pago->>'id');
  if not (v_mismo and p.mp_estado is not distinct from v_status
          and p.mp_detalle is not distinct from coalesce(p_pago->>'status_detail', p.mp_detalle)) then
    insert into tienda.eventos (pedido_id, tipo, detalle)
    values (p.id, 'pago_' || coalesce(v_status, 'desconocido'), jsonb_build_object('id', p_pago->'id', 'detalle', p_pago->'status_detail',
            'monto', v_monto, 'metodo', p_pago->'payment_method_id', 'tipo', p_pago->'payment_type_id'));
  end if;
  -- Un intento rechazado posterior no reemplaza un pago ya aprobado.
  if p.mp_estado = 'approved' and coalesce(v_status, '') not in ('approved', 'refunded', 'charged_back')
     and p.mp_pago_id is distinct from p_pago->>'id' then
    return jsonb_build_object('ok', true, 'nuevo', false, 'estado', p.estado, 'folio', p.folio);
  end if;
  update tienda.pedidos set
    mp_pago_id = p_pago->>'id', mp_estado = v_status,
    mp_detalle = case when v_mismo then coalesce(p_pago->>'status_detail', mp_detalle) else p_pago->>'status_detail' end,
    mp_metodo = case when v_mismo then coalesce(p_pago->>'payment_method_id', mp_metodo) else p_pago->>'payment_method_id' end,
    mp_tipo = case when v_mismo then coalesce(p_pago->>'payment_type_id', mp_tipo) else p_pago->>'payment_type_id' end,
    mp_cuotas = case when v_mismo then coalesce(v_cuotas, mp_cuotas) else v_cuotas end,
    mp_monto = case when v_mismo then coalesce(v_monto, mp_monto) else v_monto end,
    mp_neto = case when v_mismo then coalesce(v_neto, mp_neto) else v_neto end,
    updated_at = now()
  where id = p.id;

  if v_status = 'approved' and p.pagado_at is null and p.estado in ('pendiente', 'cancelado') then
    if coalesce(p_pago->>'currency_id', 'MXN') <> 'MXN' or coalesce(v_monto, 0) + 1 < p.total then
      insert into tienda.eventos (pedido_id, tipo, detalle)
      values (p.id, 'alerta', jsonb_build_object('mensaje', 'El monto pagado no coincide con el total del pedido', 'pagado', v_monto, 'total', p.total));
      return jsonb_build_object('ok', true, 'nuevo', false, 'alerta', 'monto', 'folio', p.folio);
    end if;
    update tienda.pedidos set estado = 'pagado', pagado_at = coalesce(nullif(p_pago->>'date_approved', '')::timestamptz, now()),
                              guia_estado = 'pendiente', cancelado_at = null, updated_at = now()
     where id = p.id;
    perform tienda.registrar_venta(p.id);
    v_nuevo := true;
  elsif v_status in ('refunded', 'charged_back') and p.pagado_at is not null and p.estado <> 'reembolsado' then
    update tienda.pedidos set estado = 'reembolsado', updated_at = now() where id = p.id;
    update public.direct_sales set estado = 'cancelada',
           notas = coalesce(notas || E'\n', '') || 'Pago devuelto en Mercado Pago (' || v_status || ')'
     where id = any(coalesce(p.ventas_erp, '{}'));
  end if;
  return jsonb_build_object('ok', true, 'nuevo', v_nuevo, 'id', p.id, 'folio', p.folio);
end $$;

-- Folios desde ZJ-1001 mientras no haya pedidos reales.
select setval('tienda.pedidos_id_seq', 1000, true) where not exists (select 1 from tienda.pedidos);
