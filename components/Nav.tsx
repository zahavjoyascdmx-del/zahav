"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

type Grupo = { titulo: string; links: { href: string; label: string }[] };

/** Menú en 5 grupos (Reclamos va en Ventas). */
export const GRUPOS: Grupo[] = [
  { titulo: "Hoy", links: [{ href: "/", label: "Resumen" }, { href: "/pedido", label: "Qué pedir" }] },
  { titulo: "Ventas", links: [{ href: "/ventas", label: "Ventas ML" }, { href: "/reclamos", label: "Reclamos" }, { href: "/directas", label: "Ventas directas" }, { href: "/tienda", label: "Tienda en línea" }, { href: "/publicaciones", label: "Publicaciones" }, { href: "/precios", label: "Precios y margen" }] },
  { titulo: "Inventario", links: [{ href: "/bodega", label: "Bodega" }, { href: "/compras", label: "Compras de mercancía" }, { href: "/stock", label: "Stock en Full" }, { href: "/ingresos-full", label: "Ingresos a Full" }, { href: "/insumos", label: "Insumos" }, { href: "/productos", label: "Catálogo" }] },
  { titulo: "Dinero", links: [{ href: "/reporte", label: "Reporte mensual" }, { href: "/gastos", label: "Gastos y proveedores" }] },
  { titulo: "Ajustes", links: [{ href: "/config", label: "Configuración" }, { href: "/sync", label: "Sincronización" }] },
];

const activo = (path: string, href: string) => (href === "/" ? path === "/" : path === href || path.startsWith(href + "/"));

/** Barra lateral (computadora): todos los grupos con su título. */
export function Nav() {
  const path = usePathname();
  return (
    <>
      {GRUPOS.map((g) => (
        <div key={g.titulo} className="nav-grupo">
          <div className="nav-titulo">{g.titulo}</div>
          {g.links.map((l) => (
            <Link key={l.href} href={l.href} prefetch={false} className={activo(path, l.href) ? "active" : ""}>{l.label}</Link>
          ))}
        </div>
      ))}
    </>
  );
}

/** Menú del celular: arriba los 5 grupos; abajo las páginas del grupo elegido. */
export function NavCelular() {
  const path = usePathname();
  const actual = GRUPOS.find((g) => g.links.some((l) => activo(path, l.href)))?.titulo ?? "Hoy";
  const [abierto, setAbierto] = useState<string | null>(null);
  const grupo = GRUPOS.find((g) => g.titulo === (abierto ?? actual)) ?? GRUPOS[0];
  return (
    <>
      <nav className="topnav grupos">
        {GRUPOS.map((g) => (
          <button key={g.titulo} type="button" className={g.titulo === grupo.titulo ? "active" : ""} onClick={() => setAbierto(g.titulo)}>{g.titulo}</button>
        ))}
      </nav>
      <nav className="topnav">
        {grupo.links.map((l) => (
          <Link key={l.href} href={l.href} prefetch={false} className={activo(path, l.href) ? "active" : ""} onClick={() => setAbierto(null)}>{l.label}</Link>
        ))}
      </nav>
    </>
  );
}
