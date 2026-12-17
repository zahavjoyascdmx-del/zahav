"use server";

import { revalidatePath } from "@/lib/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { esperarCorrida } from "@/lib/esperar-sync";

/**
 * "Revisar ahora": trae la foto de stock de Full de este momento y ESPERA a que termine antes de descontar
 * (antes descontaba con la foto anterior porque la sincronización corre aparte).
 */
export async function revisarEnviosFull(fd: FormData) {
  const volver = String(fd.get("volver") ?? "/ingresos-full");
  const supabase = await createClient();
  const desde = new Date();
  const { error } = await supabase.rpc("run_sync", { p_kind: "stock" });
  if (error) redirect(`${volver}${volver.includes("?") ? "&" : "?"}sync=error`);
  const r = await esperarCorrida(supabase, "stock", desde);
  // La corrida de stock ya aplica el descuento al terminar; si sigue en proceso, no se descuenta con la foto vieja.
  if (r !== "proceso") await supabase.rpc("bodega_aplicar_envios_full");
  revalidatePath("/ingresos-full");
  revalidatePath("/bodega");
  redirect(`${volver}${volver.includes("?") ? "&" : "?"}sync=${r}`);
}
