import "server-only";
import { cache } from "react";
import { unstable_cache } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { autorizado, leer, TAG_DATOS, unaVezPorVentana } from "@/lib/cache";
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
 *
 * Abrir al instante: los 2 paneles se guardan con "stale-while-revalidate". Al abrir la app se muestra lo último
 * guardado sin esperar a la base; si tiene más de 5 minutos, Next lo vuelve a pedir en segundo plano y la página se
 * actualiza sola unos segundos después (<RefrescarSiViejo>). Por qué: después de un rato sin uso, cada conexión
 * nueva a la base chica tarda 2–4 s en "aprender" estas consultas (23-dic: 1.7 s y 3.9 s la primera vez, 0.2 s y
 * 1.1 s después), y eso era lo que hacía lenta la apertura. Guardar algo en el ERP borra lo guardado (TAG_DATOS),
 * así lo que tú cambias se ve de inmediato. Son solo 2 consultas, así que un refresco doble ocasional no satura la
 * base (el problema del 17-dic con ~40 consultas, ver lib/cache.ts).
 *
 * La llave de lo guardado NO lleva la fecha: si la llevara, la primera apertura de cada día no encontraría nada y
 * esperaría a la base en frío (23-dic: 7.6 s + 5.4 s). Con la llave fija se muestra lo último guardado (aunque sea
 * de ayer, con el aviso "Actualizando…") y el refresco en segundo plano ya pide con la fecha de hoy.
 */

type Respuesta = { data: unknown; error: unknown };
type Panel = { datos: Record<string, unknown> | null; error: unknown; generado: number };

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
  const directo = async () => {
    const { data, error } = await supabase.rpc(rpc, args);
    if (error || !data || typeof data !== "object") throw error ?? new Error("sin datos"); // un error no se guarda
    return { datos: data as Record<string, unknown>, generado: Date.now() };
  };
  try {
    // Sin usuario autorizado no se guarda nada: va directo con su sesión (la base igual lo rechaza).
    const r = (await autorizado())
      ? await unstable_cache(directo, ["erp-panel-v2", rpc], { revalidate: 300, tags: [TAG_DATOS] })()
      : await directo();
    return { ...r, error: null };
  } catch (error) {
    return { datos: null, error, generado: Date.now() };
  }
}

/** Segundos desde que se armó el panel del Resumen (0 si se acaba de pedir). */
export async function edadResumen(): Promise<number> {
  return Math.max(0, Math.round((Date.now() - (await panelResumen()).generado) / 1000));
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

