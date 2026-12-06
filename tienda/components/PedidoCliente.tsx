"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { pagarPedido } from "@/app/acciones";
import { carrito, leerCarrito } from "@/lib/carrito";
import { IconoCandado } from "./Iconos";

/** Botón para pagar un pedido pendiente (abre Mercado Pago). */
export function BotonPagar({ token, url, texto = "Pagar ahora" }: { token: string; url: string | null; texto?: string }) {
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function ir() {
    setCargando(true);
    setError(null);
    if (url) {
      window.location.assign(url);
      return;
    }
    const r = await pagarPedido(token).catch(() => ({ ok: false, error: "No pudimos conectar. Intenta de nuevo.", pagar_url: undefined }));
    if (r.ok && r.pagar_url) window.location.assign(r.pagar_url);
    else {
      setCargando(false);
      setError(r.error || "No pudimos abrir Mercado Pago. Intenta de nuevo.");
    }
  }
  return (
    <div>
      <button type="button" className={`boton${cargando ? " cargando" : ""}`} onClick={ir} disabled={cargando}>
        <IconoCandado width={18} height={18} /> {cargando ? "Abriendo Mercado Pago…" : texto}
      </button>
      {error && (
        <div className="aviso error chico" role="alert" style={{ marginTop: 10 }}>
          {error}
        </div>
      )}
    </div>
  );
}

/** Mientras Mercado Pago confirma el pago, vuelve a consultar el pedido cada pocos segundos. */
export function Refrescar({ cada = 5000, veces = 12 }: { cada?: number; veces?: number }) {
  const router = useRouter();
  useEffect(() => {
    let n = 0;
    const t = setInterval(() => {
      n += 1;
      if (n > veces) clearInterval(t);
      else router.refresh();
    }, cada);
    return () => clearInterval(t);
  }, [router, cada, veces]);
  return null;
}

/** Ya pagado: saca del carrito las piezas de este pedido. */
export function VaciarCarrito({ piezas }: { piezas: { item_id: string; vid: number | null }[] }) {
  useEffect(() => {
    const quitar = new Set(piezas.map((p) => `${p.item_id}:${p.vid ?? 0}`));
    for (const l of leerCarrito()) if (quitar.has(`${l.item_id}:${l.vid ?? 0}`)) carrito.quitar(l.key);
  }, [piezas]);
  return null;
}
