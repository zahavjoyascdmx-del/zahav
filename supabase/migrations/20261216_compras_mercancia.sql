-- Compras de mercancía (16-dic-2026, pedido del dueño): ver cada compra con su número y cómo se registró
-- su llegada a bodega.
--
-- Cada pieza que llega de una compra queda en stock_movements con ref 'compra:N'. Quién la registró:
--   · entrada hecha en la página de la compra por el equipo ............................ "a mano"
--   · entrada hecha por el supervisor (created_by = 'supervisor'): piezas que se mandaron
--     directo a Full sin registrarse en bodega; entran y salen a Full en el acto ........ "por Full"
--   · conteo o ajuste de bodega que el supervisor ligó a la compra: piezas que salieron
--     de más en un conteo (ya estaban en el stock) ...................................... "por conteo"

-- 1) Lo que registró el supervisor el 16-dic quedó con el usuario de la app: se marca como supervisor
--    (entradas de las compras #20, #22 y #27 y sus salidas a Full, todas en la misma transacción).
update public.stock_movements
   set created_by = 'supervisor'
 where created_at = timestamptz '2026-12-16 18:35:08.030038+00'
   and created_by like '%@%';

-- 2) Lista de compras para la app, con las piezas registradas según cómo se registraron.
drop function if exists public.compras_mercancia();
create function public.compras_mercancia()
returns table(
  id bigint, fecha date, proveedor_id bigint, proveedor text, monto numeric, gramos numeric, kilates text,
  piezas numeric, concepto text, forma_pago text, estado text, dias int,
  pz_mano int, pz_full int, pz_conteo int, g_registrados numeric, ultima_llegada timestamptz, renglones jsonb, nota text)
language sql stable
set search_path to 'public'
as $function$
  with mov as (
    select substring(s.ref from 8)::bigint as compra_id,
           case when s.kind in ('conteo', 'ajuste') then 'conteo'
                when s.created_by = 'supervisor' then 'full'
                else 'mano' end as origen,
           s.qty, s.qty * coalesce(p.grams, 0) as g, s.created_at
    from public.stock_movements s
    left join public.products p on p.id = s.product_id
    where s.ref ~ '^compra:[0-9]+$' and s.qty > 0
  ),
  agg as (
    select compra_id,
           sum(qty) filter (where origen = 'mano') as pz_mano,
           sum(qty) filter (where origen = 'full') as pz_full,
           sum(qty) filter (where origen = 'conteo') as pz_conteo,
           sum(g) as g, max(created_at) as ultima
    from mov
    group by compra_id
  )
  select m.id, m.fecha, m.proveedor_id, pr.nombre, m.monto, m.gramos, m.kilates, m.piezas::numeric, m.concepto, m.forma_pago,
         public.compra_estado_recepcion(m), ((now() at time zone 'America/Mexico_City')::date - m.fecha)::int,
         coalesce(a.pz_mano, 0)::int, coalesce(a.pz_full, 0)::int, coalesce(a.pz_conteo, 0)::int,
         round(coalesce(a.g, 0), 1), a.ultima, m.renglones::jsonb, m.nota
  from public.proveedor_movimientos m
  join public.proveedores pr on pr.id = m.proveedor_id
  left join agg a on a.compra_id = m.id
  where m.tipo = 'compra'
  order by m.fecha desc, m.id desc
$function$;

comment on function public.compras_mercancia() is
  'Compras a proveedor con su estado de llegada y las piezas registradas a mano, por Full o por conteo (página Compras de mercancía).';
revoke all on function public.compras_mercancia() from public, anon;
grant execute on function public.compras_mercancia() to authenticated, service_role;

-- 3) Para el supervisor diario: registrar la llegada de una compra que se encontró por Full o por conteo,
--    sin mover el stock de bodega, y dejándola marcada como hecha por el supervisor.
--      p_items_full  = [{variant_id, qty}] de lo que se fue a Full sin pasar por bodega (faltante de los envíos)
--      p_conteo_ids  = movimientos de conteo o ajuste positivos que eran esta compra (ya están en bodega)
create or replace function public.supervisor_registrar_llegada(
  p_compra_id bigint,
  p_items_full jsonb default '[]'::jsonb,
  p_conteo_ids bigint[] default '{}'::bigint[],
  p_completa boolean default false,
  p_nota_compra text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_email text; v_sub uuid; v_antes bigint; v_despues bigint; v_pz int := 0; v_ligados int := 0;
  v_hoy text := to_char((now() at time zone 'America/Mexico_City')::date, 'DD/MM/YYYY');
  v_items jsonb := coalesce(p_items_full, '[]'::jsonb);
begin
  if not exists (select 1 from public.proveedor_movimientos where id = p_compra_id and tipo = 'compra') then
    raise exception 'La compra % no existe', p_compra_id;
  end if;
  select coalesce(sum(casa), 0) into v_antes from public.stock_bodega;

  -- a) Lo que salió de más en un conteo: ya está en bodega, solo se liga a la compra.
  if coalesce(array_length(p_conteo_ids, 1), 0) > 0 then
    update public.stock_movements
       set ref = 'compra:' || p_compra_id,
           note = coalesce(note, '') || ' · era la llegada de la compra #' || p_compra_id || ' (supervisor, ' || v_hoy || ')'
     where id = any(p_conteo_ids) and location = 'bodega' and kind in ('conteo', 'ajuste') and qty > 0
       and coalesce(ref, '') not like 'compra:%';
    get diagnostics v_ligados = row_count;
    if v_ligados <> array_length(p_conteo_ids, 1) then
      raise exception 'Solo % de % movimientos se pueden ligar (deben ser conteos o ajustes positivos sin compra)',
        v_ligados, array_length(p_conteo_ids, 1);
    end if;
  end if;

  -- b) Lo que se fue a Full sin pasar por bodega: entra y sale a Full en el acto (compra_registrar_llegada).
  if jsonb_array_length(v_items) > 0 then
    select email into v_email from public.allowed_users order by email limit 1;
    select u.id into v_sub from auth.users u where u.email = v_email;
    perform set_config('request.jwt.claims',
      json_build_object('email', v_email, 'role', 'authenticated', 'sub', v_sub)::text, true);
    v_pz := public.compra_registrar_llegada(p_compra_id, v_items,
      'Llegada de compra #' || p_compra_id || ': ya estaba en Full sin haber pasado por bodega (supervisor, ' || v_hoy || ')',
      p_completa);
    perform set_config('request.jwt.claims', '', true);
    update public.stock_movements set created_by = 'supervisor'
     where created_at = now() and created_by = lower(v_email);
  else
    update public.proveedor_movimientos
       set estado_recepcion = case when p_completa then 'recibida' else 'parcial' end
     where id = p_compra_id;
  end if;

  if nullif(trim(p_nota_compra), '') is not null then
    update public.proveedor_movimientos
       set nota = concat_ws(' | ', nullif(nota, ''), trim(p_nota_compra))
     where id = p_compra_id;
  end if;

  select coalesce(sum(casa), 0) into v_despues from public.stock_bodega;
  if v_despues <> v_antes then
    raise exception 'El stock de bodega cambiaría (% → %); no se registró nada: en p_items_full solo va lo que ya se fue a Full',
      v_antes, v_despues;
  end if;

  return jsonb_build_object('compra', p_compra_id, 'piezas_por_full', v_pz, 'conteos_ligados', v_ligados,
    'estado', (select estado_recepcion from public.proveedor_movimientos where id = p_compra_id));
end
$function$;

comment on function public.supervisor_registrar_llegada(bigint, jsonb, bigint[], boolean, text) is
  'Supervisor diario: registra la llegada de una compra encontrada por Full o por conteo sin mover el stock de bodega.';
revoke all on function public.supervisor_registrar_llegada(bigint, jsonb, bigint[], boolean, text) from public, anon, authenticated;
grant execute on function public.supervisor_registrar_llegada(bigint, jsonb, bigint[], boolean, text) to service_role;
