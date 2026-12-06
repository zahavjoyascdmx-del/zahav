import { redirect } from "next/navigation";
import { after } from "next/server";
import { registrarError } from "@/lib/registro-error";

const SESION = "Tu sesión se venció. Cierra sesión y vuelve a entrar, y guarda otra vez.";
const RED = "No hubo conexión, intenta de nuevo.";

/** Convierte un error de Supabase / red / código en un mensaje claro en español para el dueño. */
export const MENSAJE_SESION = SESION;

export function mensajeError(e: unknown): string {
  const raw =
    typeof e === "string"
      ? e
      : e && typeof e === "object" && "message" in e
        ? String((e as { message: unknown }).message ?? "")
        : String(e ?? "");
  const code = e && typeof e === "object" && "code" in e ? String((e as { code: unknown }).code ?? "") : "";
  const m = raw.toLowerCase();
  if (
    code === "42501" || code === "PGRST301" || code === "PGRST303" ||
    m.includes("row-level security") || m.includes("permission denied") || m.includes("no autorizado") ||
    m.includes("jwt") || m.includes("refresh token") || m.includes("auth session missing") || m.includes("not authenticated")
  ) return SESION;
  if (m.includes("fetch failed") || m.includes("network") || m.includes("econnreset") || m.includes("etimedout") || m.includes("timeout") || m.includes("socket"))
    return RED;
  if (code === "23505" || m.includes("duplicate key")) return "Ya existe un registro igual; revisa que no esté repetido.";
  if (code === "23503") return "No se puede porque está ligado a otros datos.";
  if (code === "23514" || m.includes("violates check constraint")) return "Algún dato no es válido (revisa montos y cantidades).";
  const corto = raw.replace(/\s+/g, " ").trim();
  return corto ? `No se pudo guardar: ${corto.slice(0, 180)}` : "No se pudo guardar. Intenta de nuevo.";
}

/** Regresa a la página con ?error=<mensaje claro>. Respeta el #ancla y los parámetros que ya tenga la ruta. */
export function volverConError(ruta: string, e: unknown): never {
  const [base, hash] = ruta.split("#");
  anotarError(base, e);
  // Sesión vencida: al login, y de regreso a la misma página al entrar (el aviso lo da el login).
  if (mensajeError(e) === SESION) redirect(`/login?sesion=1&next=${encodeURIComponent(base)}`);
  const sep = base.includes("?") ? "&" : "?";
  redirect(`${base}${sep}error=${encodeURIComponent(mensajeError(e))}${hash ? `#${hash}` : ""}`);
}

/** Anota la falla de una acción del servidor después de responder (no retrasa ni rompe el aviso al usuario). */
export function anotarError(pagina: string, e: unknown) {
  const raw = typeof e === "string" ? e : e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message ?? "") : String(e ?? "");
  try {
    after(() => registrarError("accion", pagina, `${mensajeError(e)} | ${raw}`.slice(0, 300)));
  } catch {
    void registrarError("accion", pagina, `${mensajeError(e)} | ${raw}`.slice(0, 300));
  }
}
