import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { urlRegreso, type EstadoMeli } from "@/lib/meli-conexion";

export const dynamic = "force-dynamic";

/**
 * Inicia la reconexión con Mercado Libre (OAuth). Solo la cuenta permitida (is_allowed) obtiene el app_id;
 * el secreto de la app nunca sale de la base. Se guarda un "state" en una cookie para validar el regreso.
 */
export async function GET() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("meli_conexion_estado");
  const estado = data as EstadoMeli | null;
  if (error || !estado?.app_id) return NextResponse.redirect(new URL("/config?meli=error#mercado-libre", await urlRegreso()));
  const state = crypto.randomUUID();
  const url = new URL("https://auth.mercadolibre.com.mx/authorization");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", estado.app_id);
  url.searchParams.set("redirect_uri", await urlRegreso());
  url.searchParams.set("state", state);
  const res = NextResponse.redirect(url);
  res.cookies.set("meli_oauth_state", state, { httpOnly: true, secure: true, sameSite: "lax", path: "/meli", maxAge: 600 });
  return res;
}
