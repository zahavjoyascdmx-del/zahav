import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { urlRegreso } from "@/lib/meli-conexion";
import { esperarCorrida } from "@/lib/esperar-sync";
import { borrarCacheDatos } from "@/lib/cache";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Regreso de la autorización de ML: valida el state, canjea el code (meli-claims, kind "code") y espera el resultado. */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") ?? "";
  const state = req.nextUrl.searchParams.get("state") ?? "";
  const guardado = req.cookies.get("meli_oauth_state")?.value;
  const volver = (r: string) => {
    const res = NextResponse.redirect(new URL(`/config?meli=${r}#mercado-libre`, req.nextUrl.origin));
    res.cookies.delete({ name: "meli_oauth_state", path: "/meli" });
    return res;
  };
  if (!guardado || state !== guardado || !/^TG-[A-Za-z0-9-]+$/.test(code)) return volver("invalido");
  const supabase = await createClient();
  const desde = new Date();
  const { error } = await supabase.rpc("meli_reconectar", { p_code: code, p_redirect: await urlRegreso() });
  if (error) return volver("error");
  const r = await esperarCorrida(supabase, "claims_code", desde, 40_000);
  borrarCacheDatos(); // el aviso "Mercado Libre desconectado" del Resumen debe irse de inmediato
  return volver(r === "ok" ? "ok" : r === "proceso" ? "proceso" : "error");
}
