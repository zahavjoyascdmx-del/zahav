import type { Metadata } from "next";
import { notFound } from "next/navigation";
import PaginaCatalogo from "@/components/PaginaCatalogo";
import { CATEGORIAS, categoria } from "@/lib/categorias";

export const revalidate = 300;
export const dynamicParams = false;

export function generateStaticParams() {
  return CATEGORIAS.map((c) => ({ categoria: c.id }));
}

export async function generateMetadata({ params }: { params: Promise<{ categoria: string }> }): Promise<Metadata> {
  const c = categoria((await params).categoria);
  if (!c) return {};
  return { title: c.nombre, description: c.texto, alternates: { canonical: `/joyas/${c.id}` } };
}

export default async function Categoria({ params }: { params: Promise<{ categoria: string }> }) {
  const c = categoria((await params).categoria);
  if (!c) notFound();
  return <PaginaCatalogo cat={c.id} />;
}
