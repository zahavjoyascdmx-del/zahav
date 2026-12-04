"use client";

import { useState } from "react";
import { METODOS } from "@/lib/directas";
import { BotonEnviar } from "@/components/BotonEnviar";
import { agregarMovimiento, completarCompra } from "./actions";

export type ProvForm = { id: number; nombre: string; activo: boolean; vendeOro: boolean; plazo_dias: number | null };
type Fila = { kilates: string; otro: string; gramos: string; monto: string };

const n = (v: string) => Number(String(v).replace(/[^0-9.]/g, "")) || 0;
const pesos = (v: number) => v.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 2 });
const sumarDias = (iso: string, d: number) => { const x = new Date(iso + "T12:00:00"); x.setDate(x.getDate() + d); return x.toISOString().slice(0, 10); };

/** Renglones de oro por kilataje (10k / 14k / otro) con gramos y monto; el total se calcula solo. */
export function RenglonesOro({ filas, setFilas }: { filas: Fila[]; setFilas: (f: Fila[]) => void }) {
  const cambiar = (i: number, k: keyof Fila, v: string) => setFilas(filas.map((f, j) => (j === i ? { ...f, [k]: v } : f)));
  return (
    <div style={{ gridColumn: "1 / -1", display: "flex", flexDirection: "column", gap: 8 }}>
      {filas.map((f, i) => {
        const precio = n(f.gramos) > 0 && n(f.monto) > 0 ? n(f.monto) / n(f.gramos) : 0;
        return (
          <div key={i} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "flex", flexDirection: "column", fontSize: 12 }}>Kilataje
              <select value={f.kilates} onChange={(e) => cambiar(i, "kilates", e.target.value)}>
                <option value="10k">10k</option><option value="14k">14k</option><option value="otro">Otro</option>
              </select>
            </label>
            {f.kilates === "otro" && <label style={{ display: "flex", flexDirection: "column", fontSize: 12 }}>¿Cuál?<input value={f.otro} onChange={(e) => cambiar(i, "otro", e.target.value)} placeholder="18k" style={{ width: 70 }} /></label>}
            <label style={{ display: "flex", flexDirection: "column", fontSize: 12 }}>Gramos<input inputMode="decimal" value={f.gramos} onChange={(e) => cambiar(i, "gramos", e.target.value)} placeholder="0" style={{ width: 90 }} /></label>
            <label style={{ display: "flex", flexDirection: "column", fontSize: 12 }}>Monto $<input inputMode="decimal" value={f.monto} onChange={(e) => cambiar(i, "monto", e.target.value)} placeholder="0" style={{ width: 120 }} /></label>
            {precio > 0 && <span className="muted" style={{ fontSize: 12, paddingBottom: 10 }}>{pesos(precio)}/g</span>}
            {filas.length > 1 && <button type="button" className="btn small secondary" onClick={() => setFilas(filas.filter((_, j) => j !== i))}>Quitar</button>}
          </div>
        );
      })}
      <div><button type="button" className="btn small secondary" onClick={() => setFilas([...filas, { kilates: filas.some((f) => f.kilates === "10k") ? "14k" : "10k", otro: "", gramos: "", monto: "" }])}>+ otro kilataje</button></div>
    </div>
  );
}

const renglonesJson = (filas: Fila[], noOro: number) => JSON.stringify([
  ...filas.filter((f) => n(f.monto) > 0 || n(f.gramos) > 0).map((f) => ({ tipo: "oro", kilates: f.kilates === "otro" ? f.otro.trim() || "otro" : f.kilates, gramos: n(f.gramos) || null, monto: n(f.monto) })),
  ...(noOro > 0 ? [{ tipo: "otro", monto: noOro, descripcion: "Piedra u otros (no es oro)" }] : []),
]);

/** Registrar compra: muestra solo lo que aplica según el proveedor y lo que pagaste hoy. */
export function FormCompra({ proveedores, proveedorId, hoy, volver }: { proveedores: ProvForm[]; proveedorId?: number; hoy: string; volver: string }) {
  const [prov, setProv] = useState<number | "">(proveedorId ?? "");
  const p = proveedores.find((x) => x.id === prov);
  const vendeOro = p?.vendeOro ?? true;
  const [fecha, setFecha] = useState(hoy);
  const [filas, setFilas] = useState<Fila[]>([{ kilates: "10k", otro: "", gramos: "", monto: "" }]);
  const [noOro, setNoOro] = useState("");
  const [monto, setMonto] = useState("");
  const [usd, setUsd] = useState(false);
  const [montoUsd, setMontoUsd] = useState("");
  const [tc, setTc] = useState("");
  const [pagado, setPagado] = useState<"nada" | "todo" | "parte">("nada");
  const [parte, setParte] = useState("");
  const [vence, setVence] = useState<string | null>(null);
  const total = vendeOro ? filas.reduce((a, f) => a + n(f.monto), 0) + n(noOro) : usd ? Math.round(n(montoUsd) * n(tc) * 100) / 100 : n(monto);
  const pagaHoy = pagado === "todo" ? total : pagado === "parte" ? Math.min(n(parte), total) : 0;
  const queda = total - pagaHoy;
  const venceDefault = p?.plazo_dias ? sumarDias(fecha, p.plazo_dias) : "";

  return (
    <form action={agregarMovimiento} className="form-grid">
      <input type="hidden" name="tipo" value="compra" />
      <input type="hidden" name="volver" value={volver} />
      <input type="hidden" name="monto" value={total || ""} />
      <input type="hidden" name="pagado" value={pagado} />
      <input type="hidden" name="monto_pagado" value={pagaHoy || ""} />
      {vendeOro && <input type="hidden" name="renglones" value={renglonesJson(filas, n(noOro))} />}
      {!vendeOro && usd && <><input type="hidden" name="usd" value={montoUsd} /><input type="hidden" name="tipo_cambio" value={tc} /></>}
      {proveedorId ? <input type="hidden" name="proveedor_id" value={proveedorId} /> : (
        <label>Proveedor<select name="proveedor_id" required value={prov} onChange={(e) => setProv(e.target.value ? Number(e.target.value) : "")}>
          <option value="" disabled>— Elige —</option>
          {proveedores.filter((x) => x.activo).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
        </select></label>
      )}
      <label>Fecha<input type="date" name="fecha" value={fecha} max={hoy} required onChange={(e) => setFecha(e.target.value)} /></label>

      {vendeOro ? (
        <>
          <div style={{ gridColumn: "1 / -1", fontSize: 12, color: "var(--ink-soft)" }}>Oro de la compra (un renglón por kilataje)</div>
          <RenglonesOro filas={filas} setFilas={setFilas} />
          <label>Piedra u otros (no es oro) $<input inputMode="decimal" value={noOro} onChange={(e) => setNoOro(e.target.value)} placeholder="0" /></label>
        </>
      ) : (
        <>
          {usd ? (
            <>
              <label>Monto en dólares<input inputMode="decimal" value={montoUsd} onChange={(e) => setMontoUsd(e.target.value)} required placeholder="0" /></label>
              <label>Tipo de cambio<input inputMode="decimal" value={tc} onChange={(e) => setTc(e.target.value)} required placeholder="18.20" /></label>
            </>
          ) : (
            <label>Monto total $<input inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} required placeholder="0" /></label>
          )}
          <label>Piezas (opcional)<input name="piezas" inputMode="numeric" placeholder="Ej. 100" /></label>
          <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><input type="checkbox" checked={usd} onChange={(e) => setUsd(e.target.checked)} /> Compra en dólares</label>
        </>
      )}
      <div style={{ gridColumn: "1 / -1", fontWeight: 700 }}>Total: {pesos(total)}{usd && !vendeOro && total ? " (después lo corriges con lo que cobró el banco)" : ""}</div>

      <div style={{ gridColumn: "1 / -1" }}>
        <div style={{ fontSize: 12, color: "var(--ink-soft)", marginBottom: 4 }}>¿Cuánto pagaste hoy?</div>
        <div className="chips">
          {([["nada", "Nada, todo a crédito"], ["todo", "Todo, de contado"], ["parte", "Una parte"]] as const).map(([k, l]) => (
            <button key={k} type="button" className={`chip ${pagado === k ? "active" : ""}`} onClick={() => setPagado(k)}>{l}</button>
          ))}
        </div>
      </div>
      {pagado === "parte" && <label>¿Cuánto pagaste? $<input inputMode="decimal" value={parte} onChange={(e) => setParte(e.target.value)} required placeholder="0" /></label>}
      {pagaHoy > 0 && <label>Método<select name="metodo" defaultValue="transferencia">{METODOS.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>}
      {queda > 0.005 && (
        <label>Vence (queda {pesos(queda)})<input type="date" name="vence" value={vence ?? venceDefault} onChange={(e) => setVence(e.target.value)} /></label>
      )}

      <details style={{ gridColumn: "1 / -1" }}>
        <summary className="muted" style={{ cursor: "pointer" }}>Más datos (qué se compró, nota, no entra a bodega)</summary>
        <div className="form-grid" style={{ marginTop: 8 }}>
          <label className="wide">Qué se compró<input name="concepto" placeholder="Ej. argollas 10k 4 mm, nota 1234" /></label>
          <label className="wide">Nota<input name="nota" placeholder="Opcional" /></label>
          <label className="wide" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><input type="checkbox" name="no_bodega" /> No entra a bodega (piedras, servicio, saldo inicial…)</label>
        </div>
      </details>
      <div style={{ gridColumn: "1 / -1" }}>
        <BotonEnviar disabled={!(total > 0) || (!proveedorId && prov === "")}>Registrar compra</BotonEnviar>
        <span className="muted" style={{ marginLeft: 10 }}>{total > 0 ? (pagaHoy > 0 && queda > 0.005 ? `Pagas ${pesos(pagaHoy)} hoy y quedan ${pesos(queda)} a crédito.` : pagaHoy > 0 ? "Queda pagada." : "Todo queda a crédito.") : ""} Queda “pendiente de recibir” hasta que registres su llegada.</span>
      </div>
    </form>
  );
}

/** Completar datos de una compra vieja: renglones de oro por kilataje. No cambia el monto. */
export function CompletarRenglones({ id, proveedorId, volver, monto, gramosPropuestos, kilates }: { id: number; proveedorId: number; volver: string; monto: number; gramosPropuestos: number | null; kilates: string | null }) {
  const [filas, setFilas] = useState<Fila[]>([{ kilates: kilates && ["10k", "14k"].includes(kilates) ? kilates : "10k", otro: "", gramos: gramosPropuestos ? String(gramosPropuestos) : "", monto: String(monto) }]);
  const [noOro, setNoOro] = useState("");
  const suma = filas.reduce((a, f) => a + n(f.monto), 0) + n(noOro);
  return (
    <form action={completarCompra} className="form-grid" style={{ marginTop: 8 }}>
      <input type="hidden" name="id" value={id} /><input type="hidden" name="proveedor_id" value={proveedorId} /><input type="hidden" name="volver" value={volver} />
      <input type="hidden" name="renglones" value={renglonesJson(filas, n(noOro))} />
      <RenglonesOro filas={filas} setFilas={setFilas} />
      <label>Piedra u otros $<input inputMode="decimal" value={noOro} onChange={(e) => setNoOro(e.target.value)} placeholder="0" /></label>
      <div style={{ gridColumn: "1 / -1" }} className={Math.abs(suma - monto) > 1 ? "error" : "muted"}>
        Suma de renglones {pesos(suma)} · monto de la compra {pesos(monto)}{Math.abs(suma - monto) > 1 ? " — deben coincidir" : " ✓"}
        {gramosPropuestos ? ` · ${gramosPropuestos} g tomados de lo que escribiste; si mezcla 10k y 14k, sepáralo en dos renglones.` : ""}
      </div>
      <div style={{ gridColumn: "1 / -1" }}><BotonEnviar className="btn small" disabled={Math.abs(suma - monto) > 1}>Guardar datos</BotonEnviar></div>
    </form>
  );
}
