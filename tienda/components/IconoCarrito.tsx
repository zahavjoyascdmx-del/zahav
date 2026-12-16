"use client";

import Link from "next/link";
import { piezas, useCarrito } from "@/lib/carrito";
import { IconoBolsa } from "./Iconos";

export default function IconoCarrito() {
  const n = piezas(useCarrito());
  return (
    <Link href="/carrito" className="icono" aria-label={n ? `Carrito, ${n} pieza${n === 1 ? "" : "s"}` : "Carrito"}>
      <IconoBolsa />
      {n > 0 && <span className="burbuja">{n > 99 ? "99+" : n}</span>}
    </Link>
  );
}
