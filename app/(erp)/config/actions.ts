"use server";

import { revalidatePath } from "@/lib/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { volverConError } from "@/lib/errores";

export async function guardarNegocio(fd: FormData) {
  const v = (k: string) => String(fd.get(k) ?? "").trim();
  const n = (k: string) => Number(v(k).replace(/[^0-9.]/g, "")) || 0;
  const supabase = await createClient();
  const now = new Date().toISOString();
  const { error } = await supabase.from("settings").upsert([
    {
      key: "negocio",
      value: { nombre: v("nombre"), ciudad: v("ciudad"), telefono: v("telefono"), whatsapp: v("whatsapp"), instagram: v("instagram"), correo: v("correo"), leyenda: v("leyenda") },
      updated_at: now,
    },
    { key: "gastos_fijos", value: { contabilidad: n("contabilidad"), intereses: n("intereses"), publicidad: n("publicidad") }, updated_at: now },
    { key: "presupuesto", value: { pct_recibido: n("pct_recibido") || 60, fijo: n("presupuesto_fijo") }, updated_at: now },
    { key: "lead_time_days", value: n("lead_time_days") || 30, updated_at: now },
    { key: "buffer_days", value: n("buffer_days") || 30, updated_at: now },
    { key: "margen_objetivo", value: { valor: Number(v("margen_objetivo").replace(",", ".")) || 1.8 }, updated_at: now },
    { key: "margen_liquidacion", value: { valor: Number(v("margen_liquidacion").replace(",", ".")) || 1.15 }, updated_at: now },
    { key: "utilidad_minima_pz", value: { valor: n("utilidad_minima_pz") || 1100 }, updated_at: now },
    { key: "margen_reducido", value: { valor: Number(v("margen_reducido").replace(",", ".")) || 1.4 }, updated_at: now },
    { key: "liquidacion_dias", value: { valor: n("liquidacion_dias") || 60 }, updated_at: now },
    { key: "liquidacion_pct", value: { valor: n("liquidacion_pct") || 10 }, updated_at: now },
    { key: "publicidad_iva", value: { valor: v("publicidad_iva") === "sin" ? "sin" : "con" }, updated_at: now },
  ]);
  if (error) volverConError("/config", error);
  revalidatePath("/config");
  revalidatePath("/reporte", "layout");
  revalidatePath("/");
  revalidatePath("/pedido");
  revalidatePath("/precios");
  redirect("/config?ok=1");
}

// ------------------------------------------------------------------ préstamos (deuda que se resta en el capital)

const txt = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim() || null;
const monto = (fd: FormData) => Number(String(fd.get("monto") ?? "").replace(/[^0-9.]/g, "")) || 0;
const fechaF = (fd: FormData) => {
  const f = String(fd.get("fecha") ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(f) ? f : undefined;
};
const refrescarDeuda = () => { for (const p of ["/config", "/", "/reporte/cierre"]) revalidatePath(p); };

export async function crearPrestamo(fd: FormData) {
  const acreedor = txt(fd, "acreedor");
  const m = monto(fd);
  if (!acreedor || !(m > 0)) redirect("/config?error=prestamo#prestamos");
  const supabase = await createClient();
  const { data, error } = await supabase.from("prestamos").insert({ acreedor, nota: txt(fd, "nota") }).select("id").single();
  if (error) volverConError("/config#prestamos", error);
  const mov = await supabase.from("prestamo_movimientos").insert({ prestamo_id: data.id, tipo: "prestamo", monto: m, fecha: fechaF(fd), nota: "Préstamo inicial" });
  if (mov.error) volverConError("/config#prestamos", mov.error);
  refrescarDeuda();
  redirect("/config?ok=prestamo#prestamos");
}

/** Abono (baja la deuda) o más préstamo (la sube) a un préstamo existente. */
export async function movimientoPrestamo(fd: FormData) {
  const prestamoId = Number(fd.get("prestamo_id"));
  const tipo = fd.get("tipo") === "prestamo" ? "prestamo" : "abono";
  const m = monto(fd);
  if (!prestamoId || !(m > 0)) redirect("/config?error=prestamo#prestamos");
  const supabase = await createClient();
  const { error } = await supabase.from("prestamo_movimientos").insert({ prestamo_id: prestamoId, tipo, monto: m, fecha: fechaF(fd), nota: txt(fd, "nota") });
  if (error) volverConError("/config#prestamos", error);
  refrescarDeuda();
  redirect("/config?ok=prestamo#prestamos");
}

export async function borrarMovPrestamo(fd: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.from("prestamo_movimientos").delete().eq("id", Number(fd.get("id")));
  if (error) volverConError("/config#prestamos", error);
  refrescarDeuda();
  redirect("/config#prestamos");
}

export async function borrarPrestamo(fd: FormData) {
  const supabase = await createClient();
  const { error } = await supabase.from("prestamos").delete().eq("id", Number(fd.get("id")));
  if (error) volverConError("/config#prestamos", error);
  refrescarDeuda();
  redirect("/config#prestamos");
}
