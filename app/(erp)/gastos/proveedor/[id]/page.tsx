import Link from "next/link";
import { Confirmar } from "@/components/Confirmar";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { addDays, fechaCorta, mxn, num, todayCdmx } from "@/lib/format";
import { whatsappUrl } from "@/lib/directas";
import { mesSiguiente, nombreMes } from "@/lib/reporte";
import { estadoCuenta, estadoRecepcion, gramosEnTexto, RECEPCION, type Movimiento, type Proveedor } from "@/lib/gastos";
import { actualizarProveedor, borrarMovimiento, completarCompra, editarMovimiento, eliminarProveedor, guardarTelefono } from "../../actions";
import { CompletarRenglones, FormCompra } from "../../FormCompra";
import { FormPago } from "../../FormPago";
import { BotonEnviar } from "@/components/BotonEnviar";
import { METODOS } from "@/lib/directas";

export const dynamic = "force-dynamic";

const OK: Record<string, string> = {
  guardado: "Datos del proveedor guardados.",
  compra: "Compra registrada a crédito: se sumó a la deuda. Cuando llegue la mercancía, registra su llegada.",
  compra_contado: "Compra de contado registrada (con su pago). Cuando llegue la mercancía, registra su llegada.",
  compra_anticipo: "Compra registrada con su anticipo; el resto quedó a crédito. Cuando llegue la mercancía, registra su llegada.",
  editado: "Cambios guardados.",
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
  const { data: oroProv } = await supabase.from("products").select("id").eq("proveedor", p.nombre).not("kilates", "is", null).limit(1);
  const provForm = [{ id: p.id, nombre: p.nombre, activo: p.activo, vendeOro: (oroProv ?? []).length > 0, plazo_dias: p.plazo_dias ?? null }];
  // Pago rápido: igual que el último abono, lo vencido, liquidar.
  const pagosLista = movs.filter((m) => m.tipo === "pago" && !m.compra_id);
  const ultimoAbono = pagosLista.length ? pagosLista[pagosLista.length - 1] : null;
  const rapidos = [
    ...(ultimoAbono && e.saldo > 0.005 ? [{ label: "Igual que el último", monto: Math.min(Number(ultimoAbono.monto), e.saldo) }] : []),
    ...(e.vencido > 0.005 ? [{ label: "Lo vencido", monto: e.vencido }] : []),
    ...(e.saldo > 0.005 ? [{ label: "Liquidar", monto: e.saldo }] : []),
  ];
  // Estado de cuenta en texto para mandarlo por WhatsApp.
  const textoEstado = [
    `Hola ${p.contacto ?? p.nombre}, te comparto el estado de cuenta de ZAHAV al ${fechaCorta(hoy)}:`,
    ...movs.slice(-8).map((m) => `${fechaCorta(m.fecha)} ${m.tipo === "compra" ? "Compra" : "Pago"} ${mxn(m.monto)}`),
    `Saldo: ${mxn(e.saldo)}${e.proximoVence ? ` · próximo vencimiento ${fechaCorta(e.proximoVence)}` : ""}`,
  ].join("\n");

  return (
    <>
      <div className="page-head">
        <div>
          <div className="muted"><Link href="/gastos#proveedores">← Proveedores</Link></div>
          <h1>{p.nombre} {!p.activo && <span className="tag neutral" style={{ verticalAlign: "middle" }}>Inactivo</span>}</h1>
          <div className="muted">{[p.contacto, p.telefono, p.notas].filter(Boolean).join(" · ") || "Sin datos de contacto"}</div>
        </div>
        {p.telefono ? (
          <div className="chips">
            <a className="btn secondary" href={whatsappUrl(p.telefono, textoEstado)} target="_blank" rel="noreferrer">Mandar estado de cuenta por WhatsApp</a>
          </div>
        ) : (
          <form action={guardarTelefono} className="inline">
            <input type="hidden" name="id" value={p.id} />
            <input name="telefono" inputMode="tel" placeholder="Teléfono (WhatsApp)" style={{ width: 170 }} />
            <BotonEnviar className="btn small secondary">Guardar teléfono</BotonEnviar>
          </form>
        )}
      </div>

      {ok === "pago" && <p className="aviso-ok" style={{ marginBottom: 14 }}>Pago registrado. {e.saldo > 0.005 ? `Quedan ${mxn(e.saldo)}${e.proximoVence ? `; próximo vencimiento ${fechaCorta(e.proximoVence)}` : ""}.` : "Quedó al corriente."}</p>}
      {ok && ok !== "pago" && OK[ok] && <p className="aviso-ok" style={{ marginBottom: 14 }}>{OK[ok]}</p>}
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
                  <b>Compra #{m.id} · {fechaCorta(m.fecha)} · {mxn(m.monto)}</b>{m.gramos ? ` · ${num(m.gramos)} g` : ""}{m.kilates ? ` ${m.kilates}` : ""}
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
        <div style={{ padding: "0 16px 16px" }}><FormCompra proveedores={provForm} proveedorId={p.id} hoy={hoy} volver={volver} /></div>
      </details>
      <details className="card acc" style={{ marginBottom: 14 }} open={e.saldo > 0.005}>
        <summary><span className="acc-title"><b>Abonar</b><span className="muted">{e.saldo > 0.005 ? `le debes ${mxn(e.saldo)}` : "al corriente"}</span></span></summary>
        <div style={{ padding: "0 16px 16px" }}><FormPago proveedorId={p.id} hoy={hoy} volver={volver} rapidos={rapidos} metodo={ultimoAbono?.metodo ?? "transferencia"} /></div>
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
                <span className={`tag ${m.tipo === "compra" ? "warn" : "ok"}`}>{m.tipo === "compra" ? `${m.forma_pago === "contado" ? "Compra de contado" : "Compra"} #${m.id}` : "Pago"}</span>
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
                <summary className="muted" style={{ cursor: "pointer" }}>{m.tipo === "compra" && provForm[0].vendeOro && !(m.renglones ?? []).length ? "Completar datos (gramos por kilataje) · corregir · quitar" : "Corregir o quitar"}</summary>
                {m.tipo === "compra" && provForm[0].vendeOro && (
                  <>
                    <div className="muted" style={{ marginTop: 8 }}>Oro de la compra por kilataje:</div>
                    <CompletarRenglones id={m.id} proveedorId={p.id} volver={volver} monto={Number(m.monto)}
                      gramosPropuestos={(m.renglones ?? []).length ? null : m.gramos ?? gramosPropuestos} kilates={m.kilates ?? null} />
                  </>
                )}
                {m.tipo === "compra" && !provForm[0].vendeOro && (
                  <form action={completarCompra} className="form-grid" style={{ marginTop: 8 }}>
                    <input type="hidden" name="id" value={m.id} /><input type="hidden" name="proveedor_id" value={p.id} /><input type="hidden" name="volver" value={volver} />
                    <input type="hidden" name="kilates" value="" />
                    <label>Vence<input type="date" name="vence" defaultValue={m.vence ?? ""} /></label>
                    <label className="wide">Concepto<input name="concepto" defaultValue={m.concepto ?? ""} /></label>
                    <label className="wide">Nota<input name="nota" defaultValue={m.nota ?? ""} /></label>
                    <div style={{ gridColumn: "1 / -1" }}><BotonEnviar className="btn small">Guardar datos</BotonEnviar></div>
                  </form>
                )}
                <form action={editarMovimiento} className="form-grid" style={{ marginTop: 8, borderTop: "1px dashed var(--line)", paddingTop: 8 }}>
                  <input type="hidden" name="id" value={m.id} /><input type="hidden" name="proveedor_id" value={p.id} /><input type="hidden" name="volver" value={volver} />
                  <label>Monto{m.usd ? ` (USD ${num(m.usd)} × ${m.tipo_cambio ?? "?"})` : ""}<input name="monto" inputMode="decimal" defaultValue={m.monto} required /></label>
                  <label>Fecha<input type="date" name="fecha" defaultValue={m.fecha} max={hoy} /></label>
                  {m.tipo === "pago"
                    ? <label>Método<select name="metodo" defaultValue={m.metodo ?? "transferencia"}>{METODOS.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
                    : <label>Vence<input type="date" name="vence" defaultValue={m.vence ?? ""} /></label>}
                  <div style={{ gridColumn: "1 / -1" }}>
                    <BotonEnviar className="btn small secondary" confirmar={`¿Corregir ${m.tipo === "compra" ? "esta compra" : "este pago"}?${m.tipo === "compra" && m.forma_pago === "contado" ? " Su pago de contado cambia con ella." : ""}`}>Guardar corrección</BotonEnviar>
                    <span className="muted" style={{ marginLeft: 8 }}>{m.usd ? "Pon aquí lo que realmente cobró el banco en pesos." : m.tipo === "compra" && m.forma_pago === "contado" ? "Su pago de contado se corrige igual." : ""}</span>
                  </div>
                </form>
                <form action={borrarMovimiento} style={{ marginTop: 8 }}>
                  <input type="hidden" name="id" value={m.id} /><input type="hidden" name="proveedor_id" value={p.id} />
                  <Confirmar disabled={pzas > 0} title={pzas > 0 ? "Ya tiene piezas recibidas en bodega" : undefined} mensaje={`¿Quitar ${m.tipo === "compra" ? "esta compra" : "este pago"} de ${mxn(m.monto)} del ${fechaCorta(m.fecha)}?${m.tipo === "compra" && movs.some((x) => x.compra_id === m.id) ? " También se quitan sus pagos ligados (contado o anticipo)." : ""}`}>Quitar este movimiento</Confirmar>
                  {pzas > 0 && <span className="muted" style={{ marginLeft: 8 }}>No se puede quitar: ya entraron {num(pzas)} piezas a bodega con esta compra.</span>}
                  {m.tipo === "compra" && movs.some((x) => x.compra_id === m.id) && <span className="muted" style={{ marginLeft: 8 }}>Al quitarla también se quitan sus pagos ligados.</span>}
                  {m.tipo === "pago" && m.compra_id ? <span className="muted" style={{ marginLeft: 8 }}>Pago ligado a la compra #{m.compra_id}.</span> : null}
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
          <label>Días de crédito<input name="plazo_dias" inputMode="numeric" defaultValue={p.plazo_dias ?? ""} placeholder="Ej. 60" /></label>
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
