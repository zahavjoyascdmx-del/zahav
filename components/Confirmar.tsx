"use client";

import type { ReactNode } from "react";

/** Botón de enviar que pregunta antes de borrar o deshacer algo. */
export function Confirmar({ mensaje, children, className = "btn small secondary", disabled, title }: { mensaje: string; children: ReactNode; className?: string; disabled?: boolean; title?: string }) {
  return (
    <button
      className={className}
      type="submit"
      disabled={disabled}
      title={title}
      onClick={(e) => { if (!window.confirm(mensaje)) e.preventDefault(); }}
    >
      {children}
    </button>
  );
}
