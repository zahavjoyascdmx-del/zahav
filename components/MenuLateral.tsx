"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { GRUPOS } from "@/components/Nav";

/** Página actual para la barra del celular ("Ventas ML", "Stock en Full"…); en subpáginas, la de su sección. */
function tituloDe(path: string) {
  let mejor = { largo: -1, label: "" };
  for (const g of GRUPOS) for (const l of g.links) {
    const coincide = l.href === "/" ? path === "/" : path === l.href || path.startsWith(l.href + "/");
    if (coincide && l.href.length > mejor.largo) mejor = { largo: l.href.length, label: l.label };
  }
  return mejor.label;
}

/**
 * Estructura del ERP. Computadora: menú fijo a la izquierda (igual que siempre).
 * Celular: el mismo menú vive escondido a la izquierda y se abre con el botón ☰ de la barra de arriba.
 * Se cierra al elegir una página, tocando fuera, con la ✕, deslizando a la izquierda o con Esc.
 */
export function MenuLateral({ lateral, marca, children }: { lateral: ReactNode; marca: ReactNode; children: ReactNode }) {
  const path = usePathname();
  const [abierto, setAbierto] = useState(false);
  const boton = useRef<HTMLButtonElement>(null);
  const cerrarBtn = useRef<HTMLButtonElement>(null);
  const toque = useRef<{ x: number; y: number } | null>(null);

  const devolverFoco = useRef(false);

  const cerrar = useCallback((foco = true) => {
    devolverFoco.current = foco;
    setAbierto(false);
  }, []);

  // Al cerrar, el teclado regresa al botón ☰ (una vez que la página ya no está bloqueada).
  useEffect(() => {
    if (!abierto && devolverFoco.current) {
      devolverFoco.current = false;
      boton.current?.focus({ preventScroll: true });
    }
  }, [abierto]);

  // Cambió la página (atrás/adelante del navegador, un aviso con enlace…): el menú no se queda abierto.
  useEffect(() => { setAbierto(false); }, [path]);

  useEffect(() => {
    if (!abierto) return;
    cerrarBtn.current?.focus({ preventScroll: true });
    const raiz = document.documentElement;
    raiz.classList.add("menu-abierto"); // la página de atrás no se mueve mientras el menú está abierto
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") cerrar(); };
    // Si la pantalla crece a tamaño computadora con el menú abierto, se cierra solo.
    const ancho = window.matchMedia("(min-width: 701px)");
    const cambioAncho = () => { if (ancho.matches) cerrar(false); };
    window.addEventListener("keydown", tecla);
    ancho.addEventListener("change", cambioAncho);
    return () => {
      raiz.classList.remove("menu-abierto");
      window.removeEventListener("keydown", tecla);
      ancho.removeEventListener("change", cambioAncho);
    };
  }, [abierto, cerrar]);

  return (
    <div className="shell">
      <aside
        id="menu-lateral"
        className={`side${abierto ? " abierta" : ""}`}
        aria-label="Menú"
        // Elegir cualquier página cierra el menú al instante, sin esperar a que cargue la siguiente.
        onClickCapture={(e) => { if ((e.target as HTMLElement).closest("a")) cerrar(false); }}
        onTouchStart={(e) => { const t = e.touches[0]; toque.current = { x: t.clientX, y: t.clientY }; }}
        onTouchEnd={(e) => {
          const ini = toque.current; toque.current = null;
          if (!ini || !abierto) return;
          const t = e.changedTouches[0];
          const dx = t.clientX - ini.x, dy = t.clientY - ini.y;
          if (dx < -60 && Math.abs(dx) > Math.abs(dy) * 1.5) cerrar();
        }}
      >
        <button ref={cerrarBtn} type="button" className="menu-cerrar" aria-label="Cerrar menú" onClick={() => cerrar()}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
        </button>
        {lateral}
      </aside>
      <div className={`menu-velo${abierto ? " visible" : ""}`} aria-hidden="true" onClick={() => cerrar()} />
      {/* Con el menú abierto, la página de atrás no se puede tocar ni enfocar con el teclado. */}
      <div className="content" inert={abierto}>
        <header className="topbar">
          <div className="topbar-row">
            <button
              ref={boton}
              type="button"
              className="menu-boton"
              aria-label="Abrir menú"
              aria-controls="menu-lateral"
              aria-expanded={abierto}
              onClick={() => setAbierto(true)}
            >
              <span /><span /><span />
            </button>
            <div className="topbar-marca">{marca}</div>
            <div className="topbar-titulo">{tituloDe(path)}</div>
          </div>
        </header>
        <main className="main">{children}</main>
      </div>
    </div>
  );
}
