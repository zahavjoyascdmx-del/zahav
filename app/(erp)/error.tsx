"use client";

import { useEffect } from "react";

/** Pantalla amigable cuando algo falla al cargar o guardar (en vez de la pantalla genérica de error). */
export default function ErrorErp({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const m = (error?.message ?? "").toLowerCase();
  const sesion = m.includes("row-level") || m.includes("jwt") || m.includes("autorizado") || m.includes("sesión") || m.includes("permission");
  return (
    <div className="card" style={{ maxWidth: 560, margin: "40px auto", textAlign: "center" }}>
      <h1 style={{ marginBottom: 8 }}>Algo no salió bien</h1>
      <p className="muted" style={{ marginBottom: 16 }}>
        {sesion
          ? "Parece que tu sesión se venció. Cierra sesión, vuelve a entrar y repite lo que estabas haciendo."
          : "No se pudo cargar o guardar esta información. Normalmente se arregla intentando otra vez. Si sigue pasando, cierra sesión y vuelve a entrar."}
      </p>
      <div style={{ display: "flex", gap: 10, justifyContent: "center", flexWrap: "wrap" }}>
        <button className="btn" type="button" onClick={() => reset()}>Volver a intentar</button>
        <a className="btn secondary" href="/salir">Cerrar sesión y volver a entrar</a>
      </div>
      {error?.digest && <p className="muted" style={{ marginTop: 16, fontSize: 12 }}>Código para soporte: {error.digest}</p>}
    </div>
  );
}
