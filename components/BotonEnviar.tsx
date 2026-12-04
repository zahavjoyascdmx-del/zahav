"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

/** Botón de enviar que dice "Guardando…" y se apaga mientras el formulario se envía (evita doble toque). */
export function BotonEnviar({ children, pendiente = "Guardando…", className = "btn", disabled, confirmar }: { children: ReactNode; pendiente?: string; className?: string; disabled?: boolean; confirmar?: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      className={className}
      type="submit"
      disabled={pending || disabled}
      aria-busy={pending}
      onClick={(e) => { if (confirmar && !window.confirm(confirmar)) e.preventDefault(); }}
    >
      {pending ? pendiente : children}
    </button>
  );
}
