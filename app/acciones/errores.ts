"use server";

import { registrarError } from "@/lib/registro-error";

/** La pantalla de error (en el navegador) avisa qué vio la persona. Sin datos personales. */
export async function anotarErrorPantalla(origen: "pantalla" | "global", pagina: string, mensaje: string, digest?: string) {
  await registrarError(origen, String(pagina).slice(0, 200), String(mensaje).slice(0, 300), digest ? String(digest).slice(0, 60) : null);
}
