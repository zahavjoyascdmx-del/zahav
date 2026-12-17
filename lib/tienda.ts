// Tipos y etiquetas de la tienda en línea para el ERP (los datos vienen de tienda_admin_resumen).

export type TOrigen = {
  nombre: string; empresa: string; telefono: string; email: string; calle: string; numero: string;
  colonia: string; ciudad: string; estado: string; cp: string; referencias: string;
};

export type TConfig = {
  activa: boolean;
  descuento_pct: number;
  envio_gratis_desde: number;
  envio_costo: number;
  sobre_pedido: boolean;
  sobre_pedido_dias: string;
  inmediata_dias: string;
  pago_horas: number;
  cuotas_max: number;
  excluir_pagos: string[];
  paqueterias: string[];
  paquete: { largo: number; ancho: number; alto: number; peso: number };
  contenido: string;
  asegurar: boolean;
  origen: Partial<TOrigen>;
  correo_avisos: string;
  remitente: string;
  url: string;
  excluir_items: string[];
};

export type TPrueba = { ok: boolean | null; error?: string; aviso?: string };
export type TRegistroDns = {
  registro: string; tipo: string; nombre: string; valor: string; prioridad: number | null; ttl: string | null; estado: string | null;
};
export type TEstado = {
  probado_at?: string;
  mp?: TPrueba & { cuenta?: string; sitio?: string | null; pruebas?: boolean };
  envia?: TPrueba & { ejemplo?: string };
  correo?: TPrueba & { dominio?: string; estado?: string; id?: string | null };
  avisos?: TPrueba;
  precios?: { at: string; publicaciones: number; promociones: number; errores: string[]; actualizadas?: number; renovadas?: number };
  correo_dominio?: { id: string; dominio: string; estado: string | null; registros: TRegistroDns[]; revisado_at: string };
};

export type TItem = {
  id: number; item_id: string; variation_id: number | null; titulo: string; color: string | null; talla: string | null;
  imagen: string | null; cantidad: number; precio: number; precio_ml: number; disponibilidad: string; dias: number | null;
};
export type TEvento = { tipo: string; detalle: Record<string, unknown> | null; fecha: string };
export type TDireccion = {
  nombre?: string; telefono?: string; calle?: string; numero_ext?: string; numero_int?: string; colonia?: string;
  municipio?: string; estado?: string; cp?: string; referencias?: string;
};
export type EstadoPedido = "pendiente" | "pagado" | "enviado" | "entregado" | "cancelado" | "reembolsado";
export type TPedido = {
  id: number; folio: string; token: string; cliente_id: string | null; email: string; nombre: string; telefono: string;
  direccion: TDireccion; estado: EstadoPedido; subtotal: number; envio: number; total: number; ahorro: number; notas: string | null;
  expira: string; mp_pago_id: string | null; mp_estado: string | null; mp_detalle: string | null; mp_metodo: string | null;
  mp_tipo: string | null; mp_cuotas: number | null; mp_monto: number | null; mp_neto: number | null; pagado_at: string | null;
  guia_estado: "pendiente" | "generada" | "error" | "manual" | null; guia_numero: string | null; guia_paqueteria: string | null;
  guia_servicio: string | null; guia_pdf: string | null; guia_rastreo: string | null; guia_costo: number | null;
  guia_error: string | null; guia_intentos: number; correo_cliente_at: string | null; correo_dueno_at: string | null;
  correo_envio_at: string | null; correo_error: string | null; ventas_erp: number[] | null; enviado_at: string | null;
  entregado_at: string | null; cancelado_at: string | null; created_at: string; items: TItem[]; eventos: TEvento[];
};

export type TResumen = {
  config: TConfig;
  secretos: Partial<Record<LlaveId, { fin: string; actualizado: string }>>;
  estado: TEstado | null;
  clientes: number;
  pedidos: TPedido[];
};

export type TCliente = {
  email: string; nombre: string | null; telefono: string | null; promos: boolean; creado: string;
  compras: number; gastado: number; ultima: string | null;
};

export const ESTADOS_PEDIDO: Record<EstadoPedido, { label: string; cls: string }> = {
  pendiente: { label: "Esperando pago", cls: "neutral" },
  pagado: { label: "Pagado · por enviar", cls: "warn" },
  enviado: { label: "Enviado", cls: "ok" },
  entregado: { label: "Entregado", cls: "ok" },
  cancelado: { label: "Cancelado", cls: "bad" },
  reembolsado: { label: "Reembolsado", cls: "bad" },
};

export const ESTADOS_GUIA: Record<string, { label: string; cls: string }> = {
  pendiente: { label: "Generando guía", cls: "neutral" },
  generada: { label: "Guía lista", cls: "ok" },
  error: { label: "Guía con error", cls: "bad" },
  manual: { label: "Guía capturada", cls: "ok" },
};

export const DISPONIBILIDAD: Record<string, string> = {
  inmediata: "En casa",
  fabricacion: "Fabricación",
  sobre_pedido: "Sobre pedido",
  agotado: "Agotado",
};

/** Paqueterías que Envia cotiza en México (clave de Envia, nombre). */
export const PAQUETERIAS: [string, string][] = [
  ["estafeta", "Estafeta"],
  ["fedex", "FedEx"],
  ["dhl", "DHL"],
  ["paquetexpress", "Paquetexpress"],
  ["redpack", "Redpack"],
  ["ups", "UPS"],
];

export const nombrePaqueteria = (id: string | null) => (id ? (PAQUETERIAS.find(([x]) => x === id.toLowerCase())?.[1] ?? id) : "");

const DOMINIO: Record<string, string> = {
  not_started: "sin verificar",
  pending: "verificando",
  verified: "verificado",
  failed: "falló la verificación",
  temporary_failure: "falla temporal",
  "no agregado": "sin dar de alta",
};
/** Estado de un dominio o registro DNS en Resend, en español. */
export const estadoDominio = (s: string | null | undefined) => (s ? (DOMINIO[s] ?? s) : "sin revisar");

export type LlaveId = "mp_access_token" | "envia_token" | "resend_key";

/** Revisa que la llave tenga la forma que da cada servicio (no la valida contra el servicio). */
export function revisarLlave(id: LlaveId, valor: string): string | null {
  if (id === "mp_access_token" && !/^(APP_USR|TEST)-[A-Za-z0-9-]{20,}$/.test(valor)) {
    return "El Access Token de Mercado Pago empieza con APP_USR- (o TEST- si es de pruebas). Revisa que lo copiaste completo.";
  }
  if (id === "resend_key" && !/^re_[A-Za-z0-9_]{10,}$/.test(valor)) {
    return "La API key de Resend empieza con re_. Revisa que la copiaste completa.";
  }
  if (id === "envia_token" && !/^[A-Za-z0-9._-]{20,}$/.test(valor)) {
    return "El token de Envia es una cadena larga de letras y números. Revisa que lo copiaste completo.";
  }
  return null;
}

const METODOS: Record<string, string> = {
  visa: "Visa",
  master: "Mastercard",
  amex: "American Express",
  debvisa: "Visa débito",
  debmaster: "Mastercard débito",
  account_money: "Saldo de Mercado Pago",
  consumer_credits: "Mercado Crédito",
  apple_pay: "Apple Pay",
  google_pay: "Google Pay",
  oxxo: "OXXO",
  spei: "Transferencia SPEI",
  clabe: "Transferencia",
};
const TIPOS: Record<string, string> = {
  credit_card: "crédito",
  debit_card: "débito",
  prepaid_card: "prepago",
  account_money: "saldo",
  digital_currency: "Mercado Crédito",
  digital_wallet: "billetera digital",
  ticket: "efectivo",
  bank_transfer: "transferencia",
  atm: "cajero",
};
export function metodoPago(metodo: string | null, tipo: string | null): string {
  const m = metodo ? (METODOS[metodo] ?? metodo) : "";
  const t = tipo ? (TIPOS[tipo] ?? tipo) : "";
  if (!m) return t;
  return t && !m.toLowerCase().includes(t) && tipo !== "account_money" ? `${m} (${t})` : m;
}

const EVENTOS: Record<string, string> = {
  creado: "Pedido creado",
  pago_approved: "Pago aprobado",
  pago_pending: "Pago pendiente",
  pago_in_process: "Pago en revisión de Mercado Pago",
  pago_in_mediation: "Pago en disputa",
  pago_authorized: "Pago autorizado",
  pago_rejected: "Pago rechazado",
  pago_cancelled: "Pago cancelado",
  pago_refunded: "Pago devuelto",
  pago_charged_back: "Contracargo",
  pago_error: "Error al crear el pago",
  alerta: "Alerta",
  guia: "Guía generada",
  guia_error: "No se pudo generar la guía",
  correo_cliente: "Correo de confirmación al cliente",
  correo_dueno: "Aviso de venta para ti",
  correo_envio: "Correo con la guía al cliente",
  correo_cliente_error: "Falló el correo de confirmación",
  correo_dueno_error: "Falló el aviso de venta",
  correo_envio_error: "Falló el correo de envío",
  erp_enviado: "Marcado como enviado",
  erp_entregado: "Marcado como entregado",
  erp_pagado: "Regresado a por enviar",
  erp_cancelar: "Cancelado desde el ERP",
  erp_reintentar_guia: "Reintento de guía",
  erp_reenviar_correos: "Reenvío de correos",
};
export const nombreEvento = (tipo: string) => EVENTOS[tipo] ?? tipo.replace(/_/g, " ");

export function textoDireccion(d: TDireccion): string[] {
  const num = [d.numero_ext, d.numero_int ? `int. ${d.numero_int}` : ""].filter(Boolean).join(" ");
  return [
    [d.calle, num].filter(Boolean).join(" "),
    d.colonia ? `Col. ${d.colonia}` : "",
    [d.municipio, d.estado].filter(Boolean).join(", "),
    d.cp ? `CP ${d.cp}` : "",
    d.referencias ? `Referencias: ${d.referencias}` : "",
  ].filter(Boolean);
}

/** El mes (AAAA-MM) de una fecha, en hora de Ciudad de México. */
export function mesCdmx(iso: string): string {
  return new Date(new Date(iso).getTime() - 6 * 3600_000).toISOString().slice(0, 7);
}
