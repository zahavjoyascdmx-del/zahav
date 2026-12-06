import { headers } from "next/headers";

export type EstadoMeli = {
  app_id?: string; expira?: string | null; claims_estado?: string | null;
  error_token?: { fecha: string; error: string } | null; ultima_ok?: string | null;
};

/** Dirección de regreso de la autorización de ML: debe estar registrada tal cual en la app de ML. */
export async function urlRegreso(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  return `https://${host}/meli/callback`;
}

/** ML revocó el permiso o el token ya no se puede renovar. */
export const meliDesconectado = (e: EstadoMeli | null | undefined) =>
  !!e && (!!e.error_token || e.claims_estado === "sin_permiso");
