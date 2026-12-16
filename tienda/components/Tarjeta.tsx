import Link from "next/link";
import { pesos } from "@/lib/formato";
import type { Resumen } from "@/lib/tipos";

export default function Tarjeta({ p, prioridad = false }: { p: Resumen; prioridad?: boolean }) {
  return (
    <Link href={p.url} className="tarjeta">
      <div className="img">
        {p.foto && (
          <img src={p.foto} alt={p.nombre} width={400} height={400} loading={prioridad ? "eager" : "lazy"} decoding="async" referrerPolicy="no-referrer" />
        )}
        {!p.disponible ? (
          <span className="sello agotado">Agotado</span>
        ) : p.inmediata ? (
          <span className="sello ok">Envío inmediato</span>
        ) : null}
      </div>
      <div className="nombre">{p.nombre}</div>
      <div>
        <div className="precio">
          {p.variosPrecios && <small>Desde</small>}
          {pesos(p.desde)}
        </div>
        {p.desdeML > p.desde && (
          <div className="ml">
            En Mercado Libre <span className="tachado">{pesos(p.desdeML)}</span>
          </div>
        )}
      </div>
    </Link>
  );
}
