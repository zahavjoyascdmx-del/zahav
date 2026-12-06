const entero = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0, minimumFractionDigits: 0 });
const centavos = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** $2,323 — o $2,060.10 cuando el precio trae centavos (como los de Mercado Libre). */
export function pesos(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  return Number.isInteger(Math.round(v * 100) / 100) ? entero.format(v) : centavos.format(v);
}

export function fecha(iso: string | null | undefined, conHora = false): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Mexico_City",
    day: "numeric",
    month: "long",
    year: "numeric",
    ...(conHora ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(new Date(iso));
}

export function slug(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

export function whatsappUrl(numero: string | null | undefined, texto?: string): string | null {
  const d = String(numero ?? "").replace(/\D/g, "");
  if (d.length < 10) return null;
  const n = d.length === 10 ? `52${d}` : d;
  return `https://wa.me/${n}${texto ? `?text=${encodeURIComponent(texto)}` : ""}`;
}

export function instagramUrl(usuario: string | null | undefined): string | null {
  const u = String(usuario ?? "").trim().replace(/^@/, "");
  return /^[A-Za-z0-9._]{1,30}$/.test(u) ? `https://www.instagram.com/${u}/` : null;
}

/** "1 meses" (así viene de ML) → "1 mes". */
export function garantia(s: string | null | undefined): string | null {
  if (!s) return null;
  return s.replace(/^1\s+meses$/i, "1 mes").replace(/^1\s+días$/i, "1 día").trim();
}

/** Cuántas vendidas, en rangos como Mercado Libre (+100, +500…). */
export function vendidas(n: number): string | null {
  const cortes = [5000, 1000, 500, 100, 50, 25, 10];
  const c = cortes.find((x) => n >= x);
  return c ? `+${c.toLocaleString("es-MX")} vendidas` : null;
}

/** "Calle 12 int. 3, Colonia, Municipio, Estado, CP 01234" */
export function textoDireccion(d: {
  calle: string;
  numero_ext: string;
  numero_int?: string | null;
  colonia: string;
  municipio: string;
  estado: string;
  cp: string;
}): string {
  return [`${d.calle} ${d.numero_ext}${d.numero_int ? ` int. ${d.numero_int}` : ""}`, d.colonia, `${d.municipio}, ${d.estado}`, `CP ${d.cp}`].join(", ");
}
