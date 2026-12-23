import "server-only";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { leer, unaVezPorVentana } from "@/lib/cache";
import { todayCdmx } from "@/lib/format";
import { mesAnterior } from "@/lib/reporte";

/**
 * El Resumen (Inicio) en 2 consultas en lugar de ~40.
 *
 * Por qué: al abrir la app, el Resumen lanzaba ~40 peticiones a la vez y en la base chica se atoraban (3–9 s cada
 * una, y algunas se cancelaban por tiempo). Ahora la base arma todo en 2 consultas (panel_inicio_resumen y
 * panel_inicio_pendientes, ver supabase/migrations/20261222_panel_inicio.sql) que corren en paralelo.
 *
 * Cada parte trae exactamente lo que traía su petición de antes. Si una parte falla (o la consulta entera), esa
 * parte se vuelve a pedir sola como antes (`respaldo`), así nada se queda en blanco por esto.
 */

type Respuesta = { data: unknown; error: unknown };
type Panel = { datos: Record<string, unknown> | null; error: unknown };

/** Fecha de hoy y meses que usa el Resumen (mismas reglas que tenían las tarjetas). */
export function fechasInicio() {
  const hoy = todayCdmx();
  const dia = Number(hoy.slice(8, 10));
  const mesActual = hoy.slice(0, 8) + "01";
  return {
    hoy,
    dia,
    mesActual,
    // Precio del oro: solo al cierre de mes. Del 28 en adelante el mes actual; del 1 al 7, el anterior.
    mesOro: dia >= 28 ? mesActual : dia <= 7 ? mesAnterior(mesActual) : null,
    // Gastos: en los primeros 5 días se revisa el mes anterior.
    mesGastos: dia <= 5 ? mesAnterior(mesActual) : mesActual,
    mesAnterior: mesAnterior(mesActual),
  };
}

async function pedir(rpc: string, args: Record<string, unknown>): Promise<Panel> {
  const supabase = await createClient();
  const { data, error } = await leer(supabase.rpc(rpc, args));
  if (error || !data || typeof data !== "object") return { datos: null, error: error ?? "sin datos" };
  return { datos: data as Record<string, unknown>, error: null };
}

/** Tarjetas de ventas, ventas por día y por producto, stock, deuda, por liberar, "datos al día" y avisos. */
export const panelResumen = cache(() => {
  const f = fechasInicio();
  return pedir("panel_inicio_resumen", { p_hoy: f.hoy, p_mes_anterior: f.mesAnterior });
});

/** Pendientes de hoy y Preguntas del día. */
export const panelPendientes = cache(async () => {
  const f = fechasInicio();
  // Antes de pedir los pendientes se crean los gastos fijos del mes si faltan (idempotente, a lo más una vez cada
  // 5 minutos), así "gastos por confirmar" ya los cuenta.
  const supabase = await createClient();
  await unaVezPorVentana(`gastos-recurrentes ${f.mesActual}`, () => supabase.rpc("generar_gastos_recurrentes", { p_mes: f.mesActual }));
  return pedir("panel_inicio_pendientes", { p_hoy: f.hoy, p_mes_oro: f.mesOro, p_mes_gastos: f.mesGastos });
});

/**
 * Una parte del panel, con la misma forma que la petición de antes ({ data, error }). Si esa parte no vino,
 * se pide sola con `respaldo` (la misma consulta de antes).
 */
export async function parte<T = unknown>(
  panel: Promise<Panel>,
  clave: string,
  respaldo: (sb: Awaited<ReturnType<typeof createClient>>) => PromiseLike<Respuesta>,
): Promise<{ data: T; error: unknown }> {
  const p = await panel;
  if (p.datos && clave in p.datos && !(`${clave}_error` in p.datos)) {
    return { data: p.datos[clave] as T, error: null };
  }
  const sb = await createClient();
  return (await leer(respaldo(sb))) as { data: T; error: unknown };
}

