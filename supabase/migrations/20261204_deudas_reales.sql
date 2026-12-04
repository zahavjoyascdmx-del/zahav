-- Capital con deudas reales (antes el cierre restaba una deuda fija de $600,000).
--   prestamos / prestamo_movimientos: préstamos que se capturan en Configuración (lo que te prestaron y los abonos).
--   deuda_al(fecha): préstamos pendientes + saldo con proveedores (compras − pagos, solo lo que se debe) a esa fecha,
--     con desglose. cierre_inventario la usa para el capital y la devuelve en 'deuda_detalle'.
--   Se crea el préstamo familiar de $600,000 que estaba fijo en el cierre, para que el número no cambie hasta que
--   el dueño corrija su fecha o registre abonos.
begin;

create table if not exists public.prestamos (
  id bigint generated always as identity primary key,
  acreedor text not null,
  nota text,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.prestamo_movimientos (
  id bigint generated always as identity primary key,
  prestamo_id bigint not null references public.prestamos(id) on delete cascade,
  fecha date not null default (now() at time zone 'America/Mexico_City')::date,
  tipo text not null check (tipo in ('prestamo', 'abono')),
  monto numeric not null check (monto > 0),
  nota text,
  created_at timestamptz not null default now()
);
create index if not exists prestamo_movimientos_prestamo_idx on public.prestamo_movimientos (prestamo_id, fecha);
alter table public.prestamos enable row level security;
alter table public.prestamo_movimientos enable row level security;
drop policy if exists allowed_all on public.prestamos;
create policy allowed_all on public.prestamos for all to authenticated using ((select public.is_allowed())) with check ((select public.is_allowed()));
drop policy if exists allowed_all on public.prestamo_movimientos;
create policy allowed_all on public.prestamo_movimientos for all to authenticated using ((select public.is_allowed())) with check ((select public.is_allowed()));

-- Deuda a una fecha: préstamos (lo prestado − abonos) + proveedores con saldo a cargo (compras − pagos > 0).
create or replace function public.deuda_al(p_fecha date)
returns jsonb language sql stable set search_path = public as $$
  with pr as (
    select p.id, p.acreedor nombre,
      coalesce(sum(case when m.tipo = 'prestamo' then m.monto else -m.monto end) filter (where m.fecha <= p_fecha), 0) saldo
    from public.prestamos p left join public.prestamo_movimientos m on m.prestamo_id = p.id
    group by p.id, p.acreedor
  ),
  pv as (
    select p.id, p.nombre,
      coalesce(sum(case when m.tipo = 'compra' then m.monto else -m.monto end) filter (where m.fecha <= p_fecha), 0) saldo
    from public.proveedores p left join public.proveedor_movimientos m on m.proveedor_id = p.id
    group by p.id, p.nombre
  ),
  det as (
    select 'prestamo' tipo, id, nombre, round(saldo, 2) saldo from pr where saldo > 0.005
    union all
    select 'proveedor', id, nombre, round(saldo, 2) from pv where saldo > 0.005
  )
  select jsonb_build_object(
    'fecha', p_fecha,
    'prestamos', coalesce((select sum(saldo) from det where tipo = 'prestamo'), 0),
    'proveedores', coalesce((select sum(saldo) from det where tipo = 'proveedor'), 0),
    'total', coalesce((select sum(saldo) from det), 0),
    'detalle', coalesce((select jsonb_agg(jsonb_build_object('tipo', tipo, 'id', id, 'nombre', nombre, 'saldo', saldo) order by tipo, saldo desc) from det), '[]'::jsonb)
  )
$$;
revoke execute on function public.deuda_al(date) from anon;

insert into public.prestamos (acreedor, nota)
select 'Préstamo familiar', 'Era la deuda fija de $600,000 del cierre de mes. Corrige la fecha y registra los abonos aquí.'
where not exists (select 1 from public.prestamos);
insert into public.prestamo_movimientos (prestamo_id, fecha, tipo, monto, nota)
select p.id, date '2025-01-01', 'prestamo', 600000, 'Saldo que estaba fijo en el cierre (fecha aproximada)'
from public.prestamos p
where p.acreedor = 'Préstamo familiar' and not exists (select 1 from public.prestamo_movimientos);

create or replace function public.cierre_inventario(p_mes date)
returns jsonb
language sql stable set search_path to 'public' as $$
  with m as (select date_trunc('month', p_mes)::date d1, (date_trunc('month', p_mes) + interval '1 month - 1 day')::date d2, (date_trunc('month', p_mes) - interval '1 day')::date d0),
  costo as (
    select p.id product_id, coalesce(p.grams, 0) * coalesce(gp.precio, 0) + coalesce(p.cost_fixed, 0) costo_u
    from public.products p left join lateral (select precio from public.gold_price_for((select d1 from m), p.proveedor, p.kilates) limit 1) gp on true
  ),
  snap as (
    select (select max(snapshot_date) from public.meli_stock_snapshots where snapshot_date <= (select d0 from m)) f0,
           (select max(snapshot_date) from public.meli_stock_snapshots where snapshot_date <= (select d2 from m)) f1
  ),
  full_f as (
    select s.snapshot_date,
      sum(s.available + coalesce(s.not_available, 0) + coalesce(s.reserved, 0)) piezas,
      round(sum((s.available + coalesce(s.not_available, 0) + coalesce(s.reserved, 0)) * coalesce(c.costo_u, 0))) valor,
      sum(s.in_transit) transito, round(sum(s.in_transit * coalesce(c.costo_u, 0))) valor_transito
    from public.meli_stock_snapshots s
    left join public.meli_items i on i.item_id = s.item_id
    left join costo c on c.product_id = i.product_id
    where s.snapshot_date in ((select f0 from snap), (select f1 from snap))
    group by 1
  ),
  bod as (
    select v.product_id,
      b.casa - coalesce((select sum(sm.qty) from public.stock_movements sm where sm.variant_id = b.variant_id and sm.fecha > (select d2 from m)), 0) casa_fin,
      b.casa - coalesce((select sum(sm.qty) from public.stock_movements sm where sm.variant_id = b.variant_id and sm.fecha > (select d0 from m)), 0) casa_ini
    from public.stock_bodega b join public.variants v on v.id = b.variant_id
  ),
  bod_t as (
    select sum(b.casa_fin) piezas_fin, round(sum(b.casa_fin * coalesce(c.costo_u, 0))) valor_fin,
           sum(b.casa_ini) piezas_ini, round(sum(b.casa_ini * coalesce(c.costo_u, 0))) valor_ini
    from bod b left join costo c on c.product_id = b.product_id
  ),
  ama as (select sum(p.stock_amazon) piezas, round(sum(p.stock_amazon * coalesce(c.costo_u, 0))) valor from public.products p left join costo c on c.product_id = p.id),
  vend as (
    select coalesce(sum(vv.quantity), 0) piezas, round(coalesce(sum(vv.quantity * coalesce(c.costo_u, 0)), 0)) material
    from public.v_ventas vv left join costo c on c.product_id = vv.product_id, m
    where vv.status = 'paid' and vv.fecha between m.d1 and m.d2
  ),
  col as (
    select coalesce(sum(enviado), 0) piezas, coalesce(sum(enviado) filter (where coalesce(descontado, 0) = 0), 0) no_descontadas, count(distinct fecha) dias
    from public.bodega_envios_full, m where fecha between m.d1 and m.d2
  ),
  inb as (
    select count(*) n, coalesce(sum(piezas_declaradas), 0) declaradas, coalesce(sum(piezas_descontadas), 0) descontadas
    from public.bodega_inbounds, m where fecha_recepcion::date between m.d1 and m.d2
  ),
  lib as (
    select coalesce(sum(p.net_received_amount), 0) por_liberar, count(*) pagos
    from public.meli_payments p join public.v_ordenes v on v.order_id = p.order_id
    where v.status = 'paid' and p.status = 'approved' and p.raw->>'money_release_status' = 'pending'
  ),
  deuda as (select (x->>'total')::numeric monto, x j from (select public.deuda_al((select d2 from m)) x) s),
  ini as (select jsonb_build_object(
      'fecha', (select f0 from snap),
      'full_piezas', f.piezas, 'full_valor', f.valor, 'transito_piezas', f.transito, 'transito_valor', f.valor_transito,
      'bodega_piezas', b.piezas_ini, 'bodega_valor', b.valor_ini,
      'amazon_piezas', a.piezas, 'amazon_valor', a.valor,
      'total', coalesce(f.valor, 0) + coalesce(f.valor_transito, 0) + coalesce(b.valor_ini, 0) + coalesce(a.valor, 0)) j
    from bod_t b, ama a left join full_f f on f.snapshot_date = (select f0 from snap)),
  fin as (select jsonb_build_object(
      'fecha', (select f1 from snap),
      'full_piezas', f.piezas, 'full_valor', f.valor, 'transito_piezas', f.transito, 'transito_valor', f.valor_transito,
      'bodega_piezas', b.piezas_fin, 'bodega_valor', b.valor_fin,
      'amazon_piezas', a.piezas, 'amazon_valor', a.valor,
      'total', coalesce(f.valor, 0) + coalesce(f.valor_transito, 0) + coalesce(b.valor_fin, 0) + coalesce(a.valor, 0)) j
    from bod_t b, ama a left join full_f f on f.snapshot_date = (select f1 from snap))
  select jsonb_build_object(
    'inicio', (select j from ini),
    'fin', (select j from fin),
    'vendidas_piezas', (select piezas from vend),
    'material_vendido', (select material from vend),
    'entradas_full_piezas', case when (select f0 from snap) is null then null else ((select j from fin)->>'full_piezas')::numeric - ((select j from ini)->>'full_piezas')::numeric + (select piezas from vend) end,
    'colectas', (select jsonb_build_object('piezas_detectadas', piezas, 'no_descontadas', no_descontadas, 'dias', dias) from col),
    'inbounds', (select jsonb_build_object('n', n, 'declaradas', declaradas, 'descontadas', descontadas) from inb),
    'mercancia_entrada_costo', case when (select f0 from snap) is null then null else (select material from vend) + (((select j from fin)->>'total')::numeric - ((select j from ini)->>'total')::numeric) end,
    'por_liberar', round((select por_liberar from lib)), 'pagos_por_liberar', (select pagos from lib),
    'deuda', (select monto from deuda),
    'deuda_detalle', (select j from deuda),
    'capital', round(((select j from fin)->>'total')::numeric + (select por_liberar from lib) - (select monto from deuda))
  );
$$;

commit;
