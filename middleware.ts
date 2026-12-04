import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";

/**
 * Refresca la sesión de Supabase en CADA request (páginas y Server Actions), con el patrón oficial de @supabase/ssr:
 * getClaims() → getSession() renueva el token si ya venció, y setAll() escribe las cookies nuevas tanto en el
 * request (para que la Server Action / página de ESTE mismo request ya use el token nuevo) como en la respuesta
 * (para que el navegador lo guarde).
 */
export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });
  let cookiesNuevas: { name: string; value: string; options?: Parameters<typeof response.cookies.set>[2] }[] = [];
  try {
    const supabase = createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesNuevas = cookiesToSet;
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
          // Que ningún caché (Vercel/navegador) guarde una respuesta con cookies de sesión.
          response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate, max-age=0");
        },
      },
    });

    // getClaims valida el JWT (y lo renueva primero si ya venció).
    const { data } = await supabase.auth.getClaims();
    const logged = Boolean(data?.claims?.sub);
    const isLogin = request.nextUrl.pathname.startsWith("/login");
    // Una Server Action (botón Guardar) sin sesión: NO la mandamos al login con un redirect, porque el navegador
    // recibiría HTML en vez de la respuesta esperada y saldría una pantalla de error genérica. La dejamos pasar:
    // la acción falla por permisos y regresa con el aviso "Tu sesión se venció. Cierra sesión y vuelve a entrar…".
    const esAccion = request.method === "POST" && request.headers.has("next-action");
    if (!logged && !isLogin && !esAccion) return redirigir(request, "/login", cookiesNuevas);
    if (logged && isLogin) return redirigir(request, "/", cookiesNuevas);
    return response;
  } catch (e) {
    return new NextResponse(`Error de autenticación: ${String(e)}`, {
      status: 500,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}

/** Redirect que conserva las cookies que se acaban de renovar (si no, se pierden y la sesión "se vence" sola). */
function redirigir(request: NextRequest, ruta: string, cookies: { name: string; value: string; options?: object }[]) {
  const res = NextResponse.redirect(new URL(ruta, request.url));
  cookies.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
  return res;
}

export const config = {
  matcher: ["/((?!compartir/|_next/static|_next/image|favicon.ico|manifest.webmanifest|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
