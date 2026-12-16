// Tipos que comparten el servidor y el navegador (sin datos privados).

export type Disp = "inmediata" | "fabricacion" | "sobre_pedido" | "agotado";

/** Una pieza en el carrito (se guarda en el navegador; los precios se revisan en el servidor). */
export type Linea = {
  key: string;
  item_id: string;
  vid: number | null;
  talla: string | null;
  cantidad: number;
  nombre: string;
  etiqueta: string;
  foto: string | null;
  precio: number;
  precio_ml: number;
  max: number;
  url: string;
  disp: Disp;
  dias: number | null;
};

export type Revision = {
  key: string;
  ok: boolean;
  nombre?: string;
  etiqueta?: string;
  foto?: string | null;
  precio?: number;
  precio_ml?: number;
  max?: number;
  url?: string;
  disp?: Disp;
  dias?: number | null;
};

export type Direccion = {
  id?: string;
  nombre: string;
  telefono: string;
  calle: string;
  numero_ext: string;
  numero_int?: string | null;
  colonia: string;
  municipio: string;
  estado: string;
  cp: string;
  referencias?: string | null;
  principal?: boolean;
};

export type Cuenta = {
  cliente: { email: string; nombre: string | null; telefono: string | null; acepta_promos: boolean };
  direcciones: (Direccion & { id: string })[];
  pedidos: {
    folio: string;
    token: string;
    estado: string;
    total: number;
    fecha: string;
    guia: string | null;
    paqueteria: string | null;
    rastreo: string | null;
    items: { titulo: string; cantidad: number; imagen: string | null; color: string | null; talla: string | null }[];
  }[];
};

export type Pedido = {
  folio: string;
  token: string;
  estado: "pendiente" | "pagado" | "enviado" | "entregado" | "cancelado" | "reembolsado";
  fecha: string;
  expira: string;
  nombre: string;
  email: string;
  telefono: string;
  direccion: Direccion;
  notas: string | null;
  subtotal: number;
  envio: number;
  total: number;
  ahorro: number;
  pagado_at: string | null;
  mp_estado: string | null;
  mp_detalle: string | null;
  mp_metodo: string | null;
  mp_cuotas: number | null;
  pagar_url: string | null;
  guia: string | null;
  paqueteria: string | null;
  rastreo: string | null;
  enviado_at: string | null;
  entregado_at: string | null;
  items: {
    item_id: string;
    variation_id: number | null;
    titulo: string;
    color: string | null;
    talla: string | null;
    imagen: string | null;
    cantidad: number;
    precio: number;
    precio_ml: number;
    disp: Disp;
    dias: number | null;
  }[];
};

export type Resultado = { ok: boolean; error?: string };

export const ESTADOS_MX = [
  "Aguascalientes",
  "Baja California",
  "Baja California Sur",
  "Campeche",
  "Chiapas",
  "Chihuahua",
  "Ciudad de México",
  "Coahuila",
  "Colima",
  "Durango",
  "Estado de México",
  "Guanajuato",
  "Guerrero",
  "Hidalgo",
  "Jalisco",
  "Michoacán",
  "Morelos",
  "Nayarit",
  "Nuevo León",
  "Oaxaca",
  "Puebla",
  "Querétaro",
  "Quintana Roo",
  "San Luis Potosí",
  "Sinaloa",
  "Sonora",
  "Tabasco",
  "Tamaulipas",
  "Tlaxcala",
  "Veracruz",
  "Yucatán",
  "Zacatecas",
];

/** Lo que muestra una tarjeta del catálogo. */
export type Resumen = {
  clave: string;
  url: string;
  nombre: string;
  categoria: string;
  etiquetas: string[];
  foto: string | null;
  desde: number;
  desdeML: number;
  variosPrecios: boolean;
  disponible: boolean;
  inmediata: boolean;
  vendidos: number;
};
