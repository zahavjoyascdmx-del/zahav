import type { Metadata } from "next";
import { redirect } from "next/navigation";
import MiCuenta from "@/components/MiCuenta";
import { llamar } from "@/lib/api";
import { sesion } from "@/lib/sesion";
import type { Cuenta } from "@/lib/tipos";

export const metadata: Metadata = { title: "Mi cuenta", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function PaginaCuenta() {
  const s = await sesion();
  if (!s) redirect("/entrar?volver=/cuenta");
  const c = await llamar<Cuenta | null>("cuenta", { sesion: s }).catch(() => undefined);
  if (c === null) redirect("/entrar?volver=/cuenta");
  if (!c?.cliente)
    return (
      <div className="contenedor pagina" style={{ maxWidth: 720 }}>
        <h1>Mi cuenta</h1>
        <div className="aviso alerta">No pudimos cargar tu cuenta en este momento. Recarga la página en unos segundos.</div>
      </div>
    );
  return (
    <div className="contenedor pagina">
      <MiCuenta cuenta={{ ...c, direcciones: c.direcciones ?? [], pedidos: c.pedidos ?? [] }} />
    </div>
  );
}
