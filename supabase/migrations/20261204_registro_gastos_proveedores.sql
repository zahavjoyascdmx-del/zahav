-- Gastos y proveedores: registrar mejor (bloque aprobado por el dueño el 4-dic-2026). Una sola migración:
--  1) Compras: renglones de oro por kilataje (+ parte que no es oro), piezas, compra en dólares (USD × tipo de cambio).
--  2) Proveedores: plazo de crédito habitual (Dinasti 60 días).
--  3) Gastos recurrentes ("lo que pago cada mes") que se crean cada mes como gastos "por confirmar".
--  4) Intereses y contabilidad dejan de ser gastos fijos de Configuración: se guardan como gastos de cada mes
--     (desde sep-2025 hasta dic-2026, con los mismos montos), así cambiarlos ya no reescribe meses pasados.
--     La utilidad final de cada mes NO cambia (sep $209,147 · oct $193,471 · nov $225,790).
--  5) Retiros del dueño: tabla aparte; no son gasto ni bajan la utilidad. El cierre muestra utilidad − retiros.
--  6) Liga los pagos de contado viejos a su compra (#5→#4, #7→#6, #16→#15, #21→#20) y el anticipo #23→#22, sin cambiar montos.
begin;

-- 1) compras
alter table public.proveedor_movimientos add column if not exists renglones jsonb;
alter table public.proveedor_movimientos add column if not exists piezas int check (piezas is null or piezas > 0);
alter table public.proveedor_movimientos add column if not exists usd numeric check (usd is null or usd > 0);
alter table public.proveedor_movimientos add column if not exists tipo_cambio numeric check (tipo_cambio is null or tipo_cambio > 0);
comment on column public.proveedor_movimientos.renglones is '[{tipo: oro|otro, kilates, gramos, monto, descripcion}] de una compra';

-- 2) plazo de crédito del proveedor
alter table public.proveedores add column if not exists plazo_dias int check (plazo_dias is null or plazo_dias between 0 and 365);
update public.proveedores set plazo_dias = 60 where nombre = 'Dinasti' and plazo_dias is null;

-- 3) gastos recurrentes y gastos por confirmar
create table if not exists public.gastos_recurrentes (
  id bigint generated always as identity primary key,
  concepto text not null,
  categoria text not null default 'otro',
  monto numeric not null check (monto > 0),
  metodo text,
  desde date not null default date_trunc('month', (now() at time zone 'America/Mexico_City'))::date,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.gastos_recurrentes enable row level security;
drop policy if exists allowed_all on public.gastos_recurrentes;
create policy allowed_all on public.gastos_recurrentes for all to authenticated using ((select public.is_allowed())) with check ((select public.is_allowed()));

alter table public.gastos_mensuales add column if not exists por_confirmar boolean not null default false;
alter table public.gastos_mensuales add column if not exists recurrente_id bigint references public.gastos_recurrentes(id) on delete set null;
create unique index if not exists gastos_mensuales_recurrente_mes on public.gastos_mensuales (recurrente_id, mes) where recurrente_id is not null;

-- Crea (una sola vez por mes) los gastos recurrentes del mes como "por confirmar". Respeta RLS.
create or replace function public.generar_gastos_recurrentes(p_mes date)
returns int language sql volatile set search_path = public as $$
  with ins as (
    insert into public.gastos_mensuales (mes, fecha, categoria, concepto, monto, metodo, por_confirmar, recurrente_id, nota)
    select date_trunc('month', p_mes)::date, date_trunc('month', p_mes)::date, r.categoria, r.concepto, r.monto, r.metodo, true, r.id, 'Gasto de cada mes'
    from public.gastos_recurrentes r
    where r.activo and r.desde <= date_trunc('month', p_mes)::date
      and not exists (select 1 from public.gastos_mensuales g where g.recurrente_id = r.id and g.mes = date_trunc('month', p_mes)::date)
    on conflict do nothing
    returning 1
  )
  select count(*)::int from ins
$$;
revoke execute on function public.generar_gastos_recurrentes(date) from anon;

-- 4) intereses y contabilidad: de settings.gastos_fijos a gastos guardados mes por mes (mismos montos)
insert into public.gastos_mensuales (mes, fecha, categoria, concepto, monto, por_confirmar, nota)
select m::date, m::date, x.cat, x.concepto, x.monto, false, 'Antes era gasto fijo en Configuración'
from generate_series(date '2025-09-01', date '2026-12-01', interval '1 month') m,
     (select 'intereses' cat, 'Intereses del préstamo' concepto, coalesce((value->>'intereses')::numeric, 0) monto from public.settings where key = 'gastos_fijos'
      union all
      select 'contabilidad', 'Contabilidad', coalesce((value->>'contabilidad')::numeric, 0) from public.settings where key = 'gastos_fijos') x
where x.monto > 0
  and not exists (select 1 from public.gastos_mensuales g where g.mes = m::date and g.categoria = x.cat and g.nota = 'Antes era gasto fijo en Configuración');
insert into public.gastos_recurrentes (concepto, categoria, monto, desde)
select x.concepto, x.cat, x.monto, date '2027-01-01'
from (select 'intereses' cat, 'Intereses del préstamo' concepto, coalesce((value->>'intereses')::numeric, 0) monto from public.settings where key = 'gastos_fijos'
      union all
      select 'contabilidad', 'Contabilidad', coalesce((value->>'contabilidad')::numeric, 0) from public.settings where key = 'gastos_fijos') x
where x.monto > 0 and not exists (select 1 from public.gastos_recurrentes r where r.categoria = x.cat);
update public.settings set value = value || '{"intereses": 0, "contabilidad": 0}'::jsonb, updated_at = now() where key = 'gastos_fijos';

-- 5) retiros del dueño (no son gasto)
create table if not exists public.retiros_dueno (
  id bigint generated always as identity primary key,
  fecha date not null default (now() at time zone 'America/Mexico_City')::date,
  monto numeric not null check (monto > 0),
  metodo text,
  nota text,
  created_at timestamptz not null default now()
);
alter table public.retiros_dueno enable row level security;
drop policy if exists allowed_all on public.retiros_dueno;
create policy allowed_all on public.retiros_dueno for all to authenticated using ((select public.is_allowed())) with check ((select public.is_allowed()));

-- 6) ligar pagos de contado y el anticipo a su compra (solo si coinciden proveedor y fecha; no cambia montos)
update public.proveedor_movimientos p set compra_id = c.id
from public.proveedor_movimientos c
where (p.id, c.id) in ((5, 4), (7, 6), (16, 15), (21, 20), (23, 22))
  and p.tipo = 'pago' and c.tipo = 'compra' and p.proveedor_id = c.proveedor_id and p.fecha = c.fecha and p.compra_id is null;
update public.proveedor_movimientos set forma_pago = 'contado' where id in (4, 6, 15, 20) and tipo = 'compra' and forma_pago is null;
update public.proveedor_movimientos set forma_pago = 'credito' where id = 22 and tipo = 'compra' and forma_pago is null;

-- La utilidad ahora dice cuánto de los gastos está por confirmar y cuánto retiró el dueño.
create or replace function public.cierre_utilidad(p_mes date)
 returns jsonb language sql stable set search_path to 'public'
as $function$
  with m as (select date_trunc('month', p_mes)::date d1, (date_trunc('month', p_mes) + interval '1 month - 1 day')::date d2),
  r as (select * from public.reporte_mensual((select d1 from m))),
  ads as (select coalesce(sum(cost), 0) total, coalesce(sum(cost) filter (where product_id is null), 0) sin_producto from public.publicidad_mes((select d1 from m))),
  bon as (select public.publicidad_bonificacion_mes((select d1 from m)) total),
  pub as (select (select total from ads) - (select total from bon) total),
  carg as (select coalesce(sum(amount), 0) total from public.cargos_ml_mes((select d1 from m))),
  fij as (select coalesce((select value from public.settings where key = 'gastos_fijos'), '{}'::jsonb) value),
  fij_tot as (select coalesce(sum(v::numeric), 0) total from fij, jsonb_each_text(fij.value) e(k, v) where k <> 'publicidad' or (select total from ads) = 0),
  gm as (select coalesce(sum(monto), 0) total, coalesce(sum(monto) filter (where por_confirmar), 0) por_confirmar from public.gastos_mensuales where mes = (select d1 from m)),
  ret as (select coalesce(sum(monto), 0) total from public.retiros_dueno, m where fecha between m.d1 and m.d2),
  dir as (
    select count(*) n, count(*) filter (where costo is not null) con_costo,
      coalesce(sum(precio_total) filter (where costo is not null), 0) - coalesce(sum(costo) filter (where costo is not null), 0) utilidad,
      coalesce(sum(precio_total), 0) venta
    from public.direct_sales, m where estado <> 'cancelada' and fecha between m.d1 and m.d2
  ),
  tot as (
    select coalesce(sum(recibido), 0) recibido, coalesce(sum(piezas), 0) piezas,
      coalesce(sum(piezas * (coalesce(grams, 0) * coalesce(precio_oro, 0) + coalesce(cost_fixed, 0))), 0) material,
      coalesce(sum(piezas * coalesce(insumo_pieza, 0)), 0) insumos
    from r
  ),
  vr as (select coalesce(neto_recibido, 0) neto from public.ventas_resumen((select d1 from m), (select d2 from m))),
  sincosto as (select coalesce(jsonb_agg(jsonb_build_object('producto', producto, 'piezas', piezas, 'recibido', round(recibido))), '[]'::jsonb) lista from r where piezas > 0 and grams is null and coalesce(cost_fixed, 0) = 0),
  oro as (
    select coalesce(jsonb_agg(jsonb_build_object('proveedor', proveedor, 'kilates', kilates, 'precio', precio, 'mes_precio', mes_precio, 'capturado_este_mes', mes_precio = (select d1 from m))), '[]'::jsonb) lista
    from (select distinct proveedor, kilates, precio_oro precio, precio_oro_mes mes_precio from r where piezas > 0 and kilates is not null and grams is not null) x
  )
  select jsonb_build_object(
    'mes', (select d1 from m),
    'recibido', round((select recibido from tot)), 'piezas', (select piezas from tot),
    'recibido_total', round(coalesce((select neto from vr), 0)),
    'recibido_sin_producto', round(greatest(coalesce((select neto from vr), 0) - (select recibido from tot), 0)),
    'material', round((select material from tot)), 'insumos', round((select insumos from tot)),
    'publicidad', round((select total from pub)), 'publicidad_sin_producto', round((select sin_producto from ads)),
    'publicidad_bruta', round((select total from ads)), 'publicidad_bonificacion', round((select total from bon)),
    'otros_cargos', round((select total from carg)),
    'gastos_fijos', (select value from fij), 'gastos_fijos_total', round((select total from fij_tot)),
    'gastos_mes', round((select total from gm)),
    'gastos_por_confirmar', round((select por_confirmar from gm)),
    'retiros', round((select total from ret)),
    'queda_en_negocio', round((select recibido - material - insumos from tot) - (select total from pub) - (select total from carg) - (select total from fij_tot) - (select total from gm) + (select utilidad from dir) - (select total from ret)),
    'directas', (select jsonb_build_object('n', n, 'con_costo', con_costo, 'sin_costo', n - con_costo, 'utilidad', round(utilidad), 'venta', round(venta)) from dir),
    'utilidad_bruta', round((select recibido - material - insumos from tot)),
    'utilidad_neta', round((select recibido - material - insumos from tot) - (select total from pub)),
    'utilidad_final', round((select recibido - material - insumos from tot) - (select total from pub) - (select total from carg) - (select total from fij_tot) - (select total from gm) + (select utilidad from dir)),
    'productos_sin_costo', (select lista from sincosto),
    'precios_oro', (select lista from oro)
  );
$function$;

commit;
