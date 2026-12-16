import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { llamar } from "./api";
import { garantia as limpiarGarantia, slug } from "./formato";
import { categoriaDe, type CategoriaId } from "./categorias";
import type { Disp } from "./tipos";

export type { Disp };

type VarML = {
  vid: number | null;
  color: string | null;
  talla: string | null;
  precio_ml: number;
  precio_regular: number | null;
  precio: number;
  disp: Disp;
  dias: number | null;
  max: number;
  fotos: string[] | null;
};
type ItemML = {
  id: string;
  titulo: string;
  familia: string | null;
  nombre: string | null;
  dominio: string | null;
  product_id: number | null;
  vendidos: number | null;
  garantia: string | null;
  fotos: { id: string; url: string }[];
  atributos: { id: string; n: string; v: string }[];
  variantes: VarML[];
};
export type Config = {
  activa: boolean;
  descuento_pct: number;
  envio_gratis_desde: number;
  envio_costo: number;
  sobre_pedido_dias: string;
  inmediata_dias: string;
  cuotas_max: number;
  url: string;
  negocio: { nombre?: string; ciudad?: string; whatsapp?: string; instagram?: string };
  pagos: boolean;
  cuentas: boolean;
};
type CatalogoML = { config: Config; generado: string; items: ItemML[] };

export type Foto = { chica: string; grande: string };

export type Opcion = {
  key: string;
  item_id: string;
  vid: number | null;
  color: string | null;
  talla: string | null;
  etiqueta: string;
  precio: number;
  precio_ml: number;
  disp: Disp;
  dias: number | null;
  max: number;
  /** Índice en producto.fotos de la foto de esta opción. */
  foto: number;
  /** Anillos "a medida": la clienta elige su talla dentro del rango. */
  rango: [number, number] | null;
};

export type Eje = { nombre: string; valores: string[] };

export type Producto = {
  clave: string;
  slug: string;
  url: string;
  nombre: string;
  categoria: CategoriaId;
  etiquetas: string[];
  fotos: Foto[];
  atributos: { n: string; v: string }[];
  garantia: string | null;
  vendidos: number;
  opciones: Opcion[];
  modo: "ejes" | "lista";
  ejes: { color: Eje | null; talla: Eje | null };
  desde: number;
  desdeML: number;
  variosPrecios: boolean;
  disponible: boolean;
  inmediata: boolean;
  items: string[];
};

export type Tienda = {
  config: Config;
  generado: string;
  productos: Producto[];
  porClave: Map<string, Producto>;
  /** Todas las opciones (también las repetidas que no se muestran): para revisar carritos. */
  opcion: (itemId: string, vid: number | null) => { producto: Producto; opcion: Opcion } | null;
};

// ---------------------------------------------------------------- fotos (CDN de Mercado Libre)
const CDN = (process.env.IMG_CDN || "https://http2.mlstatic.com").replace(/\/+$/, "");
const ID_FOTO = /^\d+-[A-Z]{3}\d+_\d+$/;

function foto(id: string, respaldo?: string): Foto | null {
  if (ID_FOTO.test(id)) return { chica: `${CDN}/D_Q_NP_2X_${id}-V.webp`, grande: `${CDN}/D_NQ_NP_2X_${id}-F.webp` };
  if (respaldo && /^https:\/\//.test(respaldo)) return { chica: respaldo, grande: respaldo };
  return null;
}

// ---------------------------------------------------------------- utilidades
const RANGO = /^\s*(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*$/;
const ORDEN_DISP: Record<Disp, number> = { inmediata: 0, fabricacion: 1, sobre_pedido: 2, agotado: 3 };
const ORDEN_COLOR = ["amarillo", "blanco", "rosa", "rosado", "plata", "dorado", "negro"];

const limpio = (s: string | null | undefined) => String(s ?? "").replace(/\s+/g, " ").trim();
const norm = (s: string | null | undefined) =>
  limpio(s)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
const num = (s: string) => {
  const m = s.match(/^\s*(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : Number.NaN;
};
// "Anillo De Compromiso ... Con Zirconia" (así vienen los títulos de ML) → "Anillo de Compromiso ... con Zirconia".
const MENORES = new Set(["a", "al", "con", "de", "del", "e", "el", "en", "la", "las", "los", "o", "para", "por", "sin", "u", "y"]);
const SIGLAS: Record<string, string> = { gia: "GIA", igi: "IGI" };
const bonito = (s: string) =>
  limpio(s)
    .split(" ")
    .map((w, i) => SIGLAS[w.toLowerCase()] ?? (i > 0 && MENORES.has(w.toLowerCase()) ? w.toLowerCase() : w))
    .join(" ");
/** Color o talla tal como se muestra: "18 pulgadas- 46 cm." → "18 pulgadas / 46 cm". Los rangos ("4-9") no cambian. */
const valor = (s: string | null | undefined) => {
  const t = limpio(s);
  return (RANGO.test(t) ? t : t.replace(/\s*-\s+/g, " / ").replace(/\.+$/, "")) || null;
};
const unidades = (s: string) => s.replace(/\s+(cm|mm|gr?|ct)\.?$/i, (_, u: string) => ` ${u.toLowerCase()}`).replace(/\s+Cm\b/g, " cm");

function ordenarValores(vals: string[], tipo: "color" | "talla"): string[] {
  const u = [...new Set(vals)];
  if (tipo === "talla" && u.every((v) => !Number.isNaN(num(v)))) return u.sort((a, b) => num(a) - num(b) || a.localeCompare(b));
  if (tipo === "color") {
    const pos = (v: string) => {
      const i = ORDEN_COLOR.indexOf(norm(v));
      return i < 0 ? 99 : i;
    };
    return u.sort((a, b) => pos(a) - pos(b) || a.localeCompare(b, "es"));
  }
  return u.sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
}

/** Lo que distingue a una publicación dentro de su familia: el título sin el nombre de la familia. */
function sufijo(titulo: string, familia: string | null): string {
  if (!familia) return "";
  const t = limpio(titulo);
  const f = limpio(familia);
  if (!t.toLowerCase().startsWith(f.toLowerCase())) return "";
  return limpio(t.slice(f.length)).replace(/^[-–,·.:;\s]+/, "");
}

function etiquetas(texto: string): string[] {
  const t = norm(texto);
  const r: string[] = [];
  if (/\b10\s?k\b/.test(t)) r.push("Oro 10k");
  if (/\b14\s?k\b/.test(t)) r.push("Oro 14k");
  if (/\b18\s?k\b/.test(t) && !/chapa|enchapad/.test(t)) r.push("Oro 18k");
  if (/\bplata\b/.test(t)) r.push("Plata");
  if (/diamante/.test(t)) r.push("Diamante natural");
  if (/moissanita/.test(t)) r.push("Moissanita");
  if (/zirconia/.test(t)) r.push("Zirconia");
  return r;
}

const ATRIBUTOS_OCULTOS = new Set(["UNITS_PER_PACK", "FILTRABLE_GENDER"]);
function atributosDe(it: ItemML): { n: string; v: string }[] {
  return (it.atributos ?? [])
    .filter((a) => a?.n && a?.v && !ATRIBUTOS_OCULTOS.has(a.id))
    .map((a) => ({
      n: a.n,
      v: a.id === "METAL_PURITY" && /^\d+$/.test(a.v) ? `${a.v} kilates` : a.v.charAt(0).toUpperCase() + a.v.slice(1),
    }));
}

type Cand = { o: Opcion; dedupe: string; sufijo: string; vendidos: number };

function armarProducto(clave: string, items: ItemML[]): { producto: Producto; todas: Opcion[] } | null {
  items.sort((a, b) => (b.vendidos ?? 0) - (a.vendidos ?? 0) || a.id.localeCompare(b.id));
  const base = items[0];
  const familia = base.familia ? limpio(base.nombre) || null : null;
  const nombre = bonito(familia || base.titulo);

  // Fotos: las de cada publicación (sin repetir) y la propia de cada variación.
  const fotos: Foto[] = [];
  const idxFoto = new Map<string, number>();
  const agregarFoto = (id: string, respaldo?: string) => {
    if (idxFoto.has(id)) return idxFoto.get(id)!;
    if (fotos.length >= 16) return -1;
    const f = foto(id, respaldo);
    if (!f) return -1;
    fotos.push(f);
    idxFoto.set(id, fotos.length - 1);
    return fotos.length - 1;
  };
  for (const it of items) for (const f of (it.fotos ?? []).slice(0, 10)) agregarFoto(f.id, f.url);

  const cands: Cand[] = [];
  for (const it of items) {
    const suf = sufijo(it.titulo, familia ? base.nombre : null);
    const fotoItem = it.fotos?.[0] ? agregarFoto(it.fotos[0].id, it.fotos[0].url) : -1;
    for (const v of it.variantes ?? []) {
      const vf = v.fotos?.[0] ? agregarFoto(v.fotos[0]) : -1;
      const m = v.talla?.match(RANGO);
      const o: Opcion = {
        key: `${it.id}:${v.vid ?? 0}`,
        item_id: it.id,
        vid: v.vid ?? null,
        color: valor(v.color),
        talla: valor(v.talla),
        etiqueta: "",
        precio: Number(v.precio),
        precio_ml: Number(v.precio_ml),
        disp: v.disp,
        dias: v.dias ?? null,
        max: Math.max(0, Number(v.max) || 0),
        foto: Math.max(0, vf >= 0 ? vf : fotoItem),
        rango: m ? [Number(m[1]), Number(m[2])] : null,
      };
      if (!(o.precio > 0)) continue;
      const dedupe = v.vid != null && !it.familia ? `v${v.vid}` : suf ? `s:${norm(suf)}` : `ct:${norm(o.color)}|${norm(o.talla)}`;
      cands.push({ o, dedupe, sufijo: suf, vendidos: it.vendidos ?? 0 });
    }
  }
  if (!cands.length) return null;

  // Publicaciones repetidas (misma talla/color): se ofrece la mejor (disponible y más barata).
  const mejor = new Map<string, Cand>();
  for (const c of cands) {
    const a = mejor.get(c.dedupe);
    if (
      !a ||
      ORDEN_DISP[c.o.disp] < ORDEN_DISP[a.o.disp] ||
      (ORDEN_DISP[c.o.disp] === ORDEN_DISP[a.o.disp] && (c.o.precio < a.o.precio || (c.o.precio === a.o.precio && c.vendidos > a.vendidos)))
    ) {
      mejor.set(c.dedupe, c);
    }
  }
  const elegidas = [...mejor.values()];
  const ops = elegidas.map((c) => c.o);

  // ¿Se puede elegir por color y talla (como en ML) o hace falta una lista de opciones?
  const pares = new Set(ops.map((o) => `${norm(o.color)}|${norm(o.talla)}`));
  const ejesOk = ops.every((o) => o.color || o.talla) && pares.size === ops.length;
  let modo: Producto["modo"] = ejesOk ? "ejes" : "lista";
  const ejes: Producto["ejes"] = { color: null, talla: null };
  if (modo === "ejes") {
    const colores = ordenarValores(ops.map((o) => o.color).filter(Boolean) as string[], "color");
    const tallas = ordenarValores(ops.map((o) => o.talla).filter(Boolean) as string[], "talla");
    const largo = (vals: string[]) => vals.length > 0 && vals.every((v) => /\d.*(cm|pulgada|")/i.test(v));
    if (colores.length) ejes.color = { nombre: largo(colores) ? "Largo" : "Color", valores: colores };
    if (tallas.length) ejes.talla = { nombre: largo(tallas) ? "Largo" : "Talla", valores: tallas };
    for (const o of ops) o.etiqueta = [o.color, o.talla && (o.rango ? `talla ${o.rango[0]} a ${o.rango[1]}` : o.talla)].filter(Boolean).join(" · ");
  } else {
    // Etiqueta = lo que dice el título después del nombre del modelo; si todas empiezan igual, se quita.
    let sufs = elegidas.map((c) => unidades(c.sufijo));
    const primeras = new Set(sufs.map((s) => norm(s.split(" ")[0])));
    if (sufs.length > 1 && primeras.size === 1 && sufs.every((s) => s.includes(" "))) sufs = sufs.map((s) => s.slice(s.indexOf(" ") + 1));
    elegidas.forEach((c, i) => {
      c.o.etiqueta = sufs[i] || [c.o.color, c.o.talla].filter(Boolean).join(" · ") || "Única";
    });
    if (new Set(ops.map((o) => norm(o.etiqueta))).size !== ops.length) {
      for (const c of elegidas) c.o.etiqueta = limpio(items.find((i) => i.id === c.o.item_id)?.titulo) || c.o.etiqueta;
    }
    if (ops.length === 1) modo = "ejes";
  }

  // Orden: por talla/largo numérico, luego color.
  const posColor = (o: Opcion) => (ejes.color ? ejes.color.valores.indexOf(o.color ?? "") : 0);
  const posTalla = (o: Opcion) => (ejes.talla ? ejes.talla.valores.indexOf(o.talla ?? "") : 0);
  ops.sort((a, b) =>
    modo === "ejes"
      ? posColor(a) - posColor(b) || posTalla(a) - posTalla(b)
      : (num(a.etiqueta) || 0) - (num(b.etiqueta) || 0) || a.etiqueta.localeCompare(b.etiqueta, "es", { numeric: true })
  );

  const disponibles = ops.filter((o) => o.disp !== "agotado");
  const pool = disponibles.length ? disponibles : ops;
  const barata = pool.reduce((a, b) => (b.precio < a.precio ? b : a));
  const categoria = categoriaDe(nombre, base.dominio);
  const s = slug(nombre) || "joya";
  const producto: Producto = {
    clave,
    slug: s,
    url: `/pieza/${clave}/${s}`,
    nombre,
    categoria,
    etiquetas: etiquetas(`${nombre} ${items.map((i) => i.titulo).join(" ")} ${(base.atributos ?? []).map((a) => a.v).join(" ")}`),
    fotos,
    atributos: atributosDe(base),
    garantia: limpiarGarantia(base.garantia),
    vendidos: items.reduce((n, i) => n + (i.vendidos ?? 0), 0),
    opciones: ops,
    modo,
    ejes,
    desde: barata.precio,
    desdeML: barata.precio_ml,
    variosPrecios: new Set(pool.map((o) => o.precio)).size > 1,
    disponible: disponibles.length > 0,
    inmediata: ops.some((o) => o.disp === "inmediata"),
    items: items.map((i) => i.id),
  };
  return { producto, todas: cands.map((c) => c.o) };
}

export function armar(c: CatalogoML): Tienda {
  const grupos = new Map<string, ItemML[]>();
  for (const it of c.items ?? []) {
    if (!it?.id || !Array.isArray(it.variantes)) continue;
    const k = it.familia ? `f${it.familia}` : it.id.toLowerCase();
    const g = grupos.get(k);
    if (g) g.push(it);
    else grupos.set(k, [it]);
  }
  const productos: Producto[] = [];
  const indice = new Map<string, { producto: Producto; opcion: Opcion }>();
  for (const [clave, items] of grupos) {
    const r = armarProducto(clave, items);
    if (!r) continue;
    productos.push(r.producto);
    for (const o of r.todas) indice.set(o.key, { producto: r.producto, opcion: o });
  }
  // Más vendidas primero; las agotadas al final.
  productos.sort((a, b) => Number(b.disponible) - Number(a.disponible) || b.vendidos - a.vendidos || a.nombre.localeCompare(b.nombre, "es"));
  return {
    config: c.config,
    generado: c.generado,
    productos,
    porClave: new Map(productos.map((p) => [p.clave, p])),
    opcion: (itemId, vid) => indice.get(`${itemId}:${vid ?? 0}`) ?? null,
  };
}

// ---------------------------------------------------------------- datos (con caché de 5 minutos)
const catalogoML = unstable_cache(
  async (): Promise<CatalogoML> => {
    const c = await llamar<CatalogoML>("catalogo");
    if (!c || !Array.isArray(c.items) || !c.config) throw new Error("catálogo inválido");
    return c;
  },
  ["catalogo-v2"],
  { revalidate: 300, tags: ["catalogo"] }
);

export const tienda = cache(async (): Promise<Tienda> => armar(await catalogoML()));

const descripcionesML = unstable_cache(
  async (ids: string[]): Promise<Record<string, string>> => {
    const r = await llamar<Record<string, string>>("descripciones", { items: ids.slice(0, 30) });
    return r && typeof r === "object" && !("error" in r) ? r : {};
  },
  ["descripciones-v1"],
  { revalidate: 3600, tags: ["catalogo"] }
);

export async function descripcion(p: Producto): Promise<string | null> {
  try {
    const d = await descripcionesML(p.items.slice(0, 30));
    for (const id of p.items) if (d[id]?.trim()) return d[id].trim();
  } catch (e) {
    console.error("descripciones:", e);
  }
  return null;
}

export function resumen(p: Producto): import("./tipos").Resumen {
  return {
    clave: p.clave,
    url: p.url,
    nombre: p.nombre,
    categoria: p.categoria,
    etiquetas: p.etiquetas,
    foto: p.fotos[0]?.chica ?? null,
    desde: p.desde,
    desdeML: p.desdeML,
    variosPrecios: p.variosPrecios,
    disponible: p.disponible,
    inmediata: p.inmediata,
    vendidos: p.vendidos,
  };
}
