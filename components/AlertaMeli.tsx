import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { meliDesconectado, type EstadoMeli } from "@/lib/meli-conexion";
import { leer } from "@/lib/cache";

/** Aviso en el Resumen cuando Mercado Libre revocó el permiso o el token ya no se renueva. */
export async function AlertaMeli() {
  const supabase = await createClient();
  const { data, error } = await leer(supabase.rpc("meli_conexion_estado"));
  if (error) return null;
  const e = data as EstadoMeli;
  if (!meliDesconectado(e)) return null;
  return (
    <p className="error" style={{ marginBottom: 14 }}>
      ⚠ Mercado Libre dejó de dar acceso a la app{e.claims_estado === "sin_permiso" ? " (falta el permiso de reclamos)" : ""}: las ventas, el stock y los reclamos no se están actualizando.{" "}
      <Link href="/config#mercado-libre"><b>Reconectar Mercado Libre</b></Link>
    </p>
  );
}
