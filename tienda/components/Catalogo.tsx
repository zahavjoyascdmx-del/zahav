"use client";

import { useMemo, useState } from "react";
import type { Resumen } from "@/lib/tipos";
import { IconoBuscar } from "./Iconos";
import Tarjeta from "./Tarjeta";

type Orden = "populares" | "menor" | "mayor";
const sinAcentos = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

export default function Catalogo({ productos, filtros }: { productos: Resumen[]; filtros: string[] }) {
  const [q, setQ] = useState("");
  const [orden, setOrden] = useState<Orden>("populares");
  const [filtro, setFiltro] = useState<string | null>(null);
  const [inmediato, setInmediato] = useState(false);

  const lista = useMemo(() => {
    const palabras = sinAcentos(q).split(/\s+/).filter(Boolean);
    const r = productos.filter((p) => {
      if (filtro && !p.etiquetas.includes(filtro)) return false;
      if (inmediato && !p.inmediata) return false;
      if (!palabras.length) return true;
      const texto = sinAcentos(`${p.nombre} ${p.etiquetas.join(" ")} ${p.categoria}`);
      return palabras.every((w) => texto.includes(w));
    });
    if (orden === "menor") r.sort((a, b) => Number(b.disponible) - Number(a.disponible) || a.desde - b.desde);
    if (orden === "mayor") r.sort((a, b) => Number(b.disponible) - Number(a.disponible) || b.desde - a.desde);
    return r;
  }, [productos, q, orden, filtro, inmediato]);

  return (
    <>
      <div className="filtros">
        <label className="buscador">
          <span className="sr">Buscar</span>
          <IconoBuscar />
          <input type="search" placeholder="Buscar: oro 14k, moissanita, talla…" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <select className="orden" value={orden} onChange={(e) => setOrden(e.target.value as Orden)} aria-label="Ordenar">
          <option value="populares">Más vendidas</option>
          <option value="menor">Menor precio</option>
          <option value="mayor">Mayor precio</option>
        </select>
        <div className="chips">
          <button type="button" className="chip" aria-pressed={inmediato} onClick={() => setInmediato(!inmediato)}>
            Envío inmediato
          </button>
          {filtros.map((f) => (
            <button key={f} type="button" className="chip" aria-pressed={filtro === f} onClick={() => setFiltro(filtro === f ? null : f)}>
              {f}
            </button>
          ))}
        </div>
      </div>
      {lista.length ? (
        <div className="rejilla-productos">
          {lista.map((p, i) => (
            <Tarjeta key={p.clave} p={p} prioridad={i < 4} />
          ))}
        </div>
      ) : (
        <div className="vacio">
          <p>No encontramos piezas con esa búsqueda.</p>
          <button
            type="button"
            className="boton claro chico"
            onClick={() => {
              setQ("");
              setFiltro(null);
              setInmediato(false);
            }}
          >
            Ver todas
          </button>
        </div>
      )}
    </>
  );
}
