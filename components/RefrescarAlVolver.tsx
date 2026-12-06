"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

/**
 * En la app instalada (iPhone) la página se queda abierta en segundo plano: al volver a ella se recargan los datos,
 * como máximo una vez por minuto.
 */
export function RefrescarAlVolver() {
  const router = useRouter();
  const ultimo = useRef(Date.now());
  useEffect(() => {
    const refrescar = () => {
      if (document.visibilityState !== "visible" || Date.now() - ultimo.current < 60_000) return;
      ultimo.current = Date.now();
      router.refresh();
    };
    document.addEventListener("visibilitychange", refrescar);
    window.addEventListener("focus", refrescar);
    window.addEventListener("pageshow", refrescar);
    return () => {
      document.removeEventListener("visibilitychange", refrescar);
      window.removeEventListener("focus", refrescar);
      window.removeEventListener("pageshow", refrescar);
    };
  }, [router]);
  return null;
}
