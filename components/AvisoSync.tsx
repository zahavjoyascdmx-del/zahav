import { MENSAJE_SYNC, type ResultadoSync } from "@/lib/esperar-sync";

/** Aviso del resultado de un botón de sincronizar (?sync=ok|partial|error|proceso). */
export function AvisoSync({ r }: { r?: string }) {
  const m = r ? MENSAJE_SYNC[r as ResultadoSync] : undefined;
  if (!m) return null;
  return (
    <p className="notice" style={{ marginBottom: 14, ...(m.bien ? { background: "var(--calm-bg)", color: "var(--calm)" } : {}) }}>{m.texto}</p>
  );
}
