-- Tienda en línea, parte 2: la tienda habla con la base solo a través de la Edge Function `tienda` (service_role),
-- candado por pedido para guía y correos, precios de ML con fin de promoción, y tareas programadas de precios.

-- ============================================================ 1. Sin acceso directo de anon
-- El servidor de la tienda (Vercel) llama a la Edge Function con su llave; la función usa service_role.
revoke execute on function public.tienda_catalogo(text) from anon;
revoke execute on function public.tienda_descripciones(text, text[]) from anon;
revoke execute on function public.tienda_entrar(text, text, text) from anon;
revoke execute on function public.tienda_salir(text, text) from anon;
revoke execute on function public.tienda_cuenta(text, text) from anon;
revoke execute on function public.tienda_cuenta_guardar(text, text, jsonb) from anon;
revoke execute on function public.tienda_direccion_guardar(text, text, jsonb) from anon;
revoke execute on function public.tienda_direccion_borrar(text, text, text) from anon;
revoke execute on function public.tienda_pedido_crear(text, text, jsonb, text) from anon;
revoke execute on function public.tienda_pedido(text, text) from anon;

-- ============================================================ 2. Candado de trabajo por pedido
-- El aviso de Mercado Pago y la corrida periódica pueden llegar juntos: solo uno genera la guía y manda los correos.
alter table tienda.pedidos add column if not exists trabajo_at timestamptz;

create or replace function public.tienda_srv_tomar(p_id bigint) returns boolean
language sql volatile security definer set search_path = '' as $$
  with x as (
    update tienda.pedidos set trabajo_at = now()
     where id = p_id and (trabajo_at is null or trabajo_at < now() - interval '4 minutes')
    returning 1)
  select exists (select 1 from x)
$$;

create or replace function public.tienda_srv_soltar(p_id bigint) returns void
language sql volatile security definer set search_path = '' as $$
  update tienda.pedidos set trabajo_at = null where id = p_id
$$;

-- Guía: si antes falló y ahora salió, el dueño recibe otra vez el aviso (ya con la guía).
-- p_datos.sin_reintento: el error no se arregla solo (falta configurar algo): no reintentar hasta que el ERP lo pida.
create or replace function public.tienda_srv_guia(p_id bigint, p_ok boolean, p_datos jsonb) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_ok then
    update tienda.pedidos set guia_estado = 'generada', guia_numero = p_datos->>'numero', guia_paqueteria = p_datos->>'paqueteria',
      guia_servicio = p_datos->>'servicio', guia_pdf = p_datos->>'pdf', guia_rastreo = p_datos->>'rastreo',
      guia_costo = nullif(p_datos->>'costo', '')::numeric, guia_error = null, guia_at = now(),
      guia_intentos = guia_intentos + 1,
      correo_dueno_at = case when guia_estado = 'error' then null else correo_dueno_at end,
      updated_at = now()
     where id = p_id;
  else
    update tienda.pedidos set guia_estado = 'error', guia_error = left(p_datos->>'error', 1000),
      guia_intentos = case when coalesce((p_datos->>'sin_reintento')::boolean, false) then greatest(guia_intentos + 1, 4)
                           else guia_intentos + 1 end,
      updated_at = now()
     where id = p_id;
  end if;
  insert into tienda.eventos (pedido_id, tipo, detalle) values (p_id, case when p_ok then 'guia' else 'guia_error' end, p_datos);
end $$;

-- Correo que no se pudo mandar porque falta configurar algo: queda el error pero no cuenta como intento.
create or replace function public.tienda_srv_correo(p_id bigint, p_tipo text, p_ok boolean, p_error text default null) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v_config boolean := coalesce(p_error, '') like 'Falta configurar%';
begin
  if p_ok then
    update tienda.pedidos set
      correo_cliente_at = case when p_tipo = 'cliente' then now() else correo_cliente_at end,
      correo_dueno_at = case when p_tipo = 'dueno' then now() else correo_dueno_at end,
      correo_envio_at = case when p_tipo = 'envio' then now() else correo_envio_at end,
      updated_at = now()
     where id = p_id;
  else
    update tienda.pedidos set correo_intentos = correo_intentos + case when v_config then 0 else 1 end,
      correo_error = left(p_error, 500), updated_at = now()
     where id = p_id;
  end if;
  if p_ok or not exists (select 1 from tienda.eventos e where e.pedido_id = p_id and e.tipo = 'correo_' || p_tipo || '_error'
                                                         and e.detalle->>'error' = left(p_error, 500)) then
    insert into tienda.eventos (pedido_id, tipo, detalle)
    values (p_id, 'correo_' || p_tipo || case when p_ok then '' else '_error' end,
            case when p_ok then null else jsonb_build_object('error', left(p_error, 500)) end);
  end if;
end $$;

-- ============================================================ 3. Trabajo pendiente
-- conciliar: pedidos sin pagar con preferencia de MP (vigentes, recién vencidos o con pago en revisión).
-- procesar: pedidos pagados a los que les falta la guía o algún correo.
create or replace function public.tienda_srv_pendientes() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'conciliar', coalesce((select jsonb_agg(jsonb_build_object('folio', x.folio, 'pago', x.mp_pago_id, 'estado', x.mp_estado) order by x.id)
      from (select p.id, p.folio, p.mp_pago_id, p.mp_estado from tienda.pedidos p
             where p.pagado_at is null and p.mp_preferencia is not null
               and (p.estado = 'pendiente'
                    or (p.estado = 'cancelado' and p.cancelado_at > now() - interval '2 hours')
                    or (p.mp_estado in ('in_process', 'pending', 'authorized', 'in_mediation') and p.created_at > now() - interval '3 days'))
             order by p.id desc limit 40) x), '[]'::jsonb),
    'procesar', coalesce((select jsonb_agg(x.id order by x.id)
      from (select p.id from tienda.pedidos p
             where p.pagado_at is not null and p.estado <> 'reembolsado'
               and ((p.estado = 'pagado' and p.guia_estado in ('pendiente', 'error') and p.guia_intentos < 4
                     and (p.guia_estado = 'pendiente' or p.updated_at < now() - interval '20 minutes'))
                    or (p.correo_intentos < 6 and (p.correo_cliente_at is null or p.correo_dueno_at is null
                                                   or (p.estado = 'enviado' and p.correo_envio_at is null))))
             order by p.id limit 25) x), '[]'::jsonb))
$$;

create or replace function tienda.hay_trabajo() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from tienda.pedidos p
                  where (p.pagado_at is null and p.mp_preferencia is not null
                         and (p.estado = 'pendiente'
                              or (p.estado = 'cancelado' and p.cancelado_at > now() - interval '2 hours')
                              or (p.mp_estado in ('in_process', 'pending', 'authorized', 'in_mediation') and p.created_at > now() - interval '3 days')))
                     or (p.estado = 'pendiente' and p.expira < now() - interval '20 minutes')
                     or (p.pagado_at is not null and p.estado <> 'reembolsado'
                         and ((p.estado = 'pagado' and p.guia_estado in ('pendiente', 'error') and p.guia_intentos < 4)
                              or (p.correo_intentos < 6 and (p.correo_cliente_at is null or p.correo_dueno_at is null
                                                             or (p.estado = 'enviado' and p.correo_envio_at is null))))))
$$;

-- ============================================================ 4. Precio de ML: si la promoción ya terminó, no usarla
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
              from jsonb_array_elements(coalesce(i.raw->'sale_terms', '[]'::jsonb)) st
             where st->>'id' = 'MANUFACTURING_TIME' and st->'value_struct'->>'number' ~ '^[0-9]+$' limit 1) as fab_dias
    from public.meli_items i, c
    where i.status = 'active'
      and i.raw->>'domain_id' in (select jsonb_array_elements_text(c.cfg->'dominios'))
      and i.item_id not in (select jsonb_array_elements_text(c.cfg->'excluir_items'))
  ),
  filas as (
    select it.item_id, v.variation_id, v.variant_id, it.product_id, it.title, it.raw->>'domain_id' as dominio,
           v.color, v.talla,
           case when it.con_precio then it.sale_price when it.promo_vencida then it.sale_regular
                else coalesce(v.price, it.price) end as p_ml,
           case when it.con_precio and it.sale_regular > it.sale_price then it.sale_regular end as p_reg,
           v.available_quantity as qty, it.logistic_type, it.fab_dias,
           (select array_agg(e.value) from jsonb_array_elements_text(coalesce(vr.j->'picture_ids', '[]'::jsonb)) e) as foto_ids
    from it
    join public.meli_variations v on v.item_id = it.item_id
    left join lateral (
      select e.value as j from jsonb_array_elements(coalesce(it.raw->'variations', '[]'::jsonb)) e
      where (e.value->>'id') = v.variation_id::text limit 1
    ) vr on true
    where it.has_variations
    union all
    select it.item_id, null::bigint, it.variant_id, it.product_id, it.title, it.raw->>'domain_id',
           (select coalesce(a->>'value_name', a->'values'->0->>'name')
              from jsonb_array_elements(coalesce(it.raw->'attributes', '[]'::jsonb)) a where a->>'id' = 'COLOR' limit 1),
           (select coalesce(a->>'value_name', a->'values'->0->>'name')
              from jsonb_array_elements(coalesce(it.raw->'attributes', '[]'::jsonb)) a where a->>'id' = 'SIZE' limit 1),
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
revoke all on function tienda.ofertas() from public, anon, authenticated;

-- ============================================================ 5. ERP: también puede pedir precios y descripciones al momento
create or replace function public.tienda_admin_probar(p_accion text default 'probar') returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.is_allowed() then raise exception 'No autorizado' using errcode = '42501'; end if;
  if p_accion not in ('probar', 'dominio_correo', 'cron', 'precios', 'descripciones') then raise exception 'Acción desconocida'; end if;
  perform private.call_edge('tienda', jsonb_build_object('accion', p_accion));
  return jsonb_build_object('ok', true);
end $$;

-- ============================================================ 6. Permisos de lo nuevo
revoke all on function public.tienda_srv_tomar(bigint) from public, anon, authenticated;
revoke all on function public.tienda_srv_soltar(bigint) from public, anon, authenticated;
grant execute on function public.tienda_srv_tomar(bigint) to service_role;
grant execute on function public.tienda_srv_soltar(bigint) to service_role;
revoke all on function public.tienda_srv_guia(bigint, boolean, jsonb) from public, anon, authenticated;
revoke all on function public.tienda_srv_correo(bigint, text, boolean, text) from public, anon, authenticated;
revoke all on function public.tienda_srv_pendientes() from public, anon, authenticated;
grant execute on function public.tienda_srv_guia(bigint, boolean, jsonb) to service_role;
grant execute on function public.tienda_srv_correo(bigint, text, boolean, text) to service_role;
grant execute on function public.tienda_srv_pendientes() to service_role;
revoke all on function tienda.hay_trabajo() from public, anon, authenticated;
revoke all on function public.tienda_admin_probar(text) from public, anon;
grant execute on function public.tienda_admin_probar(text) to authenticated;

-- ============================================================ 7. Tareas programadas
-- Precios con promoción de ML cada 30 minutos (a los :12 y :42, lejos de la corrida de meli-sync a los :07).
select cron.unschedule('tienda-precios') where exists (select 1 from cron.job where jobname = 'tienda-precios');
select cron.schedule('tienda-precios', '12,42 * * * *', $$select private.call_edge('tienda', '{"accion":"precios"}'::jsonb)$$);
-- Descripciones de las publicaciones una vez al día (3:29 a. m. en CDMX).
select cron.unschedule('tienda-descripciones') where exists (select 1 from cron.job where jobname = 'tienda-descripciones');
select cron.schedule('tienda-descripciones', '29 9 * * *', $$select private.call_edge('tienda', '{"accion":"descripciones"}'::jsonb)$$);
