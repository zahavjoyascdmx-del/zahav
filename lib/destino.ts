/**
 * Destino seguro después de entrar ("next"): solo rutas de esta misma app.
 * Rechaza barras invertidas y "//" (el navegador convierte "/\evil.com" en "//evil.com", otro sitio),
 * y valida con el parser de URL que el origen no cambie. Nunca regresa al login.
 */
export function destinoSeguro(v: unknown): string {
  const s = String(v ?? "");
  if (!s.startsWith("/") || s.includes("\\") || s[1] === "/" || /[\u0000-\u001f\u007f]/.test(s)) return "/";
  try {
    const base = "https://app.local";
    const u = new URL(s, base);
    if (u.origin !== base || u.pathname.startsWith("//") || u.pathname.startsWith("/login")) return "/";
    return u.pathname + u.search + u.hash;
  } catch {
    return "/";
  }
}
