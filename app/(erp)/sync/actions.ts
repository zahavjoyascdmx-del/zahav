"use server";

import { revalidatePath } from "@/lib/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { esperarCorrida } from "@/lib/esperar-sync";

/** Lanza la corrida y espera su resultado (o avisa que sigue en proceso). */
export async function runSync(formData: FormData) {
  const kind = String(formData.get("kind") ?? "incremental");
  const supabase = await createClient();
  const desde = new Date();
  const { error } = await supabase.rpc("run_sync", { p_kind: kind });
  if (error) redirect("/sync?sync=error");
  const r = await esperarCorrida(supabase, kind, desde);
  revalidatePath("/sync");
  redirect(`/sync?sync=${r}`);
}

export async function remap() {
  const supabase = await createClient();
  await supabase.rpc("map_catalog_secure");
  revalidatePath("/sync");
}
