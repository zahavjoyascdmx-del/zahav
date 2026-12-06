import { createClient as createSb } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";

/** Tipo de dispositivo a partir del navegador (sin guardar el texto completo). */
async function dispositivo(): Promise<string> {
  try {
    const ua = (await headers()).get("user-agent") ?? "";
    if (/iPhone/i.test(ua)) return "iPhone";
    if (/iPad/i.test(ua)) return "iPad";
    if (/Android/i.test(ua)) return "Android";
    return ua ? "Computadora" : "";
  } catch {
    return "";
  }
}

/**
 * Guarda un error de la app (90 días) para saber qué vio la persona. Funciona aunque la sesión esté vencida
 * (usa la llave pública y una función con tope). Nunca hace fallar a quien lo llama.
 */
export async function registrarError(origen: "pantalla" | "accion" | "global", pagina: string, mensaje: string, digest?: string | null) {
  try {
    const sb = createSb(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    await sb.rpc("registrar_error", { p_origen: origen, p_pagina: pagina.slice(0, 200), p_mensaje: mensaje.slice(0, 300), p_digest: digest ?? null, p_dispositivo: await dispositivo() });
  } catch {
    // sin conexión o sin permiso: no importa, el aviso al usuario sigue saliendo
  }
}
