"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/", label: "Resumen" },
  { href: "/reporte", label: "Reporte mensual" },
  { href: "/pedido", label: "Qué pedir" },
  { href: "/ventas", label: "Ventas ML" },
  { href: "/directas", label: "Ventas directas" },
  { href: "/tienda", label: "Tienda en línea" },
  { href: "/gastos", label: "Gastos y proveedores" },
  { href: "/stock", label: "Stock en Full" },
  { href: "/bodega", label: "Bodega" },
  { href: "/ingresos-full", label: "Ingresos a Full" },
  { href: "/insumos", label: "Insumos" },
  { href: "/publicaciones", label: "Publicaciones" },
  { href: "/precios", label: "Precios y margen" },
  { href: "/productos", label: "Catálogo" },
  { href: "/sync", label: "Sincronización" },
  { href: "/config", label: "Configuración" },
];

export function Nav() {
  const path = usePathname();
  return (
    <>
      {links.map((l) => {
        const active = l.href === "/" ? path === "/" : path.startsWith(l.href);
        return (
          <Link key={l.href} href={l.href} className={active ? "active" : ""}>
            {l.label}
          </Link>
        );
      })}
    </>
  );
}
