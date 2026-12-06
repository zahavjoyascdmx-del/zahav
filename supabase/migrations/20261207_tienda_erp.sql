-- Tienda en línea · ajustes para la pantalla "Tienda" del ERP.
--  1. El correo para avisos acepta varias direcciones separadas por coma (la Edge Function ya las reparte).
--  2. Se revisa el remitente ("Nombre <correo@dominio>") y los datos del paquete antes de guardarlos.
--  3. Lista de clientes con cuenta para el ERP (sin códigos ni sesiones).

-- ============================================================ 1-2. Guardar configuración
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
  -- Una o varias direcciones separadas por coma, punto y coma o espacio.
  if coalesce(v->>'correo_avisos', '') <> ''
     and v->>'correo_avisos' !~* '^\s*[^@\s,;]+@[^@\s,;]+\.[a-z]{2,}(\s*[,;\s]\s*[^@\s,;]+@[^@\s,;]+\.[a-z]{2,})*\s*$' then
    raise exception 'Revisa el correo para avisos';
  end if;
  if v ? 'remitente' and v->>'remitente' !~* '^([^<>@"]{1,60}<[^@\s<>]+@[a-z0-9.-]+\.[a-z]{2,}>|[^@\s<>]+@[a-z0-9.-]+\.[a-z]{2,})$' then
    raise exception 'El remitente debe verse así: ZAHAV Joyas <pedidos@tudominio.com>';
  end if;
  if v ? 'paquete' then
    foreach k in array array['largo', 'ancho', 'alto', 'peso'] loop
      if jsonb_typeof(v->'paquete'->k) is distinct from 'number' or (v->'paquete'->>k)::numeric <= 0 or (v->'paquete'->>k)::numeric > 200 then
        raise exception 'Revisa las medidas y el peso del paquete';
      end if;
    end loop;
  end if;
  if v ? 'url' then v := v || jsonb_build_object('url', rtrim(v->>'url', '/')); end if;
  insert into public.settings (key, value, updated_at)
  values ('tienda', v, now())
  on conflict (key) do update set value = coalesce(public.settings.value, '{}'::jsonb) || excluded.value, updated_at = now();
  return tienda.cfg() - 'negocio';
end $$;

-- ============================================================ 3. Clientes con cuenta
create or replace function public.tienda_admin_clientes() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_allowed() then raise exception 'No autorizado' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(x.j order by x.ultimo desc nulls last, x.creado desc) from (
      select c.created_at as creado,
             (select max(p.pagado_at) from tienda.pedidos p where p.cliente_id = c.id) as ultimo,
             jsonb_build_object(
               'email', c.email, 'nombre', c.nombre, 'telefono', c.telefono, 'promos', c.acepta_promos, 'creado', c.created_at,
               'compras', (select count(*) from tienda.pedidos p where p.cliente_id = c.id and p.pagado_at is not null and p.estado <> 'reembolsado'),
               'gastado', (select coalesce(sum(p.total), 0) from tienda.pedidos p where p.cliente_id = c.id and p.pagado_at is not null and p.estado <> 'reembolsado'),
               'ultima', (select max(p.pagado_at) from tienda.pedidos p where p.cliente_id = c.id)) as j
        from tienda.clientes c
       order by c.created_at desc
       limit 1000) x), '[]'::jsonb);
end $$;

revoke all on function public.tienda_admin_guardar_config(jsonb) from public, anon;
revoke all on function public.tienda_admin_clientes() from public, anon;
grant execute on function public.tienda_admin_guardar_config(jsonb) to authenticated;
grant execute on function public.tienda_admin_clientes() to authenticated;
