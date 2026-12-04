"use server";

import { revalidatePath } from "next/cache";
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
  return v && v.startsWith("/gastos") ? v : def;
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
  const ruta = `/gastos?vista=gastos&mes=${mes}`;
  if (!concepto || !(monto > 0)) redirect(`${ruta}&error=gasto`);
  const supabase = await createClient();
  const { error } = await supabase.from("gastos_mensuales").insert({
    mes, fecha: f, categoria: str(fd, "categoria") ?? "otro", concepto, monto, metodo: str(fd, "metodo"), nota: str(fd, "nota"),
  });
  if (error) volverConError(ruta, error);
  refrescar();
  redirect(`${ruta}&ok=gasto`);
}

export async function borrarGasto(fd: FormData) {
  const id = Number(fd.get("id"));
  const mes = String(fd.get("mes") ?? "").slice(0, 10);
  const ruta = `/gastos?vista=gastos&mes=${mes}`;
  const supabase = await createClient();
  const { error } = await supabase.from("gastos_mensuales").delete().eq("id", id);
  if (error) volverConError(ruta, error);
  refrescar();
  redirect(ruta);
}

// ------------------------------------------------------------------ proveedores

function camposProveedor(fd: FormData) {
  return { nombre: str(fd, "nombre") ?? "Sin nombre", contacto: str(fd, "contacto"), telefono: str(fd, "telefono"), notas: str(fd, "notas") };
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

  const contado = fd.get("forma_pago") === "contado";
  const gramos = num(fd, "gramos");
  const { data, error } = await supabase.from("proveedor_movimientos").insert({
    proveedor_id: proveedorId, tipo: "compra", fecha: f, monto, concepto: str(fd, "concepto"), nota: str(fd, "nota"),
    gramos: gramos > 0 ? gramos : null,
    kilates: kilatesDe(fd),
    forma_pago: contado ? "contado" : "credito",
    vence: contado ? null : fechaONull(fd, "vence"),
    estado_recepcion: fd.get("no_bodega") === "on" ? "no_aplica" : "pendiente",
  }).select("id").single();
  if (error) volverConError(volver, error);
  if (contado) {
    const pago = await supabase.from("proveedor_movimientos").insert({
      proveedor_id: proveedorId, tipo: "pago", fecha: f, monto, compra_id: data.id,
      concepto: `Pago de contado de la compra #${data.id}`, metodo: str(fd, "metodo") ?? "transferencia",
    });
    if (pago.error) volverConError(`/gastos/proveedor/${proveedorId}`, `La compra se guardó, pero su pago no: ${pago.error.message}. Registra el pago a mano.`);
  }
  refrescar(proveedorId);
  redirect(conParam(volver, `ok=${contado ? "compra_contado" : "compra"}`));
}

/** Completa o corrige los datos de una compra (gramos, kilataje, vencimiento, concepto, nota). No toca el monto. */
export async function completarCompra(fd: FormData) {
  const id = Number(fd.get("id"));
  const proveedorId = Number(fd.get("proveedor_id"));
  const volver = volverA(fd, `/gastos/proveedor/${proveedorId}`);
  const gramos = num(fd, "gramos");
  const supabase = await createClient();
  const { error } = await supabase.from("proveedor_movimientos").update({
    gramos: gramos > 0 ? gramos : null, kilates: kilatesDe(fd), vence: fechaONull(fd, "vence"), concepto: str(fd, "concepto"), nota: str(fd, "nota"),
  }).eq("id", id).eq("tipo", "compra");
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
  const { mensajeError, MENSAJE_SESION } = await import("@/lib/errores");
  const fallo = (e: unknown): EstadoLlegada => { const m = mensajeError(e); return { error: m, sesion: m === MENSAJE_SESION }; };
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
