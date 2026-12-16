import "server-only";
import { tienda, type Config } from "./catalogo";

/** URL pública de la tienda (dominio propio en producción). */
export function urlSitio(): string {
  const env = process.env.SITIO_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  return (env || "http://localhost:3100").replace(/\/+$/, "");
}

export const CONFIG_RESPALDO: Config = {
  activa: true,
  descuento_pct: 5,
  envio_gratis_desde: 299,
  envio_costo: 99,
  sobre_pedido_dias: "5 a 8 días hábiles",
  inmediata_dias: "1 a 2 días hábiles",
  cuotas_max: 12,
  url: "",
  negocio: { nombre: "ZAHAV", ciudad: "Ciudad de México" },
  pagos: false,
  cuentas: false,
};

/** Configuración pública (descuento, envío, contacto). Si la función no responde, valores por omisión. */
export async function config(): Promise<Config> {
  try {
    return (await tienda()).config;
  } catch {
    return CONFIG_RESPALDO;
  }
}

export const NOMBRE = "ZAHAV Joyas";
