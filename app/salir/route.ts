import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/** Cierra sesión con un enlace normal (desde avisos de "sesión vencida" y la pantalla de error) y manda al login. */
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient();
    await supabase.auth.signOut();
  } catch {
    // Si la sesión ya no servía, igual borramos las cookies abajo.
  }
  const res = NextResponse.redirect(new URL("/login", request.url));
  for (const c of request.cookies.getAll()) if (c.name.startsWith("sb-")) res.cookies.delete(c.name);
  return res;
}
