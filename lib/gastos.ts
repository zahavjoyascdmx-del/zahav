export const CATEGORIAS: Record<string, string> = {
  diamantes: "Diamantes y piedras",
  empaque: "Empaque y cajas",
  envios: "Envíos y mensajería",
  sueldos: "Sueldos y comisiones",
  renta: "Renta y servicios",
  publicidad: "Publicidad",
  software: "Software y suscripciones",
  bancos: "Comisiones bancarias",
  impuestos: "Impuestos y contabilidad",
  herramienta: "Herramienta y taller",
  otro: "Otro",
};
export const categoriaLabel = (k: string) => CATEGORIAS[k] ?? k;

export type Gasto = { id: number; mes: string; fecha: string | null; categoria: string; concepto: string; monto: number; metodo: string | null; nota: string | null };
export type Proveedor = { id: number; nombre: string; contacto: string | null; telefono: string | null; notas: string | null; activo: boolean };
export type Movimiento = {
  id: number; proveedor_id: number; tipo: "compra" | "pago"; fecha: string; concepto: string | null; monto: number;
  vence: string | null; metodo: string | null; nota: string | null;
  gramos?: number | null; kilates?: string | null; forma_pago?: "contado" | "credito" | null;
  estado_recepcion?: EstadoRecepcion | null; compra_id?: number | null;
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
  for (const m of delMes) {
    if (!m.gramos || !m.kilates) continue;
    const k = `${m.proveedor}__${m.kilates}`;
    const g = grupos.get(k) ?? { proveedor: m.proveedor ?? "", kilates: m.kilates, precio: 0, gramos: 0, monto: 0, compras: 0 };
    g.gramos += Number(m.gramos); g.monto += Number(m.monto); g.compras += 1;
    g.precio = g.monto / g.gramos;
    grupos.set(k, g);
  }
  const sinDatos = delMes.filter((m) => (!m.gramos || !m.kilates) && proveedoresOro.has(m.proveedor ?? ""));
  return { sugeridos: [...grupos.values()], sinDatos };
}
export type EstadoCuenta = {
  compras: number; pagos: number; saldo: number; vencido: number; proximoVence: string | null;
  /** Lo que falta pagar de cada compra, aplicando los pagos a las compras más antiguas primero. */
  pendientes: Map<number, number>;
};

/** Saldo con un proveedor: compras − pagos. Los pagos liquidan primero las compras más antiguas (PEPS). */
export function estadoCuenta(movs: Movimiento[], hoy: string): EstadoCuenta {
  const compras = movs.filter((m) => m.tipo === "compra").sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id);
  const totalCompras = compras.reduce((a, m) => a + Number(m.monto), 0);
  const totalPagos = movs.filter((m) => m.tipo === "pago").reduce((a, m) => a + Number(m.monto), 0);
  let porAplicar = totalPagos;
  let vencido = 0;
  let proximoVence: string | null = null;
  const pendientes = new Map<number, number>();
  for (const c of compras) {
    const aplicado = Math.min(porAplicar, Number(c.monto));
    porAplicar -= aplicado;
    const falta = Number(c.monto) - aplicado;
    if (falta <= 0.005) continue;
    pendientes.set(c.id, falta);
    if (c.vence && c.vence < hoy) vencido += falta;
    else if (c.vence && (!proximoVence || c.vence < proximoVence)) proximoVence = c.vence;
  }
  return { compras: totalCompras, pagos: totalPagos, saldo: totalCompras - totalPagos, vencido, proximoVence, pendientes };
}
