/** Cuándo vale la pena revisar un producto para liquidación. */
export type SugeridaLiq = { stock: number; vendidas: number; dias: number; valor_costo: number; alerta: boolean; pospuesta_hasta: string | null; pct: number; umbral: number };

/** Dinero parado que ya pesa aunque el % vendido pase el umbral: más de $50,000 a costo y más de 180 días de venta. */
export const DINERO_CARO = 50000;
export const DIAS_VENTA_CARO = 180;

/** Días que tardarías en vender el stock de hoy al ritmo del periodo (Infinity si no vendió nada). */
export const diasDeVenta = (s: Pick<SugeridaLiq, "stock" | "vendidas" | "dias">) =>
  Number(s.vendidas) > 0 ? Number(s.stock) / (Number(s.vendidas) / Number(s.dias || 60)) : Number(s.stock) > 0 ? Infinity : 0;

/** Vende muy lento (regla de Configuración) o tiene mucho dinero parado con muchos días de venta. */
export function motivoLiquidar(s: SugeridaLiq, hoy: string): "lento" | "caro" | null {
  if (s.alerta) return "lento";
  if (s.pospuesta_hasta && s.pospuesta_hasta >= hoy) return null;
  if (Number(s.valor_costo) >= DINERO_CARO && diasDeVenta(s) >= DIAS_VENTA_CARO) return "caro";
  return null;
}
