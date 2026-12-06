import type { Metadata } from "next";
import Carrito from "@/components/Carrito";
import { config } from "@/lib/sitio";

export const metadata: Metadata = { title: "Tu carrito", robots: { index: false, follow: true } };

export default async function PaginaCarrito() {
  const cfg = await config();
  return (
    <div className="contenedor pagina">
      <h1>Tu carrito</h1>
      <Carrito cfg={{ envio_gratis_desde: cfg.envio_gratis_desde, envio_costo: cfg.envio_costo }} />
    </div>
  );
}
