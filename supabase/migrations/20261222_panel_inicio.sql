-- Resumen (Inicio) en 2 consultas en lugar de ~40.
--
-- Por qué: al abrir la app, el Resumen lanzaba ~40 peticiones a la vez. Cada una sola tarda 0.01–0.2 s, pero juntas
-- abrían muchas conexiones nuevas en una base chica (Micro) y se atoraban: el 21-dic tardaron 3–9 s cada una y
-- cierre_utilidad y liquidacion_sugerida se cancelaron por tiempo (8 s). Seguidas, en una sola conexión, todo junto
-- tarda 0.6–1.5 s.
--
-- Cada parte devuelve EXACTAMENTE lo que devolvía su petición (mismas columnas, mismo orden), así la app solo cambia
-- de dónde lee. Si una parte falla, las demás siguen: la llave "<parte>_error" trae el mensaje y la app vuelve a pedir
-- solo esa parte como antes.
--
-- Seguridad: SECURITY INVOKER (corre con la sesión del usuario: aplican las mismas reglas RLS de siempre), exige
-- is_allowed() y solo tiene consultas fijas (nada de SQL armado con texto). Solo LECTURAS.

create or replace function public.panel_inicio_resumen(p_hoy date, p_mes_anterior date)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  r jsonb := '{}'::jsonb;
  v_mes date := date_trunc('month', p_hoy)::date;
begin
  if not coalesce(is_allowed(), false) then raise exception 'No autorizado'; end if;

  begin r := r || jsonb_build_object('resumen_hoy', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from ventas_resumen(p_hoy, p_hoy) with ordinality t));
  exception when others then r := r || jsonb_build_object('resumen_hoy_error', sqlerrm); end;
  begin r := r || jsonb_build_object('resumen_7', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from ventas_resumen(p_hoy - 6, p_hoy) with ordinality t));
  exception when others then r := r || jsonb_build_object('resumen_7_error', sqlerrm); end;
  begin r := r || jsonb_build_object('resumen_30', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from ventas_resumen(p_hoy - 29, p_hoy) with ordinality t));
  exception when others then r := r || jsonb_build_object('resumen_30_error', sqlerrm); end;
  begin r := r || jsonb_build_object('resumen_mes', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from ventas_resumen(v_mes, p_hoy) with ordinality t));
  exception when others then r := r || jsonb_build_object('resumen_mes_error', sqlerrm); end;
  begin r := r || jsonb_build_object('dias', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from ventas_por_dia(p_hoy - 13, p_hoy) with ordinality t));
  exception when others then r := r || jsonb_build_object('dias_error', sqlerrm); end;
  begin r := r || jsonb_build_object('prods', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from ventas_por_producto(p_hoy - 29, p_hoy) with ordinality t));
  exception when others then r := r || jsonb_build_object('prods_error', sqlerrm); end;
  begin r := r || jsonb_build_object('stock', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from stock_full_actual() with ordinality t));
  exception when others then r := r || jsonb_build_object('stock_error', sqlerrm); end;
  begin r := r || jsonb_build_object('insumos', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from insumos_resumen_v2() with ordinality t));
  exception when others then r := r || jsonb_build_object('insumos_error', sqlerrm); end;
  begin r := r || jsonb_build_object('deuda', deuda_al(p_hoy));
  exception when others then r := r || jsonb_build_object('deuda_error', sqlerrm); end;
  begin r := r || jsonb_build_object('conexion', meli_conexion_estado());
  exception when others then r := r || jsonb_build_object('conexion_error', sqlerrm); end;
  -- Lo que Mercado Pago todavía no libera (misma condición que antes; solo se necesita la suma).
  begin r := r || jsonb_build_object('por_liberar', (select coalesce(sum(net_received_amount), 0) from (
      select net_received_amount from meli_payments
      where status = 'approved' and raw->>'money_release_status' = 'pending' limit 5000) x));
  exception when others then r := r || jsonb_build_object('por_liberar_error', sqlerrm); end;
  -- "Datos al día": la última vez que llegó cada tipo de dato.
  begin r := r || jsonb_build_object('ult_ordenes', (select to_jsonb(x) from (select synced_at from meli_orders order by synced_at desc nulls last limit 1) x));
  exception when others then r := r || jsonb_build_object('ult_ordenes_error', sqlerrm); end;
  begin r := r || jsonb_build_object('ult_stock', (select to_jsonb(x) from (select finished_at from sync_runs where stats->'stock' is not null and stats->>'stock' <> '0' order by id desc limit 1) x));
  exception when others then r := r || jsonb_build_object('ult_stock_error', sqlerrm); end;
  begin r := r || jsonb_build_object('ult_ops_ok', (select to_jsonb(x) from (select finished_at from sync_runs where stats->>'operations_pendientes' = '0' order by id desc limit 1) x));
  exception when others then r := r || jsonb_build_object('ult_ops_ok_error', sqlerrm); end;
  begin r := r || jsonb_build_object('ult_ops', (select to_jsonb(x) from (select synced_at from meli_stock_operations order by synced_at desc nulls last limit 1) x));
  exception when others then r := r || jsonb_build_object('ult_ops_error', sqlerrm); end;
  begin r := r || jsonb_build_object('ops_pend', (select to_jsonb(x) from (select value from settings where key = 'full_ops_pendientes') x));
  exception when others then r := r || jsonb_build_object('ops_pend_error', sqlerrm); end;
  begin r := r || jsonb_build_object('ult_reclamos', (select to_jsonb(x) from (select finished_at from sync_runs where kind like 'claims_%' and stats->'reclamos_sincronizados' is not null order by id desc limit 1) x));
  exception when others then r := r || jsonb_build_object('ult_reclamos_error', sqlerrm); end;
  begin r := r || jsonb_build_object('ult_ads', (select to_jsonb(x) from (select synced_at from meli_ads_daily order by synced_at desc nulls last limit 1) x));
  exception when others then r := r || jsonb_build_object('ult_ads_error', sqlerrm); end;
  begin r := r || jsonb_build_object('ult_fact', (select to_jsonb(x) from (select synced_at from meli_billing_periods order by synced_at desc nulls last limit 1) x));
  exception when others then r := r || jsonb_build_object('ult_fact_error', sqlerrm); end;
  begin r := r || jsonb_build_object('fact_anterior', (select to_jsonb(x) from (select synced_at, unpaid_amount from meli_billing_periods where period_key = p_mes_anterior) x));
  exception when others then r := r || jsonb_build_object('fact_anterior_error', sqlerrm); end;
  begin r := r || jsonb_build_object('ops_excluidos', (select to_jsonb(x) from (select value from settings where key = 'full_ops_excluidos') x));
  exception when others then r := r || jsonb_build_object('ops_excluidos_error', sqlerrm); end;

  return r;
end $$;

create or replace function public.panel_inicio_pendientes(p_hoy date, p_mes_oro date, p_mes_gastos date)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare
  r jsonb := '{}'::jsonb;
  v_mes date := date_trunc('month', p_hoy)::date;
begin
  if not coalesce(is_allowed(), false) then raise exception 'No autorizado'; end if;

  -- Preguntas del día
  begin r := r || jsonb_build_object('ventas_ayer', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from ventas_resumen(p_hoy - 1, p_hoy - 1) with ordinality t));
  exception when others then r := r || jsonb_build_object('ventas_ayer_error', sqlerrm); end;
  begin r := r || jsonb_build_object('cierre_mes', cierre_utilidad(v_mes));
  exception when others then r := r || jsonb_build_object('cierre_mes_error', sqlerrm); end;
  begin r := r || jsonb_build_object('reputacion', (select to_jsonb(x) from (select fecha, level_id, real_level, protection_end_date, reclamos_real_rate, demoras_real_rate, canceladas_real_rate, ventas_60 from meli_reputation order by fecha desc limit 1) x));
  exception when others then r := r || jsonb_build_object('reputacion_error', sqlerrm); end;
  begin r := r || jsonb_build_object('variantes', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from ventas_variantes_todas(p_hoy - 59, p_hoy) with ordinality t));
  exception when others then r := r || jsonb_build_object('variantes_error', sqlerrm); end;
  begin r := r || jsonb_build_object('productos', (select coalesce(jsonb_agg(to_jsonb(t) - '_n_' order by t._n_), '[]'::jsonb) from (select q.*, row_number() over () as _n_ from (select id, name from products where active = true) q) t));
  exception when others then r := r || jsonb_build_object('productos_error', sqlerrm); end;

  -- Pendientes de hoy
  begin r := r || jsonb_build_object('por_confirmar', (select coalesce(jsonb_agg(to_jsonb(t) - '_n_' order by t._n_), '[]'::jsonb) from (select q.*, row_number() over () as _n_ from (select monto from gastos_mensuales where por_confirmar = true and mes <= v_mes) q) t));
  exception when others then r := r || jsonb_build_object('por_confirmar_error', sqlerrm); end;
  begin r := r || jsonb_build_object('sin_recibir', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from compras_sin_recibir(2) with ordinality t));
  exception when others then r := r || jsonb_build_object('sin_recibir_error', sqlerrm); end;
  begin r := r || jsonb_build_object('movimientos', (select coalesce(jsonb_agg(to_jsonb(m) || jsonb_build_object('proveedores',
      case when p.id is null then null else jsonb_build_object('nombre', p.nombre) end) order by m.fecha, m.id), '[]'::jsonb)
    from (select * from proveedor_movimientos order by fecha, id limit 5000) m left join proveedores p on p.id = m.proveedor_id));
  exception when others then r := r || jsonb_build_object('movimientos_error', sqlerrm); end;
  begin r := r || jsonb_build_object('directas', (select coalesce(jsonb_agg(to_jsonb(t) - '_n_' order by t._n_), '[]'::jsonb) from (select q.*, row_number() over () as _n_ from (select id, cliente, precio_total, pagado, estado, entrega_estimada from direct_sales where estado not in ('cancelada', 'cotizacion')) q) t));
  exception when others then r := r || jsonb_build_object('directas_error', sqlerrm); end;
  begin r := r || jsonb_build_object('disputas', (select coalesce(jsonb_agg(to_jsonb(t) - '_n_' order by t._n_), '[]'::jsonb) from (select q.*, row_number() over () as _n_ from (select order_id, neto_efectivo from v_pagos where en_disputa = true and status = 'in_mediation') q) t));
  exception when others then r := r || jsonb_build_object('disputas_error', sqlerrm); end;
  begin r := r || jsonb_build_object('margenes', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from margenes_productos(60) with ordinality t));
  exception when others then r := r || jsonb_build_object('margenes_error', sqlerrm); end;
  begin r := r || jsonb_build_object('gastos_mes', (select coalesce(jsonb_agg(to_jsonb(t) - '_n_' order by t._n_), '[]'::jsonb) from (select q.*, row_number() over () as _n_ from (select monto from gastos_mensuales where mes = p_mes_gastos) q) t));
  exception when others then r := r || jsonb_build_object('gastos_mes_error', sqlerrm); end;
  begin r := r || jsonb_build_object('full', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from full_alertas(p_hoy - 60, p_hoy) with ordinality t));
  exception when others then r := r || jsonb_build_object('full_error', sqlerrm); end;
  begin r := r || jsonb_build_object('publicidad', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from publicidad_sin_stock() with ordinality t));
  exception when others then r := r || jsonb_build_object('publicidad_error', sqlerrm); end;
  begin r := r || jsonb_build_object('tallas', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from publicidad_tallas_agotadas() with ordinality t));
  exception when others then r := r || jsonb_build_object('tallas_error', sqlerrm); end;
  begin r := r || jsonb_build_object('liquidacion', (select coalesce(jsonb_agg(to_jsonb(t) - 'ordinality' order by t.ordinality), '[]'::jsonb) from liquidacion_sugerida() with ordinality t));
  exception when others then r := r || jsonb_build_object('liquidacion_error', sqlerrm); end;
  -- Precio del oro (solo al cierre de mes): si es el mes actual, ya está calculado arriba.
  if p_mes_oro is not null then
    if p_mes_oro = v_mes and r ? 'cierre_mes' then
      r := r || jsonb_build_object('cierre_oro', r->'cierre_mes');
    else
    begin r := r || jsonb_build_object('cierre_oro', cierre_utilidad(p_mes_oro));
    exception when others then r := r || jsonb_build_object('cierre_oro_error', sqlerrm); end;
    end if;
  end if;

  return r;
end $$;

revoke all on function public.panel_inicio_resumen(date, date) from public, anon;
revoke all on function public.panel_inicio_pendientes(date, date, date) from public, anon;
grant execute on function public.panel_inicio_resumen(date, date) to authenticated;
grant execute on function public.panel_inicio_pendientes(date, date, date) to authenticated;
