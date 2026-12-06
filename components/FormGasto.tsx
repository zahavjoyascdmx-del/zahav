"use client";

import { useState } from "react";
import { METODOS } from "@/lib/directas";
import { AVISO_CATEGORIA, CATEGORIAS } from "@/lib/gastos";
import { BotonEnviar } from "@/components/BotonEnviar";
import { agregarGasto } from "@/app/(erp)/gastos/actions";

export type Atajo = { concepto: string; categoria: string; monto?: number };

/**
 * El único "+ Gasto" de la app (Gastos y Reporte). Monto, atajos con los conceptos frecuentes y los de cada mes
 * (eligen la categoría solos), fecha de hoy y el último método usado.
 */
export function FormGasto({ hoy, volver, atajos, ultimaCategoria, ultimoMetodo }: { hoy: string; volver: string; atajos: Atajo[]; ultimaCategoria: string; ultimoMetodo: string }) {
  const [concepto, setConcepto] = useState("");
  const [categoria, setCategoria] = useState(CATEGORIAS[ultimaCategoria] ? ultimaCategoria : "otro");
  const [monto, setMonto] = useState("");
  return (
    <form action={agregarGasto} className="form-grid">
      <input type="hidden" name="volver" value={volver} />
      <label>Monto $<input name="monto" inputMode="decimal" required placeholder="0" value={monto} onChange={(e) => setMonto(e.target.value)} autoFocus /></label>
      <label className="wide">Concepto<input name="concepto" required placeholder="Ej. sueldo de la semana" value={concepto} onChange={(e) => setConcepto(e.target.value)} /></label>
      {atajos.length > 0 && (
        <div className="chips" style={{ gridColumn: "1 / -1" }}>
          {atajos.slice(0, 10).map((a) => (
            <button key={a.concepto} type="button" className={`chip ${concepto === a.concepto ? "active" : ""}`}
              onClick={() => { setConcepto(a.concepto); setCategoria(CATEGORIAS[a.categoria] ? a.categoria : "otro"); if (a.monto && !monto) setMonto(String(a.monto)); }}>{a.concepto}</button>
          ))}
        </div>
      )}
      <label>Categoría<select name="categoria" value={categoria} onChange={(e) => setCategoria(e.target.value)}>{Object.entries(CATEGORIAS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      {AVISO_CATEGORIA[categoria] && <p className="notice" style={{ gridColumn: "1 / -1", margin: 0 }}>{AVISO_CATEGORIA[categoria]}</p>}
      <details style={{ gridColumn: "1 / -1" }}>
        <summary className="muted" style={{ cursor: "pointer" }}>Fecha, método y nota</summary>
        <div className="form-grid" style={{ marginTop: 8 }}>
          <label>Fecha<input type="date" name="fecha" defaultValue={hoy} max={hoy} required /></label>
          <label>Método<select name="metodo" defaultValue={ultimoMetodo}>{METODOS.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
          <label className="wide">Nota<input name="nota" placeholder="Opcional" /></label>
        </div>
      </details>
      <p className="muted" style={{ gridColumn: "1 / -1", margin: 0 }}>Cajas y empaque no van aquí: ya se restan por pieza vendida (Insumos). Piedras y mercancía van como compra a proveedor.</p>
      <div style={{ gridColumn: "1 / -1" }}><BotonEnviar>Agregar gasto</BotonEnviar></div>
    </form>
  );
}
