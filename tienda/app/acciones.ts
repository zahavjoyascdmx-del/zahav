"use server";

import { redirect } from "next/navigation";
import { intentar, type Respuesta } from "@/lib/api";
import { tienda } from "@/lib/catalogo";
import { borrarSesion, guardarSesion, ipCliente, sesion } from "@/lib/sesion";
import type { Direccion, Resultado, Revision } from "@/lib/tipos";

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const correoOk = (s: string) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(s) && s.length <= 200;

function direccionLimpia(d: unknown): Direccion | null {
  if (!d || typeof d !== "object") return null;
  const x = d as Record<string, unknown>;
  return {
    nombre: texto(x.nombre, 120),
    telefono: texto(x.telefono, 20).replace(/\D/g, ""),
    calle: texto(x.calle, 150),
    numero_ext: texto(x.numero_ext, 30),
    numero_int: texto(x.numero_int, 30) || null,
    colonia: texto(x.colonia, 120),
    municipio: texto(x.municipio, 120),
    estado: texto(x.estado, 60),
    cp: texto(x.cp, 5).replace(/\D/g, ""),
    referencias: texto(x.referencias, 300) || null,
  };
}

// ---------------------------------------------------------------- catálogo y carrito
export async function revisarCarrito(lineas: { key: string; item_id: string; vid: number | null }[]): Promise<Revision[]> {
  const t = await tienda().catch(() => null);
  return (Array.isArray(lineas) ? lineas : []).slice(0, 30).map((l) => {
    const key = texto(l?.key, 80);
    const r = t?.opcion(texto(l?.item_id, 30), typeof l?.vid === "number" ? l.vid : null);
    if (!r) return { key, ok: false };
    const { producto: p, opcion: o } = r;
    return {
      key,
      ok: o.disp !== "agotado" && o.max > 0,
      nombre: p.nombre,
      etiqueta: o.etiqueta,
      foto: p.fotos[o.foto]?.chica ?? p.fotos[0]?.chica ?? null,
      precio: o.precio,
      precio_ml: o.precio_ml,
      max: o.max,
      url: p.url,
      disp: o.disp,
      dias: o.dias,
    };
  });
}

export async function buscarCP(cp: string): Promise<
  Resultado & { estado?: string; municipio?: string; ciudad?: string; colonias?: string[]; temporal?: boolean }
> {
  const c = texto(cp, 10).replace(/\D/g, "");
  if (!/^\d{5}$/.test(c)) return { ok: false, error: "El código postal debe tener 5 dígitos." };
  return (await intentar("cp", { cp: c })) as Resultado;
}

// ---------------------------------------------------------------- cuenta (entrar con código por correo)
export async function pedirCodigo(email: string): Promise<Resultado> {
  const e = texto(email, 200).toLowerCase();
  if (!correoOk(e)) return { ok: false, error: "Revisa tu correo electrónico." };
  return (await intentar("codigo", { email: e, ip: await ipCliente() })) as Resultado;
}

export async function entrar(email: string, codigo: string): Promise<Resultado> {
  const e = texto(email, 200).toLowerCase();
  const c = texto(codigo, 12).replace(/\D/g, "");
  if (!correoOk(e)) return { ok: false, error: "Revisa tu correo electrónico." };
  if (c.length !== 6) return { ok: false, error: "El código tiene 6 números." };
  const r = await intentar<Respuesta & { token?: string }>("entrar", { email: e, codigo: c });
  if (!r.ok || typeof r.token !== "string") return { ok: false, error: r.error || "No pudimos entrar. Intenta de nuevo." };
  await guardarSesion(r.token);
  return { ok: true };
}

export async function salir(): Promise<void> {
  const s = await sesion();
  if (s) await intentar("salir", { sesion: s });
  await borrarSesion();
  redirect("/");
}

export async function guardarDatos(datos: { nombre: string; telefono: string; acepta_promos: boolean }): Promise<Resultado> {
  const s = await sesion();
  if (!s) return { ok: false, error: "Tu sesión terminó. Vuelve a entrar." };
  return (await intentar("cuenta_guardar", {
    sesion: s,
    datos: { nombre: texto(datos?.nombre, 120), telefono: texto(datos?.telefono, 20), acepta_promos: datos?.acepta_promos === true },
  })) as Resultado;
}

export async function guardarDireccion(dir: Direccion & { id?: string; principal?: boolean }): Promise<Resultado & { id?: string }> {
  const s = await sesion();
  if (!s) return { ok: false, error: "Tu sesión terminó. Vuelve a entrar." };
  const d = direccionLimpia(dir);
  if (!d) return { ok: false, error: "Revisa la dirección." };
  return (await intentar("direccion_guardar", {
    sesion: s,
    dir: { ...d, id: texto(dir?.id, 60) || undefined, principal: dir?.principal === true },
  })) as Resultado & { id?: string };
}

export async function borrarDireccion(id: string): Promise<Resultado> {
  const s = await sesion();
  if (!s) return { ok: false, error: "Tu sesión terminó. Vuelve a entrar." };
  return (await intentar("direccion_borrar", { sesion: s, id: texto(id, 60) })) as Resultado;
}

// ---------------------------------------------------------------- pedidos y pago
export type DatosPedido = {
  email?: string;
  nombre: string;
  telefono: string;
  direccion?: Direccion;
  direccion_id?: string;
  guardar_direccion: boolean;
  notas?: string;
  items: { item_id: string; vid: number | null; cantidad: number; talla: string | null }[];
};

export async function crearPedido(
  datos: DatosPedido
): Promise<Resultado & { token?: string; folio?: string; total?: number; pagar_url?: string | null; error_pago?: string | null; items?: unknown }> {
  const s = await sesion();
  const items = (Array.isArray(datos?.items) ? datos.items : []).slice(0, 30).map((i) => ({
    item_id: texto(i?.item_id, 30),
    variation_id: typeof i?.vid === "number" ? i.vid : null,
    cantidad: Math.max(1, Math.min(20, Math.floor(Number(i?.cantidad) || 1))),
    talla: texto(i?.talla, 10) || null,
  }));
  if (!items.length) return { ok: false, error: "Tu carrito está vacío." };
  const email = texto(datos?.email, 200).toLowerCase();
  if (!s && !correoOk(email)) return { ok: false, error: "Revisa tu correo electrónico." };
  const dirId = texto(datos?.direccion_id, 60);
  return await intentar("pedido_crear", {
    sesion: s ?? undefined,
    ip: await ipCliente(),
    datos: {
      email: email || undefined,
      nombre: texto(datos?.nombre, 120),
      telefono: texto(datos?.telefono, 20),
      ...(s && dirId ? { direccion_id: dirId } : { direccion: direccionLimpia(datos?.direccion) }),
      guardar_direccion: datos?.guardar_direccion !== false,
      notas: texto(datos?.notas, 500) || undefined,
      items,
    },
  });
}

export async function pagarPedido(token: string): Promise<Resultado & { pagar_url?: string }> {
  const t = texto(token, 60);
  if (!/^[0-9a-f-]{36}$/i.test(t)) return { ok: false, error: "No encontramos el pedido." };
  return (await intentar("pagar", { token: t })) as Resultado & { pagar_url?: string };
}
