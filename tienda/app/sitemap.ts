import type { MetadataRoute } from "next";
import { tienda } from "@/lib/catalogo";
import { CATEGORIAS } from "@/lib/categorias";
import { urlSitio } from "@/lib/sitio";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = urlSitio();
  const t = await tienda().catch(() => null);
  const productos = t?.productos ?? [];
  return [
    { url: `${base}/`, changeFrequency: "daily", priority: 1 },
    { url: `${base}/joyas`, changeFrequency: "daily", priority: 0.9 },
    ...CATEGORIAS.filter((c) => productos.some((p) => p.categoria === c.id)).map((c) => ({
      url: `${base}/joyas/${c.id}`,
      changeFrequency: "daily" as const,
      priority: 0.8,
    })),
    ...productos.map((p) => ({
      url: `${base}${p.url}`,
      changeFrequency: "daily" as const,
      priority: 0.7,
      images: p.fotos.slice(0, 3).map((f) => f.grande),
    })),
    { url: `${base}/terminos`, changeFrequency: "monthly", priority: 0.2 },
    { url: `${base}/aviso-de-privacidad`, changeFrequency: "monthly", priority: 0.2 },
  ];
}
