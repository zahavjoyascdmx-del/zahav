"use server";

import { revalidatePath } from "@/lib/cache";
import { createClient } from "@/lib/supabase/server";
import { anotarError, mensajeError } from "@/lib/errores";
import { PAQUETERIAS, revisarLlave, type LlaveId, type TOrigen } from "@/lib/tienda";

export type Resultado = { ok: boolean; error?: string; mensaje?: string } | null;

const ACCIONES_PEDIDO = ["enviado", "entregado", "pagado", "cancelar", "reintentar_guia", "reenviar_correos", "verificar_pago"] as const;
const PRUEBAS = ["probar", "dominio_correo", "cron", "precios", "descripciones"] as const;
const LLAVES: LlaveId[] = ["mp_access_token", "envia_token", "resend_key"];

/**
 * Mensaje para el dueño. Sesión vencida, sin conexión, etc. salen igual que en el resto del ERP (lib/errores);
 * los avisos propios de la tienda (p. ej. "Revisa el correo para avisos") salen tal cual. Queda anotado en el registro de errores.
 */
function limpio(e: { message: string; code?: string }) {
  anotarError("/tienda", e);
  const claro = mensajeError(e);
  if (!claro.startsWith("No se pudo guardar")) return claro;
  return e.message.replace(/^(ERROR:\s*)+/i, "").trim() || "No se pudo completar.";
}

export async function accionPedido(id: number, accion: string, datos: Record<string, string> = {}): Promise<Resultado> {
  if (!Number.isSafeInteger(id) || !(ACCIONES_PEDIDO as readonly string[]).includes(accion)) {
    return { ok: false, error: "Acción no válida." };
  }
  const limpios: Record<string, string> = {};
  for (const k of ["guia", "paqueteria", "rastreo"]) {
    const v = String(datos[k] ?? "").trim().slice(0, 300);
    if (v) limpios[k] = v;
  }
  if (limpios.rastreo && !/^https?:\/\//i.test(limpios.rastreo)) {
    return { ok: false, error: "El enlace de rastreo debe empezar con https://" };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("tienda_admin_pedido", { p_id: id, p_accion: accion, p_datos: limpios });
  if (error) return { ok: false, error: limpio(error) };
  revalidatePath("/tienda");
  return { ok: true };
}

export async function guardarConfig(fd: FormData): Promise<Resultado> {
  const t = (k: string) => String(fd.get(k) ?? "").trim();
  const n = (k: string) => {
    const s = t(k).replace(/[$\s,]/g, "");
    return s === "" ? NaN : Number(s);
  };
  const b = (k: string) => fd.get(k) === "on";

  const numeros: [string, string][] = [
    ["descuento_pct", "el descuento"],
    ["envio_gratis_desde", "el monto para envío gratis"],
    ["envio_costo", "el costo de envío"],
    ["cuotas_max", "los meses"],
    ["pago_horas", "las horas para pagar"],
    ["largo", "el largo del paquete"],
    ["ancho", "el ancho del paquete"],
    ["alto", "el alto del paquete"],
    ["peso", "el peso del paquete"],
  ];
  for (const [k, nombre] of numeros) {
    if (!Number.isFinite(n(k)) || n(k) < 0) return { ok: false, error: `Revisa ${nombre}.` };
  }

  const origen: TOrigen = {
    nombre: t("o_nombre"), empresa: t("o_empresa"), telefono: t("o_telefono"), email: t("o_email"), calle: t("o_calle"),
    numero: t("o_numero"), colonia: t("o_colonia"), ciudad: t("o_ciudad"), estado: t("o_estado"), cp: t("o_cp"),
    referencias: t("o_referencias"),
  };
  if (origen.cp && !/^\d{5}$/.test(origen.cp)) return { ok: false, error: "El código postal de origen debe tener 5 dígitos." };
  if (origen.telefono && origen.telefono.replace(/\D/g, "").length < 10) {
    return { ok: false, error: "El teléfono de origen debe tener 10 dígitos." };
  }
  if (origen.email && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(origen.email)) return { ok: false, error: "Revisa el correo de origen." };

  const excluir = [...new Set(t("excluir_items").toUpperCase().split(/[\s,;]+/).filter(Boolean))];
  if (excluir.some((x) => !/^MLM\d{6,}$/.test(x))) {
    return { ok: false, error: "Las publicaciones a ocultar se escriben con su clave de Mercado Libre, por ejemplo MLM1234567890." };
  }
  const validas = PAQUETERIAS.map(([id]) => id);
  const paqueterias = fd.getAll("paqueterias").map(String).filter((x) => validas.includes(x));
  if (!paqueterias.length) return { ok: false, error: "Elige al menos una paquetería." };

  const cfg = {
    activa: b("activa"),
    descuento_pct: n("descuento_pct"),
    envio_gratis_desde: n("envio_gratis_desde"),
    envio_costo: n("envio_costo"),
    cuotas_max: Math.round(n("cuotas_max")),
    pago_horas: Math.round(n("pago_horas")),
    sobre_pedido: b("sobre_pedido"),
    sobre_pedido_dias: t("sobre_pedido_dias") || "5 a 8 días hábiles",
    inmediata_dias: t("inmediata_dias") || "1 a 2 días hábiles",
    excluir_items: excluir,
    paqueterias,
    paquete: { largo: n("largo"), ancho: n("ancho"), alto: n("alto"), peso: n("peso") },
    contenido: t("contenido") || "Joyería",
    asegurar: b("asegurar"),
    origen,
    correo_avisos: t("correo_avisos"),
    remitente: t("remitente"),
    url: t("url").replace(/\/+$/, ""),
  };

  const supabase = await createClient();
  const { error } = await supabase.rpc("tienda_admin_guardar_config", { p_cfg: cfg });
  if (error) return { ok: false, error: limpio(error) };
  revalidatePath("/tienda");
  return { ok: true, mensaje: "Guardado. La tienda toma los cambios en menos de 5 minutos." };
}

/** Guarda o borra una llave. El valor nunca regresa al navegador: solo se ven sus últimos 4 caracteres. */
export async function guardarLlave(fd: FormData): Promise<Resultado> {
  const nombre = String(fd.get("nombre") ?? "") as LlaveId;
  const borrar = fd.get("borrar") === "1";
  const valor = String(fd.get("valor") ?? "").trim().replace(/^Bearer\s+/i, "").replace(/\s+/g, "");
  if (!LLAVES.includes(nombre)) return { ok: false, error: "Llave desconocida." };
  if (!borrar) {
    if (!valor) return { ok: false, error: "Pega la llave antes de guardar." };
    const mal = revisarLlave(nombre, valor);
    if (mal) return { ok: false, error: mal };
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("tienda_admin_guardar_secreto", { p_nombre: nombre, p_valor: borrar ? "" : valor });
  if (error) return { ok: false, error: limpio(error) };
  // Al cambiar una llave se vuelve a probar la conexión; el resultado llega en unos segundos.
  await supabase.rpc("tienda_admin_probar", { p_accion: "probar" });
  revalidatePath("/tienda");
  return { ok: true, mensaje: borrar ? "Llave borrada." : "Llave guardada. Probando la conexión…" };
}

export async function origenML(): Promise<{ ok: boolean; error?: string; origen?: Partial<TOrigen> }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("tienda_admin_origen_ml");
  if (error) return { ok: false, error: limpio(error) };
  if (!data) return { ok: false, error: "No encontré envíos propios recientes en Mercado Libre con dirección de origen." };
  const d = data as Record<string, string | null>;
  return {
    ok: true,
    origen: {
      calle: d.calle ?? "", numero: d.numero ?? "", colonia: d.colonia ?? "", ciudad: d.ciudad ?? "",
      estado: d.estado_nombre ?? "", cp: d.cp ?? "", referencias: d.referencias ?? "",
    },
  };
}

/** Pide a la función de la tienda una prueba o una tarea. Corre en segundo plano: el resultado aparece al recargar. */
export async function correrTienda(accion: string): Promise<Resultado> {
  if (!(PRUEBAS as readonly string[]).includes(accion)) return { ok: false, error: "Acción desconocida." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("tienda_admin_probar", { p_accion: accion });
  if (error) return { ok: false, error: limpio(error) };
  return { ok: true };
}
