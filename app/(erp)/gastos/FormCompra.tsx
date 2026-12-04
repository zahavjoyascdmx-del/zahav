import { METODOS } from "@/lib/directas";
import type { Proveedor } from "@/lib/gastos";
import { agregarMovimiento } from "./actions";

/** Formulario de compra a proveedor con todos sus datos. Si no se pasa proveedorId, se elige de la lista. */
export function FormCompra({ proveedores, proveedorId, hoy, volver }: { proveedores?: Proveedor[]; proveedorId?: number; hoy: string; volver: string }) {
  return (
    <form action={agregarMovimiento} className="form-grid">
      <input type="hidden" name="tipo" value="compra" />
      <input type="hidden" name="volver" value={volver} />
      {proveedorId ? <input type="hidden" name="proveedor_id" value={proveedorId} /> : (
        <label>Proveedor<select name="proveedor_id" required defaultValue="">
          <option value="" disabled>— Elige —</option>
          {(proveedores ?? []).filter((p) => p.activo).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select></label>
      )}
      <label>Fecha<input type="date" name="fecha" defaultValue={hoy} max={hoy} required /></label>
      <label>Monto total<input name="monto" type="number" inputMode="decimal" step="0.01" min="0.01" required placeholder="0" /></label>
      <label>Gramos de oro<input name="gramos" type="number" inputMode="decimal" step="0.01" min="0" placeholder="Ej. 110.5" /></label>
      <label>Kilataje<select name="kilates" defaultValue="10k">
        <option value="10k">10k</option>
        <option value="14k">14k</option>
        <option value="otro">Otro (escríbelo)</option>
        <option value="">No es oro (bisutería, piedras…)</option>
      </select></label>
      <label>Si es otro kilataje<input name="kilates_otro" placeholder="Ej. 18k" /></label>
      <label>¿Cómo se pagó?<select name="forma_pago" defaultValue="credito">
        <option value="credito">A crédito (lo debo)</option>
        <option value="contado">Pagada al comprar (contado)</option>
      </select></label>
      <label>Vence (si es a crédito)<input type="date" name="vence" /></label>
      <label>Método (si es de contado)<select name="metodo" defaultValue="transferencia">{METODOS.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
      <label className="wide">Qué se compró<input name="concepto" placeholder="Ej. argollas 10k 4 mm, nota 1234" /></label>
      <label className="wide">Nota<input name="nota" placeholder="Opcional" /></label>
      <label className="wide" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><input type="checkbox" name="no_bodega" /> No entra a bodega (piedras, servicio, saldo inicial…)</label>
      <div style={{ gridColumn: "1 / -1" }}>
        <button className="btn" type="submit">Registrar compra</button>
        <span className="muted" style={{ marginLeft: 10 }}>Queda “pendiente de recibir” hasta que registres su llegada a bodega.</span>
      </div>
    </form>
  );
}

/** Formulario de pago/abono a proveedor. */
export function FormPago({ proveedores, proveedorId, hoy, volver, sugerido }: { proveedores?: Proveedor[]; proveedorId?: number; hoy: string; volver: string; sugerido?: number }) {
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
      <label>Fecha<input type="date" name="fecha" defaultValue={hoy} max={hoy} required /></label>
      <label>Monto<input name="monto" type="number" inputMode="decimal" step="0.01" min="0.01" required placeholder={sugerido && sugerido > 0 ? String(Math.round(sugerido * 100) / 100) : "0"} /></label>
      <label>Método<select name="metodo" defaultValue="transferencia">{METODOS.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
      <label>Concepto<input name="concepto" placeholder="Abono, liquidación…" /></label>
      <label className="wide">Nota<input name="nota" placeholder="Opcional" /></label>
      <div style={{ gridColumn: "1 / -1" }}><button className="btn" type="submit">Registrar pago</button></div>
    </form>
  );
}
