"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function ErrorPagina({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="contenedor pagina centro" style={{ maxWidth: 640, padding: "70px 20px" }}>
      <h1>Algo salió mal</h1>
      <p className="suave">No pudimos cargar esta página. Intenta de nuevo en unos segundos.</p>
      <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap", marginTop: 20 }}>
        <button type="button" className="boton" onClick={reset}>
          Intentar de nuevo
        </button>
        <Link href="/" className="boton claro">
          Ir al inicio
        </Link>
      </div>
    </div>
  );
}
