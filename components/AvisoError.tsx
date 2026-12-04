"use client";

import { useSearchParams } from "next/navigation";

/**
 * Muestra arriba de cualquier página el mensaje de ?error=... que dejan las acciones al fallar
 * (ej. "Tu sesión se venció..."). Los códigos cortos sin espacios (ej. ?error=monto) los muestra cada página.
 */
export function AvisoError() {
  const error = useSearchParams().get("error");
  if (!error || !error.includes(" ")) return null;
  const sesion = error.toLowerCase().includes("sesión");
  return (
    <p className="error" role="alert" style={{ marginBottom: 14 }}>
      ⚠ {error}
      {sesion && <> <a href="/salir" style={{ textDecoration: "underline", fontWeight: 600 }}>Cerrar sesión y volver a entrar</a></>}
    </p>
  );
}
