"use client";

import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export type Pestana = {
  /** Clave corta y única en la página; se usa en la dirección (#clave) para volver a la misma pestaña. */
  clave: string;
  titulo: string;
  /** Número a un lado del título (filas, avisos…). */
  cuenta?: number | string;
  /** Pinta la cuenta en rojo: hay algo por atender en esa pestaña. */
  alerta?: boolean;
  /** Si es null/false la pestaña no aparece (secciones que solo existen a veces). */
  contenido: ReactNode;
};

/**
 * Pestañas dentro de la página para secciones con tablas largas.
 * - Todo el contenido llega ya pintado del servidor: cambiar de pestaña no vuelve a pedir datos (es instantáneo).
 * - Las pestañas ocultas solo se esconden (hidden): lo que ya escribiste en un formulario no se pierde.
 * - Respeta los enlaces con # (p. ej. /stock#publicidad): abre la pestaña que contiene ese elemento.
 */
export function Pestanas({ pestanas, inicial }: { pestanas: Pestana[]; inicial?: string }) {
  const visibles = pestanas.filter((p) => p.contenido != null && p.contenido !== false);
  const base = useId();
  const [activa, setActiva] = useState(() => (visibles.some((p) => p.clave === inicial) ? inicial! : visibles[0]?.clave));
  const barra = useRef<HTMLDivElement>(null);
  const paneles = useRef<Record<string, HTMLDivElement | null>>({});
  const irA = useRef<HTMLElement | null>(null);
  const claves = visibles.map((p) => p.clave).join("|");

  // Abre la pestaña que corresponde al # de la dirección (la propia pestaña o un elemento adentro de ella).
  const seguirHash = useCallback(() => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id) return;
    const directa = claves.split("|").find((c) => c === id);
    if (directa) { setActiva(directa); return; }
    const el = document.getElementById(id);
    if (!el) return;
    for (const [clave, panel] of Object.entries(paneles.current)) {
      if (panel?.contains(el)) {
        irA.current = el;
        setActiva(clave);
        return;
      }
    }
  }, [claves]);

  useEffect(() => {
    seguirHash();
    window.addEventListener("hashchange", seguirHash);
    return () => window.removeEventListener("hashchange", seguirHash);
  }, [seguirHash]);

  // Ya con la pestaña visible, baja hasta el elemento del # (antes estaba oculto y el navegador no pudo).
  useEffect(() => {
    if (irA.current) { irA.current.scrollIntoView({ block: "start" }); irA.current = null; }
  }, [activa]);

  if (visibles.length === 0) return null;
  if (visibles.length === 1) return <>{visibles[0].contenido}</>;

  const elegir = (clave: string, foco = false) => {
    setActiva(clave);
    history.replaceState(null, "", `${location.pathname}${location.search}#${clave}`);
    if (foco) barra.current?.querySelector<HTMLButtonElement>(`[data-clave="${clave}"]`)?.focus();
    // Si la barra quedó pegada arriba, regresa al inicio de las pestañas para ver la tabla desde su primera fila.
    const top = barra.current?.parentElement?.getBoundingClientRect().top ?? 0;
    if (top < 0) barra.current?.parentElement?.scrollIntoView({ block: "start" });
  };

  const teclas = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = visibles.findIndex((p) => p.clave === activa);
    const ir = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? visibles.length - 1 : null;
    if (ir == null) return;
    e.preventDefault();
    elegir(visibles[(ir + visibles.length) % visibles.length].clave, true);
  };

  return (
    <div className="pestanas">
      <div ref={barra} className="pestanas-barra" role="tablist" aria-label="Secciones de la página" onKeyDown={teclas}>
        {visibles.map((p) => (
          <button
            key={p.clave}
            type="button"
            role="tab"
            data-clave={p.clave}
            id={`${base}-t-${p.clave}`}
            aria-controls={`${base}-p-${p.clave}`}
            aria-selected={p.clave === activa}
            tabIndex={p.clave === activa ? 0 : -1}
            className="pestana"
            onClick={() => elegir(p.clave)}
          >
            {p.titulo}
            {p.cuenta != null && p.cuenta !== "" && <span className={`cuenta ${p.alerta ? "alerta" : ""}`}>{p.cuenta}</span>}
          </button>
        ))}
      </div>
      {visibles.map((p) => (
        <div
          key={p.clave}
          ref={(el) => { paneles.current[p.clave] = el; }}
          id={`${base}-p-${p.clave}`}
          role="tabpanel"
          aria-labelledby={`${base}-t-${p.clave}`}
          className="pestana-panel"
          hidden={p.clave !== activa}
        >
          {p.contenido}
        </div>
      ))}
    </div>
  );
}
