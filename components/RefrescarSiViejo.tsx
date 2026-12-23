"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

/**
 * Si el Resumen se mostró con datos guardados de hace más de 5 minutos (para abrir al instante), la base ya los está
 * volviendo a pedir en segundo plano: se avisa "Actualizando…" y se recarga la página sola, sin parpadeo ni perder la
 * posición. Si al primer intento todavía no estaban listos (la base en frío tarda hasta ~8 s), se intenta una vez más.
 * Ver lib/panel-inicio.ts.
 */
export function RefrescarSiViejo({ edad }: { edad: number }) {
  const router = useRouter();
  const intentos = useRef(0);
  const viejo = edad > 300;
  useEffect(() => {
    if (!viejo || intentos.current >= 2) return;
    intentos.current += 1;
    const t = setTimeout(() => router.refresh(), 9000);
    return () => clearTimeout(t);
  }, [viejo, edad, router]);
  if (!viejo || intentos.current >= 2) return null;
  return <div className="muted" style={{ fontSize: 12 }}>Actualizando datos…</div>;
}
