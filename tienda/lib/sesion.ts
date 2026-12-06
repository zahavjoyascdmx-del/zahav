import "server-only";
import { cookies, headers } from "next/headers";

export const COOKIE_SESION = "zj_s";
const DIAS = 90;

/** Token de sesión del cliente (cookie httpOnly: el navegador no la puede leer con JavaScript). */
export async function sesion(): Promise<string | null> {
  const v = (await cookies()).get(COOKIE_SESION)?.value ?? "";
  return /^[0-9a-f]{64}$/.test(v) ? v : null;
}

export async function guardarSesion(token: string) {
  (await cookies()).set(COOKIE_SESION, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * DIAS,
  });
}

export async function borrarSesion() {
  (await cookies()).delete(COOKIE_SESION);
}

/** IP del comprador (Vercel la pone en x-forwarded-for); solo sirve para frenar abusos. */
export async function ipCliente(): Promise<string | null> {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "";
  return ip.slice(0, 64) || null;
}
