"use server";

import { revalidatePath } from "@/lib/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { todayCdmx } from "@/lib/format";
import { volverConError } from "@/lib/errores";

const str = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};
const num = (fd: FormData, k: string) => Number(String(fd.get(k) ?? "0").replace(/[^0-9.]/g, "")) || 0;
const fecha = (fd: FormData, k = "fecha") => {
  const f = str(fd, k);
  return f && /^\d{4}-\d{2}-\d{2}$/.test(f) ? f : todayCdmx();
};
const fechaONull = (fd: FormData, k: string) => {
  const f = str(fd, k);
  return f && /^\d{4}-\d{2}-\d{2}$/.test(f) ? f : null;
};
/** Kilataje del formulario: 10k / 14k / otro (texto libre) / vacío (no es oro). */
const kilatesDe = (fd: FormData) => {
  const k = str(fd, "kilates");
  if (k === "otro") return str(fd, "kilates_otro");
  return k;
};
/** Ruta a la que se regresa (solo rutas internas de /gastos). */
const volverA = (fd: FormData, def: string) => {
  const v = str(fd, "volver");
  return v && (v.startsWith("/gastos") || v.startsWith("/reporte")) ? v : def;
};
const conParam = (ruta: string, param: string) => {
  const [base, hash] = ruta.split("#");
  return `${base}${base.includes("?") ? "&" : "?"}${param}${hash ? `#${hash}` : ""}`;
};

function refrescar(proveedorId?: number) {
  for (const p of ["/gastos", "/reporte", "/", "/bodega"]) revalidatePath(p);
  if (proveedorId) revalidatePath(`/gastos/proveedor/${proveedorId}`);
}

// ------------------------------------------------------------------ gastos de operación

export async function agregarGasto(fd: FormData) {
  const f = fecha(fd);
  const mes = f.slice(0, 8) + "01";
  const concepto = str(fd, "concepto");
  const monto = num(fd, "monto");
  const ruta = volverA(fd, `/gastos?mes=${mes}#gastos`);
  if (!concepto || !(monto > 0)) redirect(conParam(ruta, "error=gasto"));
  const supabase = await createClient();
  const { error } = await supabase.from("gastos_mensuales").insert({
    mes, fecha: f, categoria: str(fd, "categoria") ?? "otro", concepto, monto, metodo: str(fd, "metodo"), nota: str(fd, "nota"), por_confirmar: false,
  });
  if (error) volverConError(ruta, error);
  refrescar();
  redirect(conParam(ruta, "ok=gasto"));
}

/** Corrige monto, fecha, método o concepto de un gasto (y lo deja confirmado). */
export async function editarGasto(fd: FormData) {
  const id = Number(fd.get("id"));
  const f = fecha(fd);
  const ruta = volverA(fd, `/gastos?mes=${f.slice(0, 8)}01#gastos`);
  const monto = num(fd, "monto");
  if (!(monto > 0)) redirect(conParam(ruta, "error=gasto"));
  const supabase = await createClient();
  const { error } = await supabase.from("gastos_mensuales").update({
    fecha: f, mes: f.slice(0, 8) + "01", monto, metodo: str(fd, "metodo"), concepto: str(fd, "concepto") ?? "Gasto", categoria: str(fd, "categoria") ?? "otro", por_confirmar: false,
  }).eq("id", id);
  if (error) volverConError(ruta, error);
  refrescar();
  redirect(conParam(ruta, "ok=editado"));
}

/** Confirma un gasto "por confirmar" (los que se crean solos cada mes), o todos los del mes. */
export async function confirmarGastos(fd: FormData) {
  const mes = String(fd.get("mes") ?? "").slice(0, 10);
  const id = Number(fd.get("id") ?? 0);
  const ruta = volverA(fd, `/gastos?mes=${mes}#gastos`);
  const supabase = await createClient();
  const q = supabase.from("gastos_mensuales").update({ por_confirmar: false });
  const { error } = id ? await q.eq("id", id) : await q.eq("mes", mes).eq("por_confirmar", true);
  if (error) volverConError(ruta, error);
  refrescar();
  redirect(conParam(ruta, "ok=confirmado"));
}

/** "Lo que pago cada mes": alta o cambio de un gasto recurrente. */
export async function guardarRecurrente(fd: FormData) {
  const id = Number(fd.get("id") ?? 0);
  const ruta = volverA(fd, "/gastos#recurrentes");
  const concepto = str(fd, "concepto");
  const monto = num(fd, "monto");
  if (!concepto || !(monto > 0)) redirect(conParam(ruta, "error=gasto"));
  const campos = { concepto, monto, categoria: str(fd, "categoria") ?? "otro", metodo: str(fd, "metodo"), activo: fd.get("activo") !== "off" };
  const supabase = await createClient();
  const { error } = id ? await supabase.from("gastos_recurrentes").update(campos).eq("id", id) : await supabase.from("gastos_recurrentes").insert(campos);
  if (error) volverConError(ruta, error);
  if (!id) await supabase.rpc("generar_gastos_recurrentes", { p_mes: todayCdmx().slice(0, 8) + "01" });
  refrescar();
  redirect(conParam(ruta, "ok=recurrente"));
}

/** Retiro del dueño: NO es gasto y no baja la utilidad. */
export async function agregarRetiro(fd: FormData) {
  const monto = num(fd, "monto");
  const f = fecha(fd);
  const ruta = volverA(fd, `/gastos?mes=${f.slice(0, 8)}01#retiros`);
  if (!(monto > 0)) redirect(conParam(ruta, "error=monto"));
  const supabase = await createClient();
  const { error } = await supabase.from("retiros_dueno").insert({ fecha: f, monto, metodo: str(fd, "metodo"), nota: str(fd, "nota") });
  if (error) volverConError(ruta, error);
  refrescar();
  revalidatePath("/reporte/cierre");
  redirect(conParam(ruta, "ok=retiro"));
}

export async function borrarRetiro(fd: FormData) {
  const ruta = volverA(fd, "/gastos#retiros");
  const supabase = await createClient();
  const { error } = await supabase.from("retiros_dueno").delete().eq("id", Number(fd.get("id")));
  if (error) volverConError(ruta, error);
  refrescar();
  redirect(ruta);
}

export async function borrarGasto(fd: FormData) {
  const id = Number(fd.get("id"));
  const mes = String(fd.get("mes") ?? "").slice(0, 10);
  const ruta = volverA(fd, `/gastos?mes=${mes}#gastos`);
  const supabase = await createClient();
  const { error } = await supabase.from("gastos_mensuales").delete().eq("id", id);
  if (error) volverConError(ruta, error);
  refrescar();
  redirect(ruta);
}

// ------------------------------------------------------------------ proveedores

function camposProveedor(fd: FormData) {
  const plazo = str(fd, "plazo_dias");
  return { nombre: str(fd, "nombre") ?? "Sin nombre", contacto: str(fd, "contacto"), telefono: str(fd, "telefono"), notas: str(fd, "notas"), ...(plazo != null ? { plazo_dias: Math.min(365, Math.max(0, Math.round(Number(plazo) || 0))) || null } : {}) };
}

export async function crearProveedor(fd: FormData) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("proveedores").insert(camposProveedor(fd)).select("id").single();
  if (error) {
    if (error.code === "23505") redirect("/gastos?error=duplicado#proveedores");
    volverConError("/gastos#proveedores", error);
  }
  refrescar();
  redirect(`/gastos/proveedor/${data.id}`);
}

export async function actualizarProveedor(fd: FormData) {
  const id = Number(fd.get("id"));
  const supabase = await createClient();
  const { error } = await supabase.from("proveedores").update({ ...camposProveedor(fd), activo: fd.get("activo") === "on" }).eq("id", id);
  if (error) {
    if (error.code === "23505") redirect(`/gastos/proveedor/${id}?error=duplicado`);
    volverConError(`/gastos/proveedor/${id}`, error);
  }
  refrescar(id);
  redirect(`/gastos/proveedor/${id}?ok=guardado`);
}

export async function eliminarProveedor(fd: FormData) {
  const id = Number(fd.get("id"));
  const supabase = await createClient();
  const { error } = await supabase.from("proveedores").delete().eq("id", id);
  if (error) volverConError(`/gastos/proveedor/${id}`, error);
  refrescar();
  redirect("/gastos#proveedores");
}

/**
 * Compra a proveedor (con gramos, kilataje, contado o crédito) o pago/abono.
 * Una compra de contado registra también su pago (ligado con compra_id), así el saldo no cambia.
 * Toda compra nueva queda "pendiente de recibir" hasta que se registre su llegada a bodega,
 * salvo que se marque que no entra a bodega (piedras, servicios…).
 */
export async function agregarMovimiento(fd: FormData) {
  const proveedorId = Number(fd.get("proveedor_id"));
  const tipo = fd.get("tipo") === "pago" ? "pago" : "compra";
  const monto = num(fd, "monto");
  const volver = volverA(fd, proveedorId ? `/gastos/proveedor/${proveedorId}` : "/gastos");
  if (!proveedorId || !(monto > 0)) redirect(conParam(volver, "error=monto"));
  const f = fecha(fd);
  const supabase = await createClient();

  if (tipo === "pago") {
    const { error } = await supabase.from("proveedor_movimientos").insert({
      proveedor_id: proveedorId, tipo, fecha: f, monto, concepto: str(fd, "concepto"), metodo: str(fd, "metodo"), nota: str(fd, "nota"),
    });
    if (error) volverConError(volver, error);
    refrescar(proveedorId);
    redirect(conParam(volver, "ok=pago"));
  }

  // Renglones de oro por kilataje (+ parte que no es oro). El monto total es la suma.
  const renglones = leerRenglones(fd);
  const oro = renglones.filter((r) => r.tipo === "oro");
  const gramos = oro.reduce((a, r) => a + (Number(r.gramos) || 0), 0);
  const kils = [...new Set(oro.filter((r) => Number(r.gramos) > 0).map((r) => String(r.kilates)))];
  const total = renglones.length ? Math.round(renglones.reduce((a, r) => a + Number(r.monto), 0) * 100) / 100 : monto;
  const pagado = String(fd.get("pagado") ?? (fd.get("forma_pago") === "contado" ? "todo" : "nada"));
  const pagaHoy = pagado === "todo" ? total : pagado === "parte" ? Math.min(num(fd, "monto_pagado"), total) : 0;
  const usd = num(fd, "usd");
  const tc = num(fd, "tipo_cambio");
  const piezas = Math.round(num(fd, "piezas"));
  const { data, error } = await supabase.from("proveedor_movimientos").insert({
    proveedor_id: proveedorId, tipo: "compra", fecha: f, monto: total, concepto: str(fd, "concepto"), nota: str(fd, "nota"),
    renglones: renglones.length ? renglones : null,
    gramos: gramos > 0 ? gramos : null,
    kilates: kils.length === 1 ? kils[0] : kils.length > 1 ? "mixto" : null,
    piezas: piezas > 0 ? piezas : null,
    usd: usd > 0 ? usd : null, tipo_cambio: usd > 0 && tc > 0 ? tc : null,
    forma_pago: pagaHoy >= total - 0.005 ? "contado" : "credito",
    vence: total - pagaHoy > 0.005 ? fechaONull(fd, "vence") : null,
    estado_recepcion: fd.get("no_bodega") === "on" ? "no_aplica" : "pendiente",
  }).select("id").single();
  if (error) volverConError(volver, error);
  if (pagaHoy > 0) {
    const pago = await supabase.from("proveedor_movimientos").insert({
      proveedor_id: proveedorId, tipo: "pago", fecha: f, monto: pagaHoy, compra_id: data.id,
      concepto: pagaHoy >= total - 0.005 ? `Pago de contado de la compra #${data.id}` : `Anticipo de la compra #${data.id}`, metodo: str(fd, "metodo") ?? "transferencia",
    });
    if (pago.error) volverConError(`/gastos/proveedor/${proveedorId}`, `La compra se guardó, pero su pago no: ${pago.error.message}. Registra el pago a mano.`);
  }
  refrescar(proveedorId);
  redirect(conParam(volver, `ok=${pagaHoy >= total - 0.005 ? "compra_contado" : pagaHoy > 0 ? "compra_anticipo" : "compra"}`));
}

type RenglonIn = { tipo: "oro" | "otro"; kilates?: string | null; gramos?: number | null; monto: number; descripcion?: string | null };
function leerRenglones(fd: FormData): RenglonIn[] {
  try {
    const arr = JSON.parse(String(fd.get("renglones") ?? "[]"));
    if (!Array.isArray(arr)) return [];
    return arr
      .map((r) => ({
        tipo: r?.tipo === "otro" ? "otro" as const : "oro" as const,
        kilates: r?.tipo === "otro" ? null : String(r?.kilates ?? "").trim().slice(0, 10) || null,
        gramos: Number(r?.gramos) > 0 ? Number(r.gramos) : null,
        monto: Math.max(0, Number(r?.monto) || 0),
        descripcion: r?.descripcion ? String(r.descripcion).slice(0, 80) : null,
      }))
      .filter((r) => r.monto > 0 || (r.gramos ?? 0) > 0);
  } catch {
    return [];
  }
}

/** Corrige monto, fecha, método o vencimiento de una compra o pago. Si la compra es de contado, su pago ligado cambia con ella. */
export async function editarMovimiento(fd: FormData) {
  const id = Number(fd.get("id"));
  const proveedorId = Number(fd.get("proveedor_id"));
  const volver = volverA(fd, `/gastos/proveedor/${proveedorId}`);
  const monto = num(fd, "monto");
  if (!(monto > 0)) redirect(conParam(volver, "error=monto"));
  const f = fecha(fd);
  const supabase = await createClient();
  const { data: m, error: e0 } = await supabase.from("proveedor_movimientos").select("id,tipo,forma_pago,monto,renglones").eq("id", id).maybeSingle();
  if (e0 || !m) volverConError(volver, e0 ?? "No encontré ese movimiento");
  const cambios: Record<string, unknown> = { monto, fecha: f };
  if (m.tipo === "pago") cambios.metodo = str(fd, "metodo");
  else cambios.vence = fechaONull(fd, "vence");
  // Si cambia el monto de una compra con un solo renglón, el renglón cambia con ella.
  if (m.tipo === "compra" && Array.isArray(m.renglones) && m.renglones.length === 1) cambios.renglones = [{ ...m.renglones[0], monto }];
  const { error } = await supabase.from("proveedor_movimientos").update(cambios).eq("id", id);
  if (error) volverConError(volver, error);
  if (m.tipo === "compra" && m.forma_pago === "contado") {
    const { error: e2 } = await supabase.from("proveedor_movimientos").update({ monto, fecha: f }).eq("compra_id", id).eq("tipo", "pago");
    if (e2) volverConError(volver, e2);
  }
  refrescar(proveedorId);
  redirect(conParam(volver, "ok=editado"));
}

/** Teléfono del proveedor (para mandarle su estado de cuenta por WhatsApp). */
export async function guardarTelefono(fd: FormData) {
  const id = Number(fd.get("id"));
  const tel = String(fd.get("telefono") ?? "").replace(/[^0-9+]/g, "");
  const supabase = await createClient();
  const { error } = await supabase.from("proveedores").update({ telefono: tel || null }).eq("id", id);
  if (error) volverConError(`/gastos/proveedor/${id}`, error);
  refrescar(id);
  redirect(`/gastos/proveedor/${id}?ok=guardado`);
}

/** Bisutería: actualiza el costo por pieza del producto con el de esta compra. */
export async function actualizarCostoProducto(fd: FormData) {
  const productId = Number(fd.get("product_id"));
  const compraId = Number(fd.get("compra_id"));
  const costo = Math.round(num(fd, "costo") * 100) / 100;
  if (!productId || !(costo > 0)) redirect(`/gastos/compra/${compraId}`);
  const supabase = await createClient();
  const { error } = await supabase.from("products").update({ cost_fixed: costo }).eq("id", productId);
  if (error) volverConError(`/gastos/compra/${compraId}`, error);
  for (const p of ["/productos", "/reporte", "/precios", "/bodega"]) revalidatePath(p);
  redirect(`/gastos/compra/${compraId}?ok=costo`);
}

/** Completa o corrige los datos de una compra (gramos, kilataje, vencimiento, concepto, nota). No toca el monto. */
export async function completarCompra(fd: FormData) {
  const id = Number(fd.get("id"));
  const proveedorId = Number(fd.get("proveedor_id"));
  const volver = volverA(fd, `/gastos/proveedor/${proveedorId}`);
  const supabase = await createClient();
  const renglones = leerRenglones(fd);
  let cambios: Record<string, unknown>;
  if (fd.has("renglones")) {
    const oro = renglones.filter((r) => r.tipo === "oro");
    const kils = [...new Set(oro.filter((r) => Number(r.gramos) > 0).map((r) => String(r.kilates)))];
    const gramos = oro.reduce((a, r) => a + (Number(r.gramos) || 0), 0);
    cambios = { renglones: renglones.length ? renglones : null, gramos: gramos > 0 ? gramos : null, kilates: kils.length === 1 ? kils[0] : kils.length > 1 ? "mixto" : null };
  } else {
    const gramos = num(fd, "gramos");
    cambios = { gramos: gramos > 0 ? gramos : null, kilates: kilatesDe(fd), vence: fechaONull(fd, "vence"), concepto: str(fd, "concepto"), nota: str(fd, "nota") };
  }
  const { error } = await supabase.from("proveedor_movimientos").update(cambios).eq("id", id).eq("tipo", "compra");
  if (error) volverConError(volver, error);
  refrescar(proveedorId);
  redirect(conParam(volver, "ok=datos"));
}

/** Cambia el estado de recepción sin mover bodega: "no entra a bodega", "ya llegó todo" o "volver a pendiente". */
export async function marcarRecepcion(fd: FormData) {
  const id = Number(fd.get("id"));
  const proveedorId = Number(fd.get("proveedor_id"));
  const estado = String(fd.get("estado") ?? "");
  const volver = volverA(fd, `/gastos/proveedor/${proveedorId}`);
  if (!["no_aplica", "recibida", "pendiente"].includes(estado)) redirect(volver);
  const supabase = await createClient();
  const { error } = await supabase.from("proveedor_movimientos").update({ estado_recepcion: estado }).eq("id", id).eq("tipo", "compra");
  if (error) volverConError(volver, error);
  refrescar(proveedorId);
  redirect(conParam(volver, "ok=estado"));
}

/** Llegada (total o parcial) de una compra: suma las piezas a bodega con la misma lógica de "Registrar entrada". */
export async function registrarLlegada(fd: FormData) {
  const id = Number(fd.get("compra_id"));
  const ruta = `/gastos/compra/${id}`;
  const items: { variant_id: number; qty: number }[] = [];
  for (const [k, v] of fd.entries()) {
    if (!k.startsWith("entra__")) continue;
    const vid = Number(k.slice(7));
    const qty = Math.max(0, Math.round(Number(String(v).replace(/[^0-9]/g, "")) || 0));
    if (vid && qty) items.push({ variant_id: vid, qty });
  }
  const completa = fd.get("completa") === "on";
  if (!items.length && !completa) redirect(`${ruta}?error=piezas`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("compra_registrar_llegada", {
    p_compra_id: id, p_items: items, p_nota: str(fd, "nota"), p_completa: completa,
  });
  if (error) volverConError(ruta, error);
  for (const p of ["/gastos", "/", "/bodega", "/pedido", "/reporte", "/stock", "/productos"]) revalidatePath(p);
  revalidatePath(ruta);
  redirect(`${ruta}?ok=${Number(data ?? 0)}${completa ? "&completa=1" : ""}`);
}

export async function borrarMovimiento(fd: FormData) {
  const id = Number(fd.get("id"));
  const proveedorId = Number(fd.get("proveedor_id"));
  const supabase = await createClient();
  const { error } = await supabase.from("proveedor_movimientos").delete().eq("id", id).eq("proveedor_id", proveedorId);
  if (error) volverConError(`/gastos/proveedor/${proveedorId}`, error);
  refrescar(proveedorId);
  redirect(`/gastos/proveedor/${proveedorId}`);
}

// ------------------------------------------------------------------ llegada desde el celular (sin recargar ni perder lo escrito)

export type EstadoLlegada = { ok?: string; error?: string; sesion?: boolean; n?: number };

export async function registrarLlegadaEstado(_prev: EstadoLlegada, fd: FormData): Promise<EstadoLlegada> {
  const { mensajeError, MENSAJE_SESION, anotarError } = await import("@/lib/errores");
  const fallo = (e: unknown): EstadoLlegada => { anotarError(`/gastos/compra/${Number(fd.get("compra_id"))}`, e); const m = mensajeError(e); return { error: m, sesion: m === MENSAJE_SESION }; };
  const id = Number(fd.get("compra_id"));
  const items: { variant_id: number; qty: number }[] = [];
  for (const [k, v] of fd.entries()) {
    if (!k.startsWith("entra__")) continue;
    const vid = Number(k.slice(7));
    const qty = Math.max(0, Math.round(Number(String(v).replace(/[^0-9]/g, "")) || 0));
    if (vid && qty) items.push({ variant_id: vid, qty });
  }
  const completa = fd.get("completa") === "on";
  if (!items.length && !completa) return { error: "Escribe cuántas piezas llegaron en cada talla, o marca “Ya llegó todo”." };
  const supabase = await createClient();
  // Cuántas de las que llegan ya estaban en Full (faltantes de envíos a Full de esas tallas): misma regla que la base.
  const { data: falt, error: e1 } = await supabase.rpc("compra_faltantes_full", { p_compra_id: id });
  if (e1) return fallo(e1);
  const faltPorVar = new Map<number, number>();
  for (const f of (falt ?? []) as { variant_id: number; faltante: number }[]) faltPorVar.set(f.variant_id, (faltPorVar.get(f.variant_id) ?? 0) + Number(f.faltante));
  const yaEnFull = items.reduce((a, it) => a + Math.min(it.qty, faltPorVar.get(it.variant_id) ?? 0), 0);
  const { data, error } = await supabase.rpc("compra_registrar_llegada", { p_compra_id: id, p_items: items, p_nota: str(fd, "nota"), p_completa: completa });
  if (error) return fallo(error);
  for (const p of ["/gastos", "/", "/bodega", "/pedido", "/reporte", "/stock", "/productos"]) revalidatePath(p);
  revalidatePath(`/gastos/compra/${id}`);
  const n = Number(data ?? 0);
  const partes = [`Llegaron ${n} ${n === 1 ? "pieza" : "piezas"}`];
  if (yaEnFull) partes.push(`${yaEnFull} ya estaban en Full`);
  partes.push(`quedan ${n - yaEnFull} en bodega`);
  return { ok: `${partes.join("; ")}.${completa ? " La compra quedó como recibida completa." : n ? " Si falta mercancía, la compra queda como “llegó una parte”." : ""}`, n: Date.now() };
}
