"use client";

import { useEffect } from "react";
import { anotarErrorPantalla } from "@/app/acciones/errores";

/** Pantalla amigable cuando algo falla al cargar o guardar. "Volver a intentar" recarga la página completa
 *  (sirve también cuando la app se actualizó mientras la tenías abierta). */
export default function ErrorErp({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
    void anotarErrorPantalla("pantalla", window.location.pathname, error?.message ?? "", error?.digest).catch(() => {});
  }, [error]);
  return (
    <div className="card" style={{ maxWidth: 560, margin: "40px auto", textAlign: "center" }}>
      <h1 style={{ marginBottom: 8 }}>Algo no salió bien</h1>
      <p className="muted" style={{ marginBottom: 16 }}>
        No se pudo cargar o guardar esta información. Normalmente se arregla volviendo a intentar.
        Si estabas guardando algo, revisa si quedó antes de capturarlo otra vez.
      </p>
      <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
        <button className="btn" type="button" onClick={() => window.location.reload()}>Volver a intentar</button>
        <a className="btn secondary" href="/">Ir al Resumen</a>
      </div>
      {error?.digest && <p className="muted" style={{ marginTop: 16, fontSize: 12 }}>Código para soporte: {error.digest}</p>}
    </div>
  );
}
