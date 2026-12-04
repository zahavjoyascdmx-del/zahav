/**
 * Categorías de gasto de operación que se pueden elegir. NO incluyen lo que ya se cuenta en otro lado:
 * piedras y diamantes (son compra a proveedor), cajas y empaque (ya se restan por pieza en Insumos)
 * ni la publicidad de Mercado Libre (ya viene de Product Ads).
 */
export const CATEGORIAS: Record<string, string> = {
  sueldos: "Sueldos y comisiones",
  renta: "Renta y servicios",
  envios: "Envíos y mensajería",
  software: "Software y suscripciones",
  bancos: "Comisiones bancarias",
  impuestos: "Impuestos",
  publicidad_fuera: "Publicidad fuera de ML",
  herramienta: "Herramienta y taller",
  intereses: "Intereses",
  contabilidad: "Contabilidad",
  otro: "Otro",
};
/** Nombres de categorías viejas (para gastos ya capturados). */
const CATEGORIAS_VIEJAS: Record<string, string> = { diamantes: "Diamantes y piedras", empaque: "Empaque y cajas", publicidad: "Publicidad" };
export const categoriaLabel = (k: string) => CATEGORIAS[k] ?? CATEGORIAS_VIEJAS[k] ?? k;
/** Aviso junto a una categoría cuando puede contarse doble. */
export const AVISO_CATEGORIA: Record<string, string> = {
  impuestos: "La contabilidad ($3,500) ya se resta sola cada mes: no la captures aquí.",
  contabilidad: "La contabilidad ya entra sola cada mes como gasto de cada mes.",
  intereses: "Los intereses del préstamo ya entran solos cada mes.",
};

export type Gasto = { id: number; mes: string; fecha: string | null; categoria: string; concepto: string; monto: number; metodo: string | null; nota: string | null; por_confirmar?: boolean; recurrente_id?: number | null };
export type Recurrente = { id: number; concepto: string; categoria: string; monto: number; metodo: string | null; desde: string; activo: boolean };
export type Retiro = { id: number; fecha: string; monto: number; metodo: string | null; nota: string | null };
export type Proveedor = { id: number; nombre: string; contacto: string | null; telefono: string | null; notas: string | null; activo: boolean; plazo_dias?: number | null };
export type Renglon = { tipo: "oro" | "otro"; kilates?: string | null; gramos?: number | null; monto: number; descripcion?: string | null };
export type Movimiento = {
  id: number; proveedor_id: number; tipo: "compra" | "pago"; fecha: string; concepto: string | null; monto: number;
  vence: string | null; metodo: string | null; nota: string | null;
  gramos?: number | null; kilates?: string | null; forma_pago?: "contado" | "credito" | null;
  estado_recepcion?: EstadoRecepcion | null; compra_id?: number | null;
  renglones?: Renglon[] | null; piezas?: number | null; usd?: number | null; tipo_cambio?: number | null;
};

export type EstadoRecepcion = "pendiente" | "parcial" | "recibida" | "no_aplica";
/** Desde esta fecha se controla la llegada a bodega; compras viejas sin estado de antes no se marcan como pendientes. */
export const INICIO_CONTROL_RECEPCION = "2026-11-01";
/** Mismo criterio que la función compra_estado_recepcion de la base. */
export function estadoRecepcion(m: Movimiento): EstadoRecepcion | null {
  if (m.tipo !== "compra") return null;
  if (m.estado_recepcion) return m.estado_recepcion;
  return m.fecha >= INICIO_CONTROL_RECEPCION ? "pendiente" : null;
}
export const RECEPCION: Record<EstadoRecepcion, { label: string; cls: string }> = {
  pendiente: { label: "Falta que llegue", cls: "bad" },
  parcial: { label: "Llegó una parte", cls: "warn" },
  recibida: { label: "Ya llegó", cls: "ok" },
  no_aplica: { label: "No entra a bodega", cls: "neutral" },
};

/** Lee gramos escritos a mano en el concepto ("110.5 gr", "350 gramos", "(30.9 g)") para proponerlos, sin guardarlos. */
export function gramosEnTexto(t: string | null | undefined): number | null {
  const m = String(t ?? "").replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(?:g|gr|grs|gramos?)\b/i);
  return m ? Number(m[1]) : null;
}

export type PrecioSugerido = { proveedor: string; kilates: string; precio: number; gramos: number; monto: number; compras: number };
/**
 * Precio del oro sugerido del mes por proveedor × kilataje = suma(monto) / suma(gramos) de las compras del mes
 * que tienen gramos y kilates. Devuelve también las compras de oro del mes a las que les faltan esos datos.
 */
export function precioOroSugerido(movs: (Movimiento & { proveedor?: string })[], mes: string, mesSig: string, proveedoresOro: Set<string>) {
  const delMes = movs.filter((m) => m.tipo === "compra" && m.fecha >= mes && m.fecha < mesSig && m.estado_recepcion !== "no_aplica");
  const grupos = new Map<string, PrecioSugerido>();
  const sumar = (prov: string, kilates: string, gramos: number, monto: number) => {
    const k = `${prov}__${kilates}`;
    const g = grupos.get(k) ?? { proveedor: prov, kilates, precio: 0, gramos: 0, monto: 0, compras: 0 };
    g.gramos += gramos; g.monto += monto; g.compras += 1;
    g.precio = g.monto / g.gramos;
    grupos.set(k, g);
  };
  const tieneDatos = (m: Movimiento) => (m.renglones ?? []).some((r) => r.tipo === "oro" && r.kilates && Number(r.gramos) > 0 && Number(r.monto) > 0) || Boolean(m.gramos && m.kilates && m.kilates !== "mixto");
  for (const m of delMes) {
    const oro = (m.renglones ?? []).filter((r) => r.tipo === "oro" && r.kilates && Number(r.gramos) > 0 && Number(r.monto) > 0);
    // Con renglones: cada kilataje con su monto. Sin renglones: la compra completa a un solo kilataje.
    if (oro.length) for (const r of oro) sumar(m.proveedor ?? "", String(r.kilates), Number(r.gramos), Number(r.monto));
    else if (m.gramos && m.kilates && m.kilates !== "mixto") sumar(m.proveedor ?? "", m.kilates, Number(m.gramos), Number(m.monto));
  }
  const sinDatos = delMes.filter((m) => !tieneDatos(m) && proveedoresOro.has(m.proveedor ?? ""));
  return { sugeridos: [...grupos.values()], sinDatos };
}
export type EstadoCuenta = {
  compras: number; pagos: number; saldo: number; vencido: number; proximoVence: string | null;
  /** Lo que falta pagar de cada compra, aplicando los pagos a las compras más antiguas primero. */
  pendientes: Map<number, number>;
};

/**
 * Saldo con un proveedor: compras − pagos. Cada pago ligado a una compra (anticipo o pago de contado) se aplica
 * primero a ESA compra; el resto de los pagos liquida las compras más antiguas primero (PEPS).
 */
export function estadoCuenta(movs: Movimiento[], hoy: string): EstadoCuenta {
  const compras = movs.filter((m) => m.tipo === "compra").sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id);
  const pagos = movs.filter((m) => m.tipo === "pago");
  const totalCompras = compras.reduce((a, m) => a + Number(m.monto), 0);
  const totalPagos = pagos.reduce((a, m) => a + Number(m.monto), 0);
  const falta = new Map<number, number>(compras.map((c) => [c.id, Number(c.monto)]));
  let porAplicar = 0;
  for (const p of pagos) {
    const cid = p.compra_id ?? null;
    if (cid != null && falta.has(cid)) {
      const aplicado = Math.min(falta.get(cid) ?? 0, Number(p.monto));
      falta.set(cid, (falta.get(cid) ?? 0) - aplicado);
      porAplicar += Number(p.monto) - aplicado;
    } else porAplicar += Number(p.monto);
  }
  let vencido = 0;
  let proximoVence: string | null = null;
  const pendientes = new Map<number, number>();
  for (const c of compras) {
    const resto = falta.get(c.id) ?? 0;
    const aplicado = Math.min(porAplicar, resto);
    porAplicar -= aplicado;
    const queda = resto - aplicado;
    if (queda <= 0.005) continue;
    pendientes.set(c.id, queda);
    if (c.vence && c.vence < hoy) vencido += queda;
    else if (c.vence && (!proximoVence || c.vence < proximoVence)) proximoVence = c.vence;
  }
  return { compras: totalCompras, pagos: totalPagos, saldo: totalCompras - totalPagos, vencido, proximoVence, pendientes };
}

