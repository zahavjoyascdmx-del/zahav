import Link from "next/link";
import { Confirmar } from "@/components/Confirmar";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { addDays, fechaCorta, mxn, num, todayCdmx } from "@/lib/format";
import { whatsappUrl } from "@/lib/directas";
import { mesSiguiente, nombreMes } from "@/lib/reporte";
import { estadoCuenta, estadoRecepcion, gramosEnTexto, RECEPCION, type Movimiento, type Proveedor } from "@/lib/gastos";
import { actualizarProveedor, borrarMovimiento, completarCompra, eliminarProveedor } from "../../actions";
import { FormCompra, FormPago } from "../../FormCompra";

export const dynamic = "force-dynamic";

const OK: Record<string, string> = {
  guardado: "Datos del proveedor guardados.",
  compra: "Compra registrada a crédito: se sumó a la deuda. Cuando llegue la mercancía, registra su llegada.",
  compra_contado: "Compra de contado registrada (con su pago). Cuando llegue la mercancía, registra su llegada.",
  pago: "Pago registrado: se restó de la deuda.",
  datos: "Datos de la compra guardados.",
  estado: "Estado de la compra actualizado.",
};
const ERR: Record<string, string> = { monto: "Captura un monto mayor a cero.", duplicado: "Ya existe otro proveedor con ese nombre." };

export default async function ProveedorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { id } = await params;
  const { ok, error } = await searchParams;
  const supabase = await createClient();
  const [provRes, movRes] = await Promise.all([
    supabase.from("proveedores").select("*").eq("id", Number(id)).maybeSingle(),
    supabase.from("proveedor_movimientos").select("*").eq("proveedor_id", Number(id)).order("fecha").order("id"),
  ]);
  if (!provRes.data) notFound();
  const p = provRes.data as Proveedor;
  const movs = (movRes.data ?? []) as Movimiento[];
  const hoy = todayCdmx();
  const mes = hoy.slice(0, 8) + "01";
  const e = estadoCuenta(movs, hoy);
  const compraIds = movs.filter((m) => m.tipo === "compra").map((m) => m.id);
  const recRes = compraIds.length
    ? await supabase.from("stock_movements").select("ref,qty").in("ref", compraIds.map((c) => `compra:${c}`))
    : { data: [] };
  const piezas = new Map<number, number>();
  for (const r of (recRes.data ?? []) as { ref: string; qty: number }[]) {
    const cid = Number(r.ref.slice(7));
    piezas.set(cid, (piezas.get(cid) ?? 0) + Number(r.qty));
  }

  const delMes = movs.filter((m) => m.fecha >= mes && m.fecha < mesSiguiente(mes));
  const comprasMes = delMes.filter((m) => m.tipo === "compra").reduce((a, m) => a + Number(m.monto), 0);
  const pagosMes = delMes.filter((m) => m.tipo === "pago").reduce((a, m) => a + Number(m.monto), 0);
  const en15 = addDays(hoy, 15);
  const venceProntoLista = movs.filter((m) => m.tipo === "compra" && (e.pendientes.get(m.id) ?? 0) > 0 && m.vence && m.vence >= hoy && m.vence <= en15);
  const venceProximo = venceProntoLista.reduce((a, m) => a + (e.pendientes.get(m.id) ?? 0), 0);
  const porRecibir = movs.filter((m) => { const s = estadoRecepcion(m); return s === "pendiente" || s === "parcial"; });

  // Estado de cuenta con saldo acumulado; se muestra del más reciente al más antiguo.
  let acumulado = 0;
  const filas = movs.map((m) => {
    acumulado += m.tipo === "compra" ? Number(m.monto) : -Number(m.monto);
    return { m, saldo: acumulado };
  }).reverse();
  const volver = `/gastos/proveedor/${p.id}`;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="muted"><Link href="/gastos#proveedores">← Proveedores</Link></div>
          <h1>{p.nombre} {!p.activo && <span className="tag neutral" style={{ verticalAlign: "middle" }}>Inactivo</span>}</h1>
          <div className="muted">{[p.contacto, p.telefono, p.notas].filter(Boolean).join(" · ") || "Sin datos de contacto"}</div>
        </div>
        {p.telefono && (
          <div className="chips">
            <a className="btn secondary" href={whatsappUrl(p.telefono, `Hola ${p.contacto ?? p.nombre}, `)} target="_blank" rel="noreferrer">WhatsApp</a>
          </div>
        )}
      </div>

      {ok && OK[ok] && <p className="notice" style={{ background: "var(--calm-bg)", color: "var(--calm)", marginBottom: 14 }}>{OK[ok]}</p>}
      {error && ERR[error] && <p className="error" style={{ marginBottom: 14 }}>{ERR[error]}</p>}

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="kpi-row">
          <div className="kpi"><div className="label">Saldo hoy</div><div className="value" style={{ color: e.saldo > 0.005 ? "var(--alarm)" : "var(--calm)" }}>{mxn(Math.abs(e.saldo))}</div><div className="sub">{e.saldo > 0.005 ? "le debes" : e.saldo < -0.005 ? "a tu favor" : "al corriente"}</div></div>
          <div className="kpi"><div className="label">Vencido</div><div className="value" style={{ color: e.vencido > 0 ? "var(--alarm)" : undefined }}>{mxn(e.vencido)}</div><div className="sub">ya pasó la fecha</div></div>
          <div className="kpi"><div className="label">Vence en 15 días</div><div className="value">{mxn(venceProximo)}</div><div className="sub">{e.proximoVence ? `próximo: ${fechaCorta(e.proximoVence)}` : "sin fechas"}</div></div>
          <div className="kpi"><div className="label">Compras de {nombreMes(mes).split(" ")[0].toLowerCase()}</div><div className="value">{mxn(comprasMes)}</div></div>
          <div className="kpi"><div className="label">Pagos de {nombreMes(mes).split(" ")[0].toLowerCase()}</div><div className="value">{mxn(pagosMes)}</div></div>
        </div>
      </div>

      {porRecibir.length > 0 && (
        <div className="card" style={{ marginBottom: 14, borderLeft: "4px solid var(--alarm)" }}>
          <h2>Por recibir en bodega <span className="muted">· compras cuya mercancía no se ha registrado completa</span></h2>
          {porRecibir.map((m) => {
            const s = estadoRecepcion(m)!;
            return (
              <div key={m.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "8px 0", borderTop: "1px solid var(--line)" }}>
                <span style={{ flex: "1 1 220px" }}>
                  <b>{fechaCorta(m.fecha)} · {mxn(m.monto)}</b>{m.gramos ? ` · ${num(m.gramos)} g` : ""}{m.kilates ? ` ${m.kilates}` : ""}
                  <span className="muted"> · {m.concepto ?? "sin concepto"}</span>
                  {piezas.get(m.id) ? <span className="muted"> · ya llegaron {num(piezas.get(m.id) ?? 0)} pzas</span> : null}
                </span>
                <span className={`tag ${RECEPCION[s].cls}`}>{RECEPCION[s].label}</span>
                <Link className="btn small" href={`/gastos/compra/${m.id}`}>Registrar llegada</Link>
              </div>
            );
          })}
        </div>
      )}

      <details className="card acc" style={{ marginBottom: 14 }}>
        <summary><span className="acc-title"><b>Registrar compra</b><span className="muted">monto, gramos, kilataje, contado o crédito</span></span></summary>
        <div style={{ padding: "0 16px 16px" }}><FormCompra proveedorId={p.id} hoy={hoy} volver={volver} /></div>
      </details>
      <details className="card acc" style={{ marginBottom: 14 }}>
        <summary><span className="acc-title"><b>Registrar pago</b><span className="muted">abono o liquidación (baja la deuda)</span></span></summary>
        <div style={{ padding: "0 16px 16px" }}><FormPago proveedorId={p.id} hoy={hoy} volver={volver} sugerido={e.saldo} /></div>
      </details>

      <div className="card tight" style={{ marginBottom: 14 }}>
        <h2 style={{ padding: "12px 16px 0" }}>Historial <span className="muted">· compras y pagos, del más reciente al más antiguo</span></h2>
        {filas.length === 0 && <p className="muted" style={{ padding: "8px 16px" }}>Sin movimientos todavía.</p>}
        {filas.map(({ m, saldo }) => {
          const pendiente = m.tipo === "compra" ? e.pendientes.get(m.id) ?? 0 : 0;
          const vencida = pendiente > 0 && m.vence != null && m.vence < hoy;
          const s = estadoRecepcion(m);
          const pzas = piezas.get(m.id) ?? 0;
          const gramosPropuestos = m.tipo === "compra" && !m.gramos ? gramosEnTexto(m.concepto) ?? gramosEnTexto(m.nota) : null;
          return (
            <div key={m.id} style={{ padding: "10px 16px", borderTop: "1px solid var(--line)" }}>
              <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
                <span className="muted" style={{ minWidth: 70 }}>{fechaCorta(m.fecha)}</span>
                <span className={`tag ${m.tipo === "compra" ? "warn" : "ok"}`}>{m.tipo === "compra" ? (m.forma_pago === "contado" ? "Compra de contado" : "Compra") : "Pago"}</span>
                <b style={{ marginLeft: "auto" }}>{m.tipo === "compra" ? "+" : "−"}{mxn(m.monto)}</b>
              </div>
              <div style={{ marginTop: 4 }}>
                {m.concepto ?? "—"}
                {m.tipo === "compra" && (m.gramos || m.kilates) ? <span className="muted"> · {m.gramos ? `${num(m.gramos)} g` : "sin gramos"}{m.kilates ? ` ${m.kilates}` : ""}{m.gramos ? ` · ${mxn(Number(m.monto) / Number(m.gramos))}/g` : ""}</span> : null}
                {m.metodo && <span className="muted"> · {m.metodo}</span>}
                {m.nota && <div className="muted">{m.nota}</div>}
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 6 }}>
                <span className="muted">Saldo después: {mxn(saldo)}</span>
                {m.tipo === "compra" && (pendiente > 0
                  ? <span className={`tag ${vencida ? "bad" : "neutral"}`}>{m.vence ? `${vencida ? "Vencida" : "Vence"} ${fechaCorta(m.vence)}` : "Sin fecha"} · falta {mxn(pendiente)}</span>
                  : <span className="tag ok">Pagada</span>)}
                {s && <span className={`tag ${RECEPCION[s].cls}`}>{RECEPCION[s].label}{pzas ? ` · ${num(pzas)} pzas` : ""}</span>}
                {m.tipo === "compra" && <Link href={`/gastos/compra/${m.id}`} className="chip">{s === "pendiente" || s === "parcial" ? "Registrar llegada" : "Ver llegada"}</Link>}
              </div>
              <details style={{ marginTop: 6 }}>
                <summary className="muted" style={{ cursor: "pointer" }}>{m.tipo === "compra" && (!m.gramos || !m.kilates) ? "Completar datos (gramos, kilataje)" : "Editar o quitar"}</summary>
                {m.tipo === "compra" && (
                  <form action={completarCompra} className="form-grid" style={{ marginTop: 8 }}>
                    <input type="hidden" name="id" value={m.id} /><input type="hidden" name="proveedor_id" value={p.id} /><input type="hidden" name="volver" value={volver} />
                    <label>Gramos<input name="gramos" type="number" inputMode="decimal" step="0.01" min="0" defaultValue={m.gramos ?? gramosPropuestos ?? ""} /></label>
                    <label>Kilataje<select name="kilates" defaultValue={m.kilates == null ? "" : ["10k", "14k"].includes(m.kilates) ? m.kilates : "otro"}>
                      <option value="10k">10k</option><option value="14k">14k</option><option value="otro">Otro</option><option value="">No es oro</option>
                    </select></label>
                    <label>Si es otro<input name="kilates_otro" defaultValue={m.kilates && !["10k", "14k"].includes(m.kilates) ? m.kilates : ""} /></label>
                    <label>Vence<input type="date" name="vence" defaultValue={m.vence ?? ""} /></label>
                    <label className="wide">Concepto<input name="concepto" defaultValue={m.concepto ?? ""} /></label>
                    <label className="wide">Nota<input name="nota" defaultValue={m.nota ?? ""} /></label>
                    {gramosPropuestos && <p className="muted" style={{ gridColumn: "1 / -1", margin: 0 }}>Propuesta: {num(gramosPropuestos)} g, tomado de lo que escribiste en el concepto. Revisa el kilataje y guarda si es correcto.</p>}
                    <div style={{ gridColumn: "1 / -1" }}><button className="btn small" type="submit">Guardar datos</button></div>
                  </form>
                )}
                <form action={borrarMovimiento} style={{ marginTop: 8 }}>
                  <input type="hidden" name="id" value={m.id} /><input type="hidden" name="proveedor_id" value={p.id} />
                  <Confirmar disabled={pzas > 0} title={pzas > 0 ? "Ya tiene piezas recibidas en bodega" : undefined} mensaje={`¿Quitar ${m.tipo === "compra" ? "esta compra" : "este pago"} de ${mxn(m.monto)} del ${fechaCorta(m.fecha)}?${m.tipo === "compra" && m.forma_pago === "contado" ? " También se quita su pago de contado." : ""}`}>Quitar este movimiento</Confirmar>
                  {pzas > 0 && <span className="muted" style={{ marginLeft: 8 }}>No se puede quitar: ya entraron {num(pzas)} piezas a bodega con esta compra.</span>}
                  {m.tipo === "compra" && m.forma_pago === "contado" && <span className="muted" style={{ marginLeft: 8 }}>Al quitarla también se quita su pago de contado.</span>}
                </form>
              </details>
            </div>
          );
        })}
      </div>

      <details className="card acc" style={{ marginBottom: 14 }}>
        <summary><span className="acc-title"><b>Datos del proveedor</b><span className="muted">nombre, contacto, notas</span></span></summary>
        <form action={actualizarProveedor} className="form-grid" style={{ padding: "0 16px 16px" }}>
          <input type="hidden" name="id" value={p.id} />
          <label>Nombre<input name="nombre" required defaultValue={p.nombre} /></label>
          <label>Contacto<input name="contacto" defaultValue={p.contacto ?? ""} /></label>
          <label>Teléfono<input name="telefono" defaultValue={p.telefono ?? ""} /></label>
          <label>Notas<input name="notas" defaultValue={p.notas ?? ""} /></label>
          <label style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><input type="checkbox" name="activo" defaultChecked={p.activo} /> Activo</label>
          <div style={{ gridColumn: "1 / -1" }}><button className="btn" type="submit">Guardar</button></div>
        </form>
        <form action={eliminarProveedor} style={{ padding: "0 16px 16px" }}>
          <input type="hidden" name="id" value={p.id} />
          <Confirmar disabled={movs.length > 0} title={movs.length > 0 ? "Quita sus movimientos o márcalo inactivo" : undefined} mensaje={`¿Eliminar el proveedor ${p.nombre}?`}>Eliminar proveedor</Confirmar>
          {movs.length > 0 && <span className="muted" style={{ marginLeft: 8 }}>Tiene movimientos: mejor márcalo inactivo.</span>}
        </form>
      </details>
    </>
  );
}
