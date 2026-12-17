"use server";

import { revalidatePath } from "@/lib/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { volverConError } from "@/lib/errores";

const mesDe = (fd: FormData) => {
  const m = String(fd.get("mes") ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-01$/.test(m) ? m : null;
};
const refrescar = () => { for (const p of ["/reporte", "/reporte/cierre", "/reporte/anual", "/"]) revalidatePath(p); };

/** Cierra el mes como DEFINITIVO (lo hace el dueño desde el día 7 del mes siguiente). Guarda la foto y ya no cambia. */
export async function cerrarMes(fd: FormData) {
  const mes = mesDe(fd);
  if (!mes) redirect("/reporte/cierre");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("cierre_guardar", { p_mes: mes });
  if (error) volverConError(`/reporte/cierre?mes=${mes}`, error);
  refrescar();
  redirect(`/reporte/cierre?mes=${mes}&ok=${data ? "cerrado" : "no"}`);
}

/** Reabre un mes cerrado: borra la foto guardada y los números vuelven a calcularse (por si llega un dato tarde). */
export async function reabrirMes(fd: FormData) {
  const mes = mesDe(fd);
  if (!mes) redirect("/reporte/cierre");
  const supabase = await createClient();
  const { error } = await supabase.from("cierres_mes").delete().eq("mes", mes);
  if (error) volverConError(`/reporte/cierre?mes=${mes}`, error);
  refrescar();
  redirect(`/reporte/cierre?mes=${mes}&ok=reabierto`);
}
