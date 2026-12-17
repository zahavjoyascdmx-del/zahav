"use server";

import { revalidatePath } from "@/lib/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { volverConError } from "@/lib/errores";

const revalidar = () => { for (const p of ["/bodega", "/pedido", "/reporte", "/productos", "/stock", "/ingresos-full"]) revalidatePath(p); };

/**
 * Guarda el conteo de bodega de un producto. SOLO guarda las tallas cuyo número cambió el usuario
 * (compara con orig__<variant_id>, el valor que tenía la página al abrirse). Así no se deshacen
 * llegadas o descuentos automáticos a Full que pasaron mientras la página estaba abierta.
 * Campos: casa__<variant_id>, orig__<variant_id>, amazon, orig_amazon.
 */
export async function guardarBodega(fd: FormData) {
  const productId = Number(fd.get("product_id"));
  if (!productId) volverConError("/bodega", "Producto inválido");
  const entero = (v: FormDataEntryValue | null) => Math.max(0, Math.round(Number(String(v ?? "").replace(/[^0-9]/g, "")) || 0));
  const filas: { variant_id: number; casa: number; updated_at: string }[] = [];
  for (const [k, v] of fd.entries()) {
    if (!k.startsWith("casa__")) continue;
    const id = Number(k.slice(6));
    const casa = entero(v);
    const orig = fd.get(`orig__${id}`);
    if (!id || (orig !== null && entero(orig) === casa)) continue;
    filas.push({ variant_id: id, casa, updated_at: new Date().toISOString() });
  }
  const supabase = await createClient();
  if (filas.length) {
    const { error } = await supabase.from("stock_bodega").upsert(filas, { onConflict: "variant_id" });
    if (error) volverConError(`/bodega#p${productId}`, error);
  }
  let cambios = filas.length;
  if (fd.has("amazon")) {
    const amazon = entero(fd.get("amazon"));
    const orig = fd.get("orig_amazon");
    if (orig === null || entero(orig) !== amazon) {
      const { error } = await supabase.from("products").update({ stock_amazon: amazon }).eq("id", productId);
      if (error) volverConError(`/bodega#p${productId}`, error);
      cambios += 1;
    }
  }
  revalidar();
  redirect(`/bodega?ok=${productId}&cambios=${cambios}#p${productId}`);
}

/** Agrega una talla/color que no existe todavía como variante, con su stock en bodega. */
export async function agregarTalla(fd: FormData) {
  const productId = Number(fd.get("product_id"));
  const color = String(fd.get("color") ?? "").trim();
  const talla = String(fd.get("talla") ?? "").trim().replace(",", ".");
  const casa = Math.max(0, Math.round(Number(fd.get("casa")) || 0));
  if (!productId) volverConError("/bodega", "Producto inválido");
  const supabase = await createClient();
  const { data, error } = await supabase.from("variants").upsert({ product_id: productId, color, talla }, { onConflict: "product_id,color,talla" }).select("id").single();
  if (error) volverConError(`/bodega#p${productId}`, error);
  const up = await supabase.from("stock_bodega").upsert({ variant_id: data.id, casa, updated_at: new Date().toISOString() }, { onConflict: "variant_id" });
  if (up.error) volverConError(`/bodega#p${productId}`, up.error);
  revalidar();
  redirect(`/bodega?ok=${productId}#p${productId}`);
}

/** Suma piezas que llegaron a la bodega (no reemplaza el conteo). Campos: entra__<variant_id>, nota. */
export async function registrarEntrada(fd: FormData) {
  const productId = Number(fd.get("product_id"));
  const items: { variant_id: number; qty: number }[] = [];
  for (const [k, v] of fd.entries()) {
    if (!k.startsWith("entra__")) continue;
    const id = Number(k.slice(7));
    const qty = Math.max(0, Math.round(Number(String(v).replace(/[^0-9]/g, "")) || 0));
    if (id && qty) items.push({ variant_id: id, qty });
  }
  if (!items.length) redirect(`/bodega?error=${encodeURIComponent("Escribe cuántas piezas entraron en cada talla")}#p${productId}`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bodega_entrada", { p_items: items, p_nota: String(fd.get("nota") ?? "") });
  if (error) volverConError(`/bodega#p${productId}`, error);
  revalidar();
  redirect(`/bodega?ok=${productId}&entrada=${data}#p${productId}`);
}

/** Deshace (devuelve a bodega) o vuelve a aplicar el descuento de una llegada a Full (un día). */
export async function ignorarLlegada(fd: FormData) {
  const fecha = String(fd.get("fecha") ?? "").slice(0, 10);
  const ignorar = fd.get("ignorar") === "1";
  const supabase = await createClient();
  const { error } = await supabase.rpc("bodega_ignorar_llegada", { p_fecha: fecha, p_ignorar: ignorar });
  if (error) volverConError(`/ingresos-full?mes=${fecha.slice(0, 7)}#d${fecha}`, error);
  revalidar();
  redirect(`/ingresos-full?mes=${fecha.slice(0, 7)}#d${fecha}`);
}

/** Marca como revisada una alerta de ingreso a Full (o la vuelve a abrir), con una nota de qué pasó. */
export async function revisarAlertaFull(fd: FormData) {
  const fecha = String(fd.get("fecha") ?? "").slice(0, 10);
  const inventory_id = String(fd.get("inventory_id") ?? "");
  const supabase = await createClient();
  if (fd.get("reabrir") === "1") {
    const { error } = await supabase.from("full_alertas_revisadas").delete().eq("fecha", fecha).eq("inventory_id", inventory_id);
    if (error) volverConError(`/ingresos-full?mes=${fecha.slice(0, 7)}#alertas`, error);
  } else {
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from("full_alertas_revisadas").upsert({
      fecha, inventory_id, nota: String(fd.get("nota") ?? "").trim() || null, revisado_por: u.user?.email ?? null, revisado_at: new Date().toISOString(),
    });
    if (error) volverConError(`/ingresos-full?mes=${fecha.slice(0, 7)}#alertas`, error);
  }
  for (const p of ["/", "/bodega", "/ingresos-full"]) revalidatePath(p);
  redirect(`/ingresos-full?mes=${fecha.slice(0, 7)}#alertas`);
}

/** Guarda el número de colecta de Mercado Libre que corresponde a un día de llegada. */
export async function guardarColecta(fd: FormData) {
  const fecha = String(fd.get("fecha") ?? "").slice(0, 10);
  const colecta = String(fd.get("colecta") ?? "").replace(/[^0-9]/g, "") || null;
  const supabase = await createClient();
  const { error } = await supabase.from("full_llegadas").upsert({ fecha, colecta, updated_at: new Date().toISOString() });
  if (error) volverConError(`/ingresos-full?mes=${fecha.slice(0, 7)}#d${fecha}`, error);
  revalidatePath("/ingresos-full");
  redirect(`/ingresos-full?mes=${fecha.slice(0, 7)}#d${fecha}`);
}

/** Deshace (o vuelve a aplicar) el descuento automático de un envío a Full. */
export async function ignorarEnvioFull(fd: FormData) {
  const fecha = String(fd.get("fecha") ?? "").slice(0, 10);
  const inventory_id = String(fd.get("inventory_id") ?? "");
  const ignorar = fd.get("ignorar") === "1";
  const supabase = await createClient();
  const { error } = await supabase.rpc("bodega_ignorar_envio", { p_fecha: fecha, p_inventory_id: inventory_id, p_ignorar: ignorar });
  if (error) volverConError("/bodega/envios-full", error);
  revalidar();
  redirect(`/bodega/envios-full`);
}

/** Fuerza la sincronización de stock Full + operaciones + descuento de bodega. */
export async function aplicarEnviosFull() {
  const supabase = await createClient();
  await supabase.rpc("run_sync", { p_kind: "stock" }); // si Mercado Libre falla, igual se aplica lo que ya hay
  const b = await supabase.rpc("bodega_aplicar_envios_full");
  if (b.error) volverConError("/ingresos-full", b.error);
  revalidar();
  redirect(`/ingresos-full`);
}

/** Importa el CSV de detalle de una colecta (Envíos a Full de Mercado Libre) y descuenta la bodega. */
export async function importarInbound(fd: FormData) {
  const file = fd.get("archivo");
  if (!(file instanceof File) || file.size === 0) redirect("/bodega/envios-full?error=Selecciona el archivo CSV");
  const { parseInboundCsv } = await import("@/lib/inbound-csv");
  let csv;
  try {
    csv = parseInboundCsv(await file.text());
  } catch (e) {
    volverConError("/bodega/envios-full", e);
  }
  const descontar = fd.get("descontar") === "on";
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("bodega_importar_inbound", {
    p_meta: { inbound_id: csv.inbound_id, estado: csv.estado, fecha_recepcion: csv.fecha_recepcion },
    p_rows: csv.rows,
    p_descontar: descontar,
  });
  if (error) volverConError("/bodega/envios-full", error);
  revalidar();
  const r = data as { inbound_id: string; descontado: boolean; piezas_descontadas: number; ya_estaba: boolean; sin_mapear: number };
  redirect(`/bodega/envios-full?ok=${encodeURIComponent(`Colecta ${r.inbound_id}: ${r.ya_estaba ? "ya estaba descontada, solo se actualizó el detalle" : r.descontado ? `${r.piezas_descontadas} piezas descontadas de bodega` : "registrada sin descontar"}${r.sin_mapear ? ` · ${r.sin_mapear} tallas sin mapear` : ""}`)}#inbounds`);
}

export async function deshacerInbound(fd: FormData) {
  const id = String(fd.get("inbound_id") ?? "");
  const supabase = await createClient();
  const { error } = await supabase.rpc("bodega_deshacer_inbound", { p_inbound_id: id });
  if (error) volverConError("/bodega/envios-full", error);
  revalidar();
  redirect(`/bodega/envios-full?ok=${encodeURIComponent(`Colecta ${id}: piezas devueltas a bodega`)}#inbounds`);
}

// ------------------------------------------------------------------ captura desde el celular (un formulario por producto)

export type EstadoBodega = { ok?: string; error?: string; sesion?: boolean; confirmar?: string; n?: number };

const entero = (v: FormDataEntryValue | null) => Math.max(0, Math.round(Number(String(v ?? "").replace(/[^0-9]/g, "")) || 0));

/**
 * Guarda TODO lo de un producto en un solo paso: el conteo de las tallas que cambiaste, las piezas que llegaron
 * (se suman) y el stock de Amazon. Regresa un estado para mostrar el resultado dentro de la tarjeta sin recargar
 * ni perder lo escrito. Si mientras contabas se mandaron piezas de esas tallas a Full, pregunta antes de guardar.
 */
export async function guardarProductoBodega(_prev: EstadoBodega, fd: FormData): Promise<EstadoBodega> {
  const { mensajeError, MENSAJE_SESION, anotarError } = await import("@/lib/errores");
  const fallo = (e: unknown): EstadoBodega => {
    anotarError("/bodega", e);
    const msg = mensajeError(e);
    return { error: msg, sesion: msg === MENSAJE_SESION };
  };
  const productId = Number(fd.get("product_id"));
  if (!productId) return { error: "Producto inválido." };
  const cargadoAt = String(fd.get("cargado_at") ?? "");
  const conteo: { variant_id: number; casa: number; updated_at: string }[] = [];
  const entradas: { variant_id: number; qty: number }[] = [];
  for (const [k, v] of fd.entries()) {
    if (k.startsWith("casa__")) {
      const id = Number(k.slice(6));
      const casa = entero(v);
      const orig = fd.get(`orig__${id}`);
      if (id && String(v).trim() !== "" && (orig === null || entero(orig) !== casa)) conteo.push({ variant_id: id, casa, updated_at: new Date().toISOString() });
    } else if (k.startsWith("entra__")) {
      const id = Number(k.slice(7));
      const qty = entero(v);
      if (id && qty) entradas.push({ variant_id: id, qty });
    }
  }
  const amazonCambio = fd.has("amazon") && entero(fd.get("amazon")) !== entero(fd.get("orig_amazon"));
  if (!conteo.length && !entradas.length && !amazonCambio) return { error: "No cambiaste ningún número. Escribe el conteo nuevo o las piezas que llegaron." };

  const supabase = await createClient();
  // ¿Se mandaron piezas a Full de estas tallas mientras contabas?
  if (conteo.length && cargadoAt && fd.get("confirmado") !== "1") {
    const { data: movs, error } = await supabase.from("stock_movements").select("variant_id,qty")
      .in("variant_id", conteo.map((c) => c.variant_id)).eq("kind", "a_full").gt("created_at", cargadoAt);
    if (error) return fallo(error);
    const total = (movs ?? []).reduce((a, m) => a + Math.abs(Number(m.qty)), 0);
    if (total > 0) return { confirmar: `Mientras contabas se mandaron ${total} ${total === 1 ? "pieza" : "piezas"} de estas tallas a Full (ya se restaron de bodega). ¿Tu conteo ya las descuenta?` };
  }
  if (conteo.length) {
    const { error } = await supabase.from("stock_bodega").upsert(conteo, { onConflict: "variant_id" });
    if (error) return fallo(error);
  }
  let piezas = 0;
  if (entradas.length) {
    const motivo = String(fd.get("motivo") ?? "").trim();
    const nota = String(fd.get("nota") ?? "").trim();
    const { data, error } = await supabase.rpc("bodega_entrada", { p_items: entradas, p_nota: [motivo, nota].filter(Boolean).join(" · ") || "Entrada de mercancía" });
    if (error) return fallo(error);
    piezas = Number(data ?? 0);
  }
  if (amazonCambio) {
    const { error } = await supabase.from("products").update({ stock_amazon: entero(fd.get("amazon")) }).eq("id", productId);
    if (error) return fallo(error);
  }
  revalidar();
  const partes = [
    conteo.length ? `${conteo.length} ${conteo.length === 1 ? "talla contada" : "tallas contadas"}` : "",
    piezas ? `${piezas} ${piezas === 1 ? "pieza que llegó" : "piezas que llegaron"}` : "",
    amazonCambio ? "Amazon actualizado" : "",
  ].filter(Boolean);
  return { ok: `Guardado: ${partes.join(" · ")}.`, n: Date.now() };
}

/** Agrega una talla/color nueva a un producto (no crea nada si los dos campos están vacíos). */
export async function agregarTallaEstado(_prev: EstadoBodega, fd: FormData): Promise<EstadoBodega> {
  const { mensajeError, MENSAJE_SESION, anotarError } = await import("@/lib/errores");
  const productId = Number(fd.get("product_id"));
  const color = String(fd.get("color") ?? "").trim();
  const talla = String(fd.get("talla") ?? "").trim().replace(",", ".");
  if (!productId) return { error: "Producto inválido." };
  if (!color && !talla) return { error: "Escribe la talla (y el color si aplica) antes de agregar." };
  const supabase = await createClient();
  const { data: ya } = await supabase.from("variants").select("id").eq("product_id", productId).eq("color", color).eq("talla", talla).maybeSingle();
  if (ya) return { error: "Esa talla ya existe en este producto." };
  const { error } = await supabase.from("variants").insert({ product_id: productId, color, talla });
  if (error) { anotarError("/bodega (agregar talla)", error); const m = mensajeError(error); return { error: m, sesion: m === MENSAJE_SESION }; }
  revalidar();
  revalidatePath("/gastos", "layout");
  return { ok: `Talla ${[color, talla].filter(Boolean).join(" ")} agregada.`, n: Date.now() };
}
