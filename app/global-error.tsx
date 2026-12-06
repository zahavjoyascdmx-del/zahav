"use client";

import { useEffect } from "react";
import { anotarErrorPantalla } from "@/app/acciones/errores";

/** Error grave (falla incluso el marco de la app). */
export default function GlobalError({ error }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    void anotarErrorPantalla("global", window.location.pathname, error?.message ?? "", error?.digest).catch(() => {});
  }, [error]);
  return (
    <html lang="es">
      <body style={{ fontFamily: "system-ui, sans-serif", background: "#f4f6f4", margin: 0 }}>
        <div style={{ maxWidth: 520, margin: "60px auto", padding: 24, background: "#fff", borderRadius: 12, textAlign: "center" }}>
          <h1 style={{ fontSize: 22 }}>La app tuvo un problema</h1>
          <p style={{ color: "#5b6b61" }}>Vuelve a intentar. Si sigue pasando, espera un minuto y abre la app otra vez.</p>
          <button type="button" onClick={() => window.location.reload()} style={{ background: "#1f3a2e", color: "#fff", border: 0, borderRadius: 8, padding: "10px 16px", fontSize: 16 }}>Volver a intentar</button>
          {error?.digest && <p style={{ color: "#8a978f", fontSize: 12, marginTop: 16 }}>Código para soporte: {error.digest}</p>}
        </div>
      </body>
    </html>
  );
}
