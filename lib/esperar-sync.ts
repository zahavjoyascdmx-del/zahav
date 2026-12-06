import type { SupabaseClient } from "@supabase/supabase-js";

export type ResultadoSync = "ok" | "partial" | "error" | "proceso";

/**
 * Espera a que termine la corrida de sincronización que se acaba de lanzar (sync_runs de ese tipo que empezó
 * después de `desde`). Si no termina en `maxMs`, regresa "proceso" para avisar que sigue corriendo.
 */
export async function esperarCorrida(supabase: SupabaseClient, kind: string, desde: Date, maxMs = 50_000): Promise<ResultadoSync> {
  const inicio = Date.now();
  const desdeIso = new Date(desde.getTime() - 10_000).toISOString();
  while (Date.now() - inicio < maxMs) {
    await new Promise((r) => setTimeout(r, 2_500));
    const { data } = await supabase.from("sync_runs").select("status").eq("kind", kind).gte("started_at", desdeIso)
      .order("id", { ascending: false }).limit(1).maybeSingle();
    if (data && data.status !== "running") {
      return data.status === "ok" ? "ok" : data.status === "partial" ? "partial" : "error";
    }
  }
  return "proceso";
}

export const MENSAJE_SYNC: Record<ResultadoSync, { texto: string; bien: boolean }> = {
  ok: { texto: "Listo: se actualizó con Mercado Libre.", bien: true },
  partial: { texto: "Se actualizó, pero Mercado Libre no respondió todo. Lo que faltó se reintenta solo en la siguiente corrida.", bien: false },
  error: { texto: "La actualización falló. Revisa el detalle en Sincronización.", bien: false },
  proceso: { texto: "La actualización sigue en proceso (Mercado Libre va lento). Recarga en un minuto para ver los datos nuevos.", bien: false },
};
