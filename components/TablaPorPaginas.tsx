"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** Filas por pestaña. Debe coincidir con el nth-child(n+51) de globals.css (vista antes de que cargue el JS). */
const POR_PAGINA = 50;

/**
 * Tabla muy larga → pestañas de páginas ("1–50", "51–100"… y "Todas") dentro de la misma tarjeta.
 * Las filas ya vienen del servidor; solo se esconden (sin pedir datos otra vez). Mientras escribes en
 * BuscarFilas se muestran todas las coincidencias, sin importar la página. Las filas "total" siempre se ven.
 */
export function TablaPorPaginas({ children }: { children: ReactNode }) {
  const caja = useRef<HTMLDivElement>(null);
  const [total, setTotal] = useState(0);
  const [pagina, setPagina] = useState(0); // -1 = todas
  const [buscando, setBuscando] = useState(false);

  useEffect(() => {
    const tabla = caja.current?.querySelector("table");
    const cuerpo = tabla?.tBodies[0];
    if (!tabla || !cuerpo) return;
    const contar = () => setTotal(cuerpo.querySelectorAll(":scope > tr:not(.total)").length);
    contar();
    setBuscando(tabla.hasAttribute("data-buscando"));
    const filas = new MutationObserver(contar);
    filas.observe(cuerpo, { childList: true });
    const busca = new MutationObserver(() => setBuscando(tabla.hasAttribute("data-buscando")));
    busca.observe(tabla, { attributes: true, attributeFilter: ["data-buscando"] });
    return () => { filas.disconnect(); busca.disconnect(); };
  }, []);

  const paginas = Math.ceil(total / POR_PAGINA);
  const activa = paginas > 1 && !buscando;

  useEffect(() => {
    const cuerpo = caja.current?.querySelector("table")?.tBodies[0];
    if (!cuerpo) return;
    const filas = cuerpo.querySelectorAll<HTMLTableRowElement>(":scope > tr:not(.total)");
    filas.forEach((tr, i) => tr.classList.toggle("fuera-pagina", activa && pagina >= 0 && Math.floor(i / POR_PAGINA) !== pagina));
  }, [pagina, total, activa]);

  return (
    <div ref={caja} className={`tabla-paginas ${total ? "lista" : ""}`}>
      {activa && (
        <div className="paginas-barra" role="tablist" aria-label="Páginas de la tabla">
          {Array.from({ length: paginas }, (_, i) => (
            <button key={i} type="button" role="tab" aria-selected={pagina === i} className="pestana" onClick={() => setPagina(i)}>
              {i * POR_PAGINA + 1}–{Math.min(total, (i + 1) * POR_PAGINA)}
            </button>
          ))}
          <button type="button" role="tab" aria-selected={pagina === -1} className="pestana" onClick={() => setPagina(-1)}>
            Todas <span className="cuenta">{total}</span>
          </button>
        </div>
      )}
      {children}
    </div>
  );
}
