"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { Linea, Revision } from "./tipos";

// El carrito vive en el navegador del cliente (localStorage). Los precios se vuelven a revisar
// en el servidor antes de cobrar, así que aquí solo se guarda lo necesario para mostrarlo.
const CLAVE = "zj_carrito_v1";
const VACIO: Linea[] = [];
let memoria: Linea[] | null = null;
const oyentes = new Set<() => void>();

const valida = (l: unknown): l is Linea => {
  const x = l as Linea;
  return !!x && typeof x.key === "string" && typeof x.item_id === "string" && typeof x.cantidad === "number" && typeof x.precio === "number";
};

function leer(): Linea[] {
  if (memoria) return memoria;
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE) || "[]");
    memoria = Array.isArray(v) ? v.filter(valida).slice(0, 30) : [];
  } catch {
    memoria = [];
  }
  return memoria;
}

function escribir(l: Linea[]) {
  memoria = l;
  try {
    localStorage.setItem(CLAVE, JSON.stringify(l));
  } catch {
    /* modo privado: el carrito dura mientras la pestaña esté abierta */
  }
  oyentes.forEach((f) => f());
}

function suscribir(f: () => void) {
  oyentes.add(f);
  const otraPestana = (e: StorageEvent) => {
    if (e.key === CLAVE) {
      memoria = null;
      f();
    }
  };
  window.addEventListener("storage", otraPestana);
  return () => {
    oyentes.delete(f);
    window.removeEventListener("storage", otraPestana);
  };
}

/** Lo que hay hoy en el carrito (solo en el navegador). */
export function leerCarrito(): Linea[] {
  return leer();
}

export function useCarrito(): Linea[] {
  return useSyncExternalStore(suscribir, leer, () => VACIO);
}

/** true después de montar en el navegador (para no mostrar "carrito vacío" mientras se lee). */
export function useMontado(): boolean {
  const [m, setM] = useState(false);
  useEffect(() => setM(true), []);
  return m;
}

export const carrito = {
  agregar(l: Linea) {
    const actual = leer();
    const i = actual.findIndex((x) => x.key === l.key);
    if (i >= 0) {
      const n = [...actual];
      n[i] = { ...l, cantidad: Math.min(l.max || 20, n[i].cantidad + l.cantidad) };
      escribir(n);
    } else {
      escribir([...actual, { ...l, cantidad: Math.min(l.max || 20, l.cantidad) }].slice(-30));
    }
  },
  cantidad(key: string, cantidad: number) {
    escribir(leer().map((x) => (x.key === key ? { ...x, cantidad: Math.max(1, Math.min(x.max || 20, cantidad)) } : x)));
  },
  quitar(key: string) {
    escribir(leer().filter((x) => x.key !== key));
  },
  vaciar() {
    escribir([]);
  },
  /** Aplica la revisión del servidor (precio y disponibilidad de hoy). Regresa qué cambió. */
  actualizar(revs: Revision[]): string[] {
    const cambios: string[] = [];
    const porKey = new Map(revs.map((r) => [r.key, r]));
    const n = leer().map((x) => {
      const r = porKey.get(x.key);
      if (!r) return x;
      if (!r.ok) {
        cambios.push(`${x.nombre}${x.etiqueta ? ` (${x.etiqueta})` : ""} ya no está disponible.`);
        return { ...x, max: 0, disp: "agotado" as const };
      }
      if (r.precio !== undefined && r.precio !== x.precio) {
        cambios.push(`${x.nombre}: el precio cambió a $${r.precio.toLocaleString("es-MX")}.`);
      }
      const max = r.max ?? x.max;
      if (x.cantidad > max && max > 0) cambios.push(`${x.nombre}: solo hay ${max} disponible(s).`);
      return {
        ...x,
        nombre: r.nombre ?? x.nombre,
        etiqueta: r.etiqueta ?? x.etiqueta,
        foto: r.foto ?? x.foto,
        precio: r.precio ?? x.precio,
        precio_ml: r.precio_ml ?? x.precio_ml,
        max,
        url: r.url ?? x.url,
        disp: r.disp ?? x.disp,
        dias: r.dias ?? x.dias,
        cantidad: max > 0 ? Math.min(x.cantidad, max) : x.cantidad,
      };
    });
    escribir(n);
    return cambios;
  },
};

export const vendibles = (l: Linea[]) => l.filter((x) => x.disp !== "agotado" && x.max > 0);
export const subtotal = (l: Linea[]) => vendibles(l).reduce((s, x) => s + x.precio * x.cantidad, 0);
export const piezas = (l: Linea[]) => l.reduce((s, x) => s + x.cantidad, 0);
