-- Compras a proveedor con datos completos y su llegada a bodega.
--   proveedor_movimientos (solo columnas nuevas, nullable; los movimientos viejos no se tocan):
--     gramos            gramos de oro de la compra (para sugerir el precio del oro del mes)
--     kilates           '10k', '14k' u otro texto; null = no es oro (bisutería, piedras, servicios)
--     forma_pago        'contado' (se pagó al comprar) o 'credito'
--     estado_recepcion  'pendiente' | 'parcial' | 'recibida' | 'no_aplica' (no lleva entrada a bodega)
--     compra_id         en un pago: la compra que liquida (el pago automático de una compra de contado)
--   Las piezas que llegan se registran con la misma lógica de bodega_entrada; cada movimiento de bodega
--   queda con ref = 'compra:<id>' para saber qué compra surtió.
--   Compras viejas (sin estado): las de noviembre 2026 en adelante se consideran pendientes de recibir
--   (fue cuando se detectó que no se registraba la entrada); las anteriores no se marcan.
begin;

alter table public.proveedor_movimientos add column if not exists gramos numeric check (gramos is null or gramos > 0);
alter table public.proveedor_movimientos add column if not exists kilates text;
alter table public.proveedor_movimientos add column if not exists forma_pago text check (forma_pago is null or forma_pago in ('contado', 'credito'));
alter table public.proveedor_movimientos add column if not exists estado_recepcion text
  check (estado_recepcion is null or estado_recepcion in ('pendiente', 'parcial', 'recibida', 'no_aplica'));
alter table public.proveedor_movimientos add column if not exists compra_id bigint references public.proveedor_movimientos(id) on delete cascade;
create index if not exists proveedor_movimientos_compra_idx on public.proveedor_movimientos (compra_id) where compra_id is not null;
create index if not exists stock_movements_ref_compra_idx on public.stock_movements (ref) where ref like 'compra:%';

-- Estado de recepción efectivo de una compra (incluye la regla para compras viejas sin estado).
create or replace function public.compra_estado_recepcion(m public.proveedor_movimientos)
returns text language sql stable set search_path = public as $$
  select case
    when m.tipo <> 'compra' then null
    when m.estado_recepcion is not null then m.estado_recepcion
    when m.fecha >= date '2026-11-01' then 'pendiente'
    else null
  end
$$;

-- Registra la llegada (total o parcial) de una compra: suma piezas a bodega y actualiza el estado.
-- p_items: [{variant_id, qty}] igual que bodega_entrada. p_completa = ya llegó todo lo de esta compra.
create or replace function public.compra_registrar_llegada(p_compra_id bigint, p_items jsonb, p_nota text default null, p_completa boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
declare c public.proveedor_movimientos; v_prov text; v_total int;
begin
  if not public.is_allowed() then raise exception 'No autorizado'; end if;
  select * into c from public.proveedor_movimientos where id = p_compra_id and tipo = 'compra' for update;
  if not found then raise exception 'La compra % no existe', p_compra_id; end if;
  select nombre into v_prov from public.proveedores where id = c.proveedor_id;
  perform set_config('app.mov_ref', 'compra:' || p_compra_id, true);
  v_total := public.bodega_entrada(
    coalesce(p_items, '[]'::jsonb),
    coalesce(nullif(trim(p_nota), ''), 'Llegada de compra #' || p_compra_id || ' · ' || coalesce(v_prov, '') || ' · ' || to_char(c.fecha, 'DD/MM/YYYY')));
  perform set_config('app.mov_ref', '', true);
  if v_total = 0 and not p_completa then raise exception 'Escribe cuántas piezas llegaron en cada talla'; end if;
  update public.proveedor_movimientos
     set estado_recepcion = case when p_completa then 'recibida' else 'parcial' end
   where id = p_compra_id;
  return v_total;
end $$;
revoke execute on function public.compra_registrar_llegada(bigint, jsonb, text, boolean) from public, anon;
grant execute on function public.compra_registrar_llegada(bigint, jsonb, text, boolean) to authenticated;

-- Compras que llevan más de p_dias sin ninguna entrada a bodega (para los avisos). Respeta RLS (security invoker).
create or replace function public.compras_sin_recibir(p_dias int default 2)
returns table (id bigint, proveedor_id bigint, proveedor text, fecha date, monto numeric, gramos numeric, kilates text,
               forma_pago text, estado text, dias int, concepto text)
language sql stable set search_path = public as $$
  select m.id, m.proveedor_id, p.nombre, m.fecha, m.monto, m.gramos, m.kilates, m.forma_pago,
         public.compra_estado_recepcion(m), ((now() at time zone 'America/Mexico_City')::date - m.fecha)::int, m.concepto
  from public.proveedor_movimientos m
  join public.proveedores p on p.id = m.proveedor_id
  where m.tipo = 'compra'
    and public.compra_estado_recepcion(m) = 'pendiente'
    and m.fecha <= (now() at time zone 'America/Mexico_City')::date - p_dias
  order by m.fecha, m.id
$$;
revoke execute on function public.compras_sin_recibir(int) from anon;
revoke execute on function public.compra_estado_recepcion(public.proveedor_movimientos) from anon;

commit;
