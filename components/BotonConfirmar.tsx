"use client";

/** Botón de envío que pide confirmación antes de mandar el formulario (en iPhone sale el aviso nativo). */
export function BotonConfirmar({ mensaje, children, className = "btn", style }: {
  mensaje: string; children: React.ReactNode; className?: string; style?: React.CSSProperties;
}) {
  return (
    <button
      type="submit"
      className={className}
      style={style}
      onClick={(e) => { if (!window.confirm(mensaje)) e.preventDefault(); }}
    >
      {children}
    </button>
  );
}
