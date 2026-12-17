import "server-only";
import { cache } from "react";
import { revalidatePath as nextRevalidatePath, revalidateTag, unstable_cache } from "next/cache";
import { createClient } from "@/lib/supabase/server";

/**
 * Caché de lecturas del ERP (resúmenes, alertas, reportes).
 *
 * Por qué: la base es chica y cada página pedía todo otra vez (el Resumen lanzaba ~50 consultas a la vez,
 * varias repetidas). Aquí cada consulta se guarda 2 minutos y se comparte entre visitas; pasado ese tiempo se
 * sirve lo guardado y se actualiza en segundo plano (si ya tiene más de 5 minutos, se espera el dato fresco). Guardar cualquier cosa desde el ERP borra la caché al
 * instante (ver revalidatePath abajo), así que lo que tú cambias se ve de inmediato; lo que llega solo de
 * Mercado Libre (sincronización de cada hora) tarda a lo más 2 minutos más en aparecer.
 *
 * Seguridad: solo se usa con usuarios autorizados (allowed_users, lo mismo que exige la base). Si no, la consulta
 * va directo a la base con su sesión, sin caché. Solo para LECTURAS: nunca envolver algo que escriba.
 */

export const TAG_DATOS = "erp-datos";
const SEGUNDOS = 120;
/** Si lo guardado tiene más de esto (nadie abrió el ERP en un rato), no se muestra: se espera el dato fresco. */
const MAXIMO_VIEJO_MS = 5 * 60_000;

type Respuesta = { data: unknown; error: unknown; count?: number | null };
type Consulta = PromiseLike<Respuesta> & {
  method?: string;
  url?: URL;
  body?: unknown;
  headers?: Headers;
  isMaybeSingle?: boolean;
};

/** Clave exacta de la consulta: método, URL con filtros, parámetros y lo que cambia la forma de la respuesta. */
function claveDe(q: Consulta): string | null {
  if (!q.url || !q.method) return null;
  return [
    q.method,
    q.url.pathname + q.url.search,
    JSON.stringify(q.body ?? null),
    q.headers?.get("Accept") ?? "",
    q.headers?.get("Prefer") ?? "",
    q.isMaybeSingle ? "maybe" : "",
  ].join(" ");
}

/** ¿El usuario de esta visita está autorizado? Se revisa una vez por visita y se recuerda 10 minutos por correo. */
const autorizado = cache(async (): Promise<boolean> => {
  const sb = await createClient();
  const { data } = await sb.auth.getClaims();
  const email = String(data?.claims?.email ?? "").toLowerCase();
  if (!email) return false;
  const revisar = unstable_cache(
    async () => {
      const { data: ok, error } = await sb.rpc("is_allowed");
      if (error) throw error; // un error no se guarda: se vuelve a preguntar
      return ok === true;
    },
    ["erp-autorizado", email],
    { revalidate: 600, tags: [TAG_DATOS] },
  );
  return revisar().catch(() => false);
});

/** Consultas en curso en esta visita: si dos partes de la página piden lo mismo, se hace una sola vez. */
const enCurso = cache(() => new Map<string, Promise<Respuesta>>());

/**
 * Lee con caché. Uso: `await leer(supabase.rpc("ventas_resumen", {...}))` o
 * `await leer(supabase.from("tabla").select(...).eq(...))`. Devuelve lo mismo que la consulta ({ data, error, count }).
 */
export async function leer<R extends Respuesta>(consulta: PromiseLike<R>): Promise<R> {
  const q = consulta as unknown as Consulta;
  const clave = claveDe(q);
  if (!clave || !(await autorizado())) return consulta;

  const mapa = enCurso();
  const previo = mapa.get(clave);
  if (previo) return previo as Promise<R>;

  const guardada = unstable_cache(
    async () => {
      const r = await q;
      if (r.error) throw r.error; // los errores no se guardan
      return { data: r.data, count: r.count ?? null, t: Date.now() };
    },
    ["erp-leer-v1", clave],
    { revalidate: SEGUNDOS, tags: [TAG_DATOS] },
  );
  const p = guardada().then(
    async (r) => {
      // Lo guardado es de hace mucho (p. ej. la primera visita de la mañana): Next ya lo está actualizando en
      // segundo plano, pero esta visita no debe ver datos viejos, así que consulta directo.
      if (Date.now() - r.t > MAXIMO_VIEJO_MS) return (await q) as unknown as R;
      return { data: r.data, error: null, count: r.count } as unknown as R;
    },
    (error) => ({ data: null, error, count: null }) as unknown as R,
  );
  mapa.set(clave, p);
  return p;
}

/** Borra toda la caché de lecturas (tras guardar algo). */
export function borrarCacheDatos() {
  revalidateTag(TAG_DATOS);
}

/**
 * Igual que revalidatePath de Next, y además borra la caché de lecturas. Las acciones del ERP importan este
 * en lugar del de "next/cache", así ninguna acción que guarde se queda sin limpiar la caché.
 */
export function revalidatePath(...args: Parameters<typeof nextRevalidatePath>) {
  revalidateTag(TAG_DATOS);
  return nextRevalidatePath(...args);
}

/**
 * Corre una tarea idempotente (que se puede repetir sin efecto, p. ej. crear los gastos fijos del mes si faltan)
 * a lo más una vez cada 2 minutos en lugar de en cada visita. Guardar algo en el ERP la vuelve a habilitar.
 */
export async function cadaDosMinutos(clave: string, tarea: () => PromiseLike<{ error: unknown }>): Promise<void> {
  if (!(await autorizado())) {
    await tarea();
    return;
  }
  const una = unstable_cache(
    async () => {
      const { error } = await tarea();
      if (error) throw error; // si falla, se vuelve a intentar en la siguiente visita
      return true;
    },
    ["erp-tarea-v1", clave],
    { revalidate: SEGUNDOS, tags: [TAG_DATOS] },
  );
  await una().catch(() => undefined);
}
