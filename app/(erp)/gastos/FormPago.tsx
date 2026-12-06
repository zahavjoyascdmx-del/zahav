"use client";

import { useState } from "react";
import { METODOS } from "@/lib/directas";
import { BotonEnviar } from "@/components/BotonEnviar";
import { agregarMovimiento } from "./actions";
import type { ProvForm } from "./FormCompra";

const pesos = (v: number) => v.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 2 });

/** Pago o abono a proveedor. Con botones rápidos: igual que el último abono, lo vencido, liquidar. */
export function FormPago({ proveedores, proveedorId, hoy, volver, rapidos = [], metodo = "transferencia" }: {
  proveedores?: ProvForm[]; proveedorId?: number; hoy: string; volver: string; rapidos?: { label: string; monto: number }[]; metodo?: string;
}) {
  const [monto, setMonto] = useState("");
  return (
    <form action={agregarMovimiento} className="form-grid">
      <input type="hidden" name="tipo" value="pago" />
      <input type="hidden" name="volver" value={volver} />
      {proveedorId ? <input type="hidden" name="proveedor_id" value={proveedorId} /> : (
        <label>Proveedor<select name="proveedor_id" required defaultValue="">
          <option value="" disabled>— Elige —</option>
          {(proveedores ?? []).filter((p) => p.activo).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select></label>
      )}
      {rapidos.length > 0 && (
        <div className="chips" style={{ gridColumn: "1 / -1" }}>
          {rapidos.filter((r) => r.monto > 0).map((r) => (
            <button key={r.label} type="button" className={`chip ${Number(monto) === Math.round(r.monto * 100) / 100 ? "active" : ""}`} onClick={() => setMonto(String(Math.round(r.monto * 100) / 100))}>{r.label} {pesos(r.monto)}</button>
          ))}
        </div>
      )}
      <label>Monto<input name="monto" inputMode="decimal" required placeholder="0" value={monto} onChange={(e) => setMonto(e.target.value)} /></label>
      <label>Fecha<input type="date" name="fecha" defaultValue={hoy} max={hoy} required /></label>
      <label>Método<select name="metodo" defaultValue={metodo}>{METODOS.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
      <details style={{ gridColumn: "1 / -1" }}>
        <summary className="muted" style={{ cursor: "pointer" }}>Más datos</summary>
        <div className="form-grid" style={{ marginTop: 8 }}>
          <label>Concepto<input name="concepto" placeholder="Abono, liquidación…" /></label>
          <label className="wide">Nota<input name="nota" placeholder="Opcional" /></label>
        </div>
      </details>
      <div style={{ gridColumn: "1 / -1" }}><BotonEnviar disabled={!(Number(monto) > 0)}>Registrar pago</BotonEnviar></div>
    </form>
  );
}
