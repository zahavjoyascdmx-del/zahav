"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

/**
 * Si el Resumen se mostró con datos guardados de hace más de 5 minutos (para abrir al instante), la base ya los está
 * volviendo a pedir en segundo plano: unos segundos después se recarga la página una sola vez con los datos nuevos,
 * sin parpadeo ni perder la posición. Ver lib/panel-inicio.ts.
 */
export function RefrescarSiViejo({ edad }: { edad: number }) {
  const router = useRouter();
  const hecho = useRef(false);
  useEffect(() => {
    if (edad <= 300 || hecho.current) return;
    hecho.current = true;
    const t = setTimeout(() => router.refresh(), 5000);
    return () => clearTimeout(t);
  }, [edad, router]);
  return null;
}
