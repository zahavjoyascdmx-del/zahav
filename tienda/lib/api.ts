import "server-only";

/**
 * Única puerta de la tienda hacia el negocio: la función `tienda` de Supabase.
 * La llave vive solo en el servidor (variable de entorno); el navegador nunca la ve
 * y la tienda no tiene ningún acceso directo a la base de datos.
 */
export type Respuesta = { ok?: boolean; error?: string; [k: string]: unknown };

export async function llamar<T = Respuesta>(accion: string, datos: Record<string, unknown> = {}, espera = 25_000): Promise<T> {
  const url = process.env.TIENDA_FN_URL;
  const llave = process.env.TIENDA_LLAVE;
  if (!url || !llave) throw new Error("Falta configurar TIENDA_FN_URL y TIENDA_LLAVE");
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-tienda-llave": llave },
    body: JSON.stringify({ ...datos, accion }),
    cache: "no-store",
    signal: AbortSignal.timeout(espera),
  });
  if (r.status === 401) throw new Error(`tienda/${accion}: la llave fue rechazada`);
  const j = (await r.json().catch(() => undefined)) as T | undefined;
  if (j === undefined) throw new Error(`tienda/${accion}: respuesta inválida (HTTP ${r.status})`);
  return j;
}

/** Para acciones que el cliente dispara: nunca lanza, siempre regresa { ok, error }. */
export async function intentar<T extends Respuesta>(accion: string, datos: Record<string, unknown> = {}): Promise<T> {
  try {
    const r = await llamar<T>(accion, datos);
    if (r && typeof r === "object") return r;
    return { ok: false, error: "No encontramos lo que buscabas." } as T;
  } catch (e) {
    console.error(`tienda/${accion}:`, e);
    return { ok: false, error: "No pudimos conectar con la tienda. Intenta de nuevo en un momento." } as T;
  }
}
