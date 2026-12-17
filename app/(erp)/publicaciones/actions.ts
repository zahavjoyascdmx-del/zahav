"use server";

import { revalidatePath } from "@/lib/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

/**
 * Liga a mano una publicación con un producto del catálogo. La tarea de cada hora (map_catalog) respeta esta liga
 * en lugar de volver a adivinar por el título. Dejar el producto vacío quita la liga manual.
 */
export async function ligarProducto(fd: FormData) {
  const itemId = String(fd.get("item_id") ?? "");
  const nombre = String(fd.get("producto") ?? "").trim();
  if (!/^MLM\d+$/.test(itemId)) redirect("/publicaciones?error=publicacion");
  const supabase = await createClient();
  if (!nombre) {
    const { error } = await supabase.from("meli_items_producto_manual").delete().eq("item_id", itemId);
    if (error) redirect(`/publicaciones?error=${encodeURIComponent(error.message)}`);
  } else {
    const { data: p } = await supabase.from("products").select("id").eq("name", nombre).maybeSingle();
    if (!p) redirect(`/publicaciones?error=${encodeURIComponent(`No existe el producto «${nombre}». Elígelo de la lista.`)}`);
    const { error } = await supabase.from("meli_items_producto_manual")
      .upsert({ item_id: itemId, product_id: p.id, nota: "Ligada a mano desde Publicaciones", updated_at: new Date().toISOString() });
    if (error) redirect(`/publicaciones?error=${encodeURIComponent(error.message)}`);
  }
  // Aplica la liga ya (sin esperar la tarea de cada hora): producto, tallas y líneas de venta.
  await supabase.rpc("map_catalog_secure");
  revalidatePath("/publicaciones");
  redirect(`/publicaciones?ok=${encodeURIComponent(itemId)}#${itemId}`);
}
