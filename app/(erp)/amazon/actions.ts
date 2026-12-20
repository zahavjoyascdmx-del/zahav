"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { volverConError } from "@/lib/errores";

const RUTA = "/amazon";
const ACCIONES = ["probar", "traer", "esquemas", "validar", "publicar"] as const;

/** Guarda las llaves de Amazon (van directo a la base privada; nunca se vuelven a mostrar). */
export async function guardarLlaves(fd: FormData) {
  const v = (k: string) => String(fd.get(k) ?? "").trim();
  const supabase = await createClient();
  const { error } = await supabase.rpc("amazon_guardar_credenciales", {
    p_seller_id: v("seller_id"), p_client_id: v("client_id"), p_client_secret: v("client_secret"), p_refresh_token: v("refresh_token"),
  });
  if (error) volverConError(`${RUTA}#conexion`, error);
  revalidatePath(RUTA);
  redirect(`${RUTA}?ok=llaves#conexion`);
}

/** Precio base, % de aumento y canal; después rearma el catálogo con esos precios. */
export async function guardarAjustes(fd: FormData) {
  const base = String(fd.get("precio_base") ?? "");
  const pct = Number(String(fd.get("aumento_pct") ?? "10").replace(",", "."));
  const canal = fd.get("canal") === "AMAZON_NA" ? "AMAZON_NA" : "DEFAULT";
  const supabase = await createClient();
  const { data: actual } = await supabase.from("settings").select("value").eq("key", "amazon").maybeSingle();
  const value = {
    ...((actual?.value ?? {}) as Record<string, unknown>),
    precio_base: base === "lista" || base === "promo" ? base : null,
    aumento_pct: Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct : 10,
    canal,
    igualar: fd.get("igualar") === "bajo" ? "bajo" : fd.get("igualar") === "no" ? null : "alto",
  };
  const { error } = await supabase.from("settings").upsert({ key: "amazon", value, updated_at: new Date().toISOString() });
  if (error) volverConError(`${RUTA}#ajustes`, error);
  const armado = await supabase.rpc("amazon_armar_catalogo");
  if (armado.error) volverConError(`${RUTA}#ajustes`, armado.error);
  revalidatePath(RUTA);
  redirect(`${RUTA}?ok=ajustes#ajustes`);
}

export async function rearmar() {
  const supabase = await createClient();
  const { error } = await supabase.rpc("amazon_armar_catalogo");
  if (error) volverConError(RUTA, error);
  revalidatePath(RUTA);
  redirect(`${RUTA}?ok=armado#catalogo`);
}

/** Lanza una acción en Amazon y espera (hasta ~50 s) a que termine. */
export async function correr(fd: FormData) {
  const accion = String(fd.get("accion") ?? "");
  if (!(ACCIONES as readonly string[]).includes(accion)) redirect(RUTA);
  const supabase = await createClient();
  const desde = new Date(Date.now() - 10_000).toISOString();
  const { error } = await supabase.rpc("amazon_correr", { p_accion: accion, p_payload: {} });
  if (error) volverConError(`${RUTA}#pasos`, error);
  let r = "proceso";
  const inicio = Date.now();
  while (Date.now() - inicio < 50_000) {
    await new Promise((res) => setTimeout(res, 2_500));
    const { data } = await supabase.from("amazon_corridas").select("status").eq("accion", accion).gte("started_at", desde)
      .order("id", { ascending: false }).limit(1).maybeSingle();
    if (data && data.status !== "running") { r = data.status; break; }
  }
  revalidatePath(RUTA);
  redirect(`${RUTA}?corrida=${r}&accion=${accion}#pasos`);
}

/** Saca una pieza (o la regresa) de lo que se sube a Amazon. */
export async function omitir(fd: FormData) {
  const sku = String(fd.get("sku") ?? "").replace(/[^A-Za-z0-9._-]/g, "");
  const quitar = fd.get("quitar") === "1";
  const supabase = await createClient();
  const { error } = await supabase.from("amazon_catalogo").update({ estado: quitar ? "omitido" : "pendiente", problemas: null })
    .or(`sku.eq.${sku},parent_sku.eq.${sku}`) // en un padre, toda la familia
    .in("estado", quitar ? ["pendiente", "validado", "con_errores"] : ["omitido"]);
  if (error) volverConError(`${RUTA}#catalogo`, error);
  revalidatePath(RUTA);
  redirect(`${RUTA}#catalogo`);
}
