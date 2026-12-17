"use server";

import { revalidatePath } from "@/lib/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { volverConError } from "@/lib/errores";

const str = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};
const num = (fd: FormData, k: string) => Number(String(fd.get(k) ?? "0").replace(/[^0-9.-]/g, "")) || 0;

function camposVenta(fd: FormData) {
  const productId = str(fd, "product_id");
  return {
    fecha: str(fd, "fecha") ?? undefined,
    canal: str(fd, "canal") ?? "directa",
    cliente: str(fd, "cliente") ?? "Sin nombre",
    telefono: str(fd, "telefono"),
    product_id: productId ? Number(productId) : null,
    descripcion: str(fd, "descripcion"),
    talla: str(fd, "talla"),
    kilates: str(fd, "kilates"),
    color: str(fd, "color"),
    piedra: str(fd, "piedra"),
    precio_total: num(fd, "precio_total"),
    costo: String(fd.get("costo") ?? "").trim() === "" ? null : num(fd, "costo"),
    gramos: String(fd.get("gramos") ?? "").trim() === "" ? null : num(fd, "gramos"),
    proveedor_oro: str(fd, "proveedor_oro"),
    costo_piedra: String(fd.get("costo_piedra") ?? "").trim() === "" ? null : num(fd, "costo_piedra"),
    entrega_estimada: str(fd, "entrega_estimada"),
    notas: str(fd, "notas"),
  };
}

// Si la base todavía no tiene las columnas del desglose del costo (gramos, proveedor_oro, costo_piedra), se guarda sin ellas.
const sinDesglose = ({ gramos: _g, proveedor_oro: _p, costo_piedra: _c, ...resto }: ReturnType<typeof camposVenta>) => resto;
const faltaColumna = (e: { message: string } | null) => !!e && /gramos|proveedor_oro|costo_piedra/.test(e.message);

export async function crearVentaDirecta(fd: FormData) {
  const supabase = await createClient();
  const campos = camposVenta(fd);
  let { data, error } = await supabase.from("direct_sales").insert(campos).select("id").single();
  if (faltaColumna(error)) ({ data, error } = await supabase.from("direct_sales").insert(sinDesglose(campos)).select("id").single());
  if (error || !data) volverConError("/directas", error ?? "No se pudo guardar el pedido");
  const anticipo = num(fd, "pagado");
  if (anticipo > 0) {
    await supabase.from("direct_sale_payments").insert({ sale_id: data.id, monto: anticipo, metodo: str(fd, "metodo") ?? "transferencia", nota: "Anticipo" });
  }
  revalidatePath("/directas");
  redirect(`/directas/${data.id}`);
}

export async function actualizarVenta(fd: FormData) {
  const id = Number(fd.get("id"));
  const supabase = await createClient();
  const campos = camposVenta(fd);
  let { error } = await supabase.from("direct_sales").update(campos).eq("id", id);
  if (faltaColumna(error)) ({ error } = await supabase.from("direct_sales").update(sinDesglose(campos)).eq("id", id));
  if (error) volverConError(`/directas/${id}`, error);
  revalidatePath(`/directas/${id}`);
  revalidatePath("/directas");
  redirect(`/directas/${id}?ok=guardado`);
}

export async function agregarPago(fd: FormData) {
  const id = Number(fd.get("id"));
  const monto = num(fd, "monto");
  if (!id || monto <= 0) redirect(`/directas/${id}?error=monto`);
  const supabase = await createClient();
  // No se aceptan pagos mayores al saldo (se puede pagar aunque el pedido ya esté entregado).
  const { data: v } = await supabase.from("direct_sales").select("precio_total,pagado,estado").eq("id", id).maybeSingle();
  if (!v || v.estado === "cancelada") redirect(`/directas/${id}?error=cancelada`);
  const saldo = Math.round((Number(v.precio_total) - Number(v.pagado)) * 100) / 100;
  if (monto > saldo + 0.009) redirect(`/directas/${id}?error=excede&saldo=${saldo}`);
  const { error } = await supabase.from("direct_sale_payments").insert({
    sale_id: id, monto, fecha: str(fd, "fecha") ?? undefined, metodo: str(fd, "metodo") ?? "transferencia", nota: str(fd, "nota"),
  });
  if (error) volverConError(`/directas/${id}`, error);
  revalidatePath(`/directas/${id}`);
  revalidatePath("/directas");
  redirect(`/directas/${id}?ok=pago`);
}

export async function eliminarPago(fd: FormData) {
  const id = Number(fd.get("id"));
  const pagoId = Number(fd.get("pago_id"));
  const supabase = await createClient();
  await supabase.from("direct_sale_payments").delete().eq("id", pagoId).eq("sale_id", id);
  revalidatePath(`/directas/${id}`);
  revalidatePath("/directas");
  redirect(`/directas/${id}`);
}

export async function cambiarEstado(fd: FormData) {
  const id = Number(fd.get("id"));
  const estado = str(fd, "estado");
  if (!id || !estado) return;
  const supabase = await createClient();
  const { error } = await supabase.from("direct_sales").update({ estado }).eq("id", id);
  if (error) volverConError(`/directas/${id}`, error);
  revalidatePath(`/directas/${id}`);
  revalidatePath("/directas");
  redirect(`/directas/${id}?ok=estado`);
}

export async function eliminarVenta(fd: FormData) {
  const id = Number(fd.get("id"));
  const supabase = await createClient();
  await supabase.from("direct_sales").delete().eq("id", id);
  revalidatePath("/directas");
  redirect("/directas");
}

/** Anula los enlaces públicos del pedido y de sus recibos: se generan tokens nuevos y los links anteriores dejan de abrir. */
export async function anularEnlace(fd: FormData) {
  const id = Number(fd.get("id"));
  if (!id) return;
  const supabase = await createClient();
  const { error } = await supabase.from("direct_sales").update({ share_token: crypto.randomUUID() }).eq("id", id);
  if (error) volverConError(`/directas/${id}`, error);
  const { data: pagos } = await supabase.from("direct_sale_payments").select("id").eq("sale_id", id);
  for (const p of pagos ?? []) {
    const { error: e } = await supabase.from("direct_sale_payments").update({ share_token: crypto.randomUUID() }).eq("id", p.id);
    if (e) volverConError(`/directas/${id}`, e);
  }
  revalidatePath(`/directas/${id}`);
  redirect(`/directas/${id}?ok=enlace`);
}
