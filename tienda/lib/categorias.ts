export type CategoriaId = "anillos" | "argollas" | "aretes" | "collares" | "pulseras" | "otros";

export const CATEGORIAS: { id: CategoriaId; nombre: string; corto: string; texto: string }[] = [
  {
    id: "anillos",
    nombre: "Anillos de compromiso",
    corto: "Anillos",
    texto: "Anillos de compromiso, solitarios y churumbelas en oro 10k y 14k, con zirconia o diamante natural.",
  },
  {
    id: "argollas",
    nombre: "Argollas de matrimonio",
    corto: "Argollas",
    texto: "Argollas de matrimonio en oro 10k y 14k, lisas y diamantadas, en todas las tallas.",
  },
  { id: "aretes", nombre: "Aretes", corto: "Aretes", texto: "Aretes de moissanita, broqueles y sets para todos los días." },
  { id: "collares", nombre: "Collares y dijes", corto: "Collares", texto: "Collares de moissanita, cadenas y dijes." },
  { id: "pulseras", nombre: "Pulseras", corto: "Pulseras", texto: "Pulseras tenis, cadenas cubanas y pulseras de oro." },
  { id: "otros", nombre: "Más joyas", corto: "Más", texto: "Otras piezas de nuestra colección." },
];

export const categoria = (id: string) => CATEGORIAS.find((c) => c.id === id) ?? null;

export function categoriaDe(titulo: string, dominio: string | null): CategoriaId {
  const t = titulo
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
  const d = dominio ?? "";
  if (/\bargolla/.test(t) || d === "MLM-WEDDING_BANDS") return "argollas";
  if (/\b(anillo|churumbela|solitario)/.test(t) || d === "MLM-RINGS") return "anillos";
  if (/\b(arete|broquel|piercing|arracada)/.test(t) || d === "MLM-EARRINGS" || d === "MLM-PIERCINGS") return "aretes";
  if (/\b(pulsera|tobillera|brazalete)/.test(t) || d === "MLM-BRACELETS_AND_ANKLE_BRACELETS" || d === "MLM-ANKLETS") return "pulseras";
  if (/\b(collar|cadena|dije|gargantilla|colgante)/.test(t) || ["MLM-NECKLACES", "MLM-PENDANTS", "MLM-CHARMS"].includes(d)) return "collares";
  return "otros";
}
