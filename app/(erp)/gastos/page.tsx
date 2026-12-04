import Link from "next/link";
import { Confirmar } from "@/components/Confirmar";
import { createClient } from "@/lib/supabase/server";
import { AlertaCompras } from "@/components/AlertaCompras";
import { addDays, fechaCorta, mxn, num, todayCdmx } from "@/lib/format";
import { mesAnterior, mesSiguiente, nombreMes } from "@/lib/reporte";
import { METODOS } from "@/lib/directas";
import { CATEGORIAS, categoriaLabel, estadoCuenta, estadoRecepcion, type Gasto, type Movimiento, type Proveedor } from "@/lib/gastos";
import { agregarGasto, borrarGasto, crearProveedor } from "./actions";
import { FormCompra, FormPago } from "./FormCompra";

export const dynamic = "force-dynamic";

const OK: Record<string, string> = {
  gasto: "Gasto registrado.",
  compra: "Compra registrada a crédito: se sumó a la deuda del proveedor. Cuando llegue la mercancía, registra su llegada.",
  compra_contado: "Compra de contado registrada (con su pago). Cuando llegue la mercancía, registra su llegada.",
  pago: "Pago registrado: se restó de la deuda del proveedor.",
};
const ERR: Record<string, string> = { gasto: "Captura concepto y un monto mayor a cero.", monto: "Elige proveedor y captura un monto mayor a cero.", duplicado: "Ya existe un proveedor con ese nombre." };

export default async function GastosPage({ searchParams }: { searchParams: Promise<{ mes?: string; ok?: string; error?: string; vista?: string }> }) {
  const { mes: mesParam, ok, error, vista: vistaParam } = await searchParams;
  const vista = vistaParam === "gastos" ? "gastos" : "proveedores";
  const hoy = todayCdmx();
  const mesActual = hoy.slice(0, 8) + "01";
  const mes = /^\d{4}-\d{2}-01$/.test(mesParam ?? "") && (mesParam as string) <= mesActual ? (mesParam as string) : mesActual;
  const mesFin = mesSiguiente(mes);
  const mesCorto = nombreMes(mes).split(" ")[0].toLowerCase();
  const fechaDefault = mes === mesActual ? hoy : mes;

  const tabs = (
    <div className="chips" style={{ marginBottom: 14 }}>
      <Link href={`/gastos?mes=${mes}`} className={`chip ${vista === "proveedores" ? "active" : ""}`}>Proveedores (compras y pagos)</Link>
      <Link href={`/gastos?vista=gastos&mes=${mes}`} className={`chip ${vista === "gastos" ? "active" : ""}`}>Gastos de operación</Link>
    </div>
  );
  const head = (
    <div className="page-head">
      <div>
        <h1>Gastos y proveedores</h1>
        <div className="muted">
          {vista === "proveedores"
            ? "Lo que le compras y le debes a cada proveedor. No se resta en el reporte: la mercancía ya entra como gramos × precio del oro."
            : <>Gastos del negocio (cajas, envíos, sueldos, renta…). Se restan de la utilidad final en el <Link href={`/reporte?mes=${mes}`} style={{ textDecoration: "underline" }}>Reporte mensual</Link>.</>}
        </div>
      </div>
      <div className="chips">
        <Link href={`/gastos?${vista === "gastos" ? "vista=gastos&" : ""}mes=${mesAnterior(mes)}`} className="chip">‹</Link>
        <span className="chip active">{nombreMes(mes)}</span>
        {mes < mesActual && <Link href={`/gastos?${vista === "gastos" ? "vista=gastos&" : ""}mes=${mesSiguiente(mes)}`} className="chip">›</Link>}
      </div>
    </div>
  );
  const avisos = (
    <>
      {ok && OK[ok] && <p className="notice" style={{ background: "var(--calm-bg)", color: "var(--calm)", marginBottom: 14 }}>{OK[ok]}</p>}
      {error && ERR[error] && <p className="error" style={{ marginBottom: 14 }}>{ERR[error]}</p>}
    </>
  );
  const supabase = await createClient();

  // ================================================================ GASTOS DE OPERACIÓN
  if (vista === "gastos") {
    let desde6 = mes;
    for (let i = 0; i < 5; i++) desde6 = mesAnterior(desde6);
    const [gastosRes, histRes] = await Promise.all([
      supabase.from("gastos_mensuales").select("*").eq("mes", mes).order("fecha", { ascending: false }).order("id", { ascending: false }),
      supabase.from("gastos_mensuales").select("mes,monto").gte("mes", desde6).lte("mes", mes).limit(10000),
    ]);
    const gastos = (gastosRes.data ?? []) as Gasto[];
    const totalMes = gastos.reduce((a, g) => a + Number(g.monto), 0);
    const porCategoria = Object.entries(gastos.reduce<Record<string, number>>((acc, g) => ({ ...acc, [g.categoria]: (acc[g.categoria] ?? 0) + Number(g.monto) }), {}))
      .sort((a, b) => b[1] - a[1]);
    const meses6: string[] = [];
    for (let m = desde6; m <= mes; m = mesSiguiente(m)) meses6.push(m);
    const histPorMes = new Map<string, number>();
    for (const g of histRes.data ?? []) histPorMes.set(String(g.mes).slice(0, 10), (histPorMes.get(String(g.mes).slice(0, 10)) ?? 0) + Number(g.monto));
    const maxHist = Math.max(1, ...histPorMes.values());

    return (
      <>
        {head}
        {tabs}
        {avisos}
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="kpi-row">
            <div className="kpi"><div className="label">Gastos de {mesCorto}</div><div className="value">{mxn(totalMes)}</div><div className="sub">{gastos.length} movimientos</div></div>
            {porCategoria.slice(0, 3).map(([k, v]) => <div key={k} className="kpi"><div className="label">{categoriaLabel(k)}</div><div className="value">{mxn(v)}</div></div>)}
          </div>
        </div>

        <details className="card acc" style={{ marginBottom: 14 }} open>
          <summary><span className="acc-title"><b>Agregar gasto</b><span className="muted">cajas, envíos, sueldos, renta, comisiones…</span></span></summary>
          <form action={agregarGasto} className="form-grid" style={{ padding: "0 16px 16px" }}>
            <label>Fecha<input type="date" name="fecha" defaultValue={fechaDefault} max={hoy} required /></label>
            <label>Categoría<select name="categoria" defaultValue="empaque">{Object.entries(CATEGORIAS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className="wide">Concepto<input name="concepto" required placeholder="Ej. 100 cajas de terciopelo" /></label>
            <label>Monto<input name="monto" type="number" inputMode="decimal" step="0.01" min="0.01" required placeholder="0" /></label>
            <label>Método<select name="metodo" defaultValue="transferencia">{METODOS.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
            <label className="wide">Nota<input name="nota" placeholder="Opcional" /></label>
            <div style={{ gridColumn: "1 / -1" }}><button className="btn" type="submit">Agregar gasto</button></div>
          </form>
        </details>

        <div id="gastos" className="card tight" style={{ marginBottom: 14 }}>
          <h2 style={{ padding: "12px 16px 0" }}>Gastos de {nombreMes(mes).toLowerCase()}</h2>
          {gastos.length === 0 && <p className="muted" style={{ padding: "8px 16px" }}>Sin gastos capturados en {nombreMes(mes).toLowerCase()}.</p>}
          {gastos.map((g) => (
            <div key={g.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "8px 16px", borderTop: "1px solid var(--line)" }}>
              <span className="muted" style={{ minWidth: 60 }}>{fechaCorta(g.fecha ?? g.mes)}</span>
              <span style={{ flex: "1 1 200px" }}>{g.concepto}<div className="muted">{categoriaLabel(g.categoria)}{g.metodo ? ` · ${g.metodo}` : ""}{g.nota ? ` · ${g.nota}` : ""}</div></span>
              <b>{mxn(g.monto)}</b>
              <form action={borrarGasto}><input type="hidden" name="id" value={g.id} /><input type="hidden" name="mes" value={mes} /><Confirmar mensaje={`¿Quitar el gasto "${g.concepto}" de ${mxn(g.monto)}?`}>Quitar</Confirmar></form>
            </div>
          ))}
          {gastos.length > 0 && <div style={{ display: "flex", padding: "10px 16px", borderTop: "2px solid var(--line)", fontWeight: 700 }}><span style={{ flex: 1 }}>Total</span>{mxn(totalMes)}</div>}
        </div>

        <div className="card" style={{ marginBottom: 14 }}>
          <h2>Últimos 6 meses</h2>
          <table className="compact">
            <tbody>
              {meses6.map((m) => {
                const v = histPorMes.get(m) ?? 0;
                return (
                  <tr key={m} style={m === mes ? { fontWeight: 700 } : undefined}>
                    <td style={{ width: 130 }}><Link href={`/gastos?vista=gastos&mes=${m}`}>{nombreMes(m)}</Link></td>
                    <td><div className="bar"><span style={{ width: `${(v / maxHist) * 100}%` }} /></div></td>
                    <td className="num" style={{ width: 100 }}>{v ? mxn(v) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </>
    );
  }

  // ================================================================ PROVEEDORES
  const [provRes, movRes] = await Promise.all([
    supabase.from("proveedores").select("*").order("nombre"),
    supabase.from("proveedor_movimientos").select("*").order("fecha").order("id").limit(20000),
  ]);
  const proveedores = (provRes.data ?? []) as Proveedor[];
  const movs = (movRes.data ?? []) as Movimiento[];
  const en15 = addDays(hoy, 15);
  const fichas = proveedores.map((p) => {
    const mp = movs.filter((m) => m.proveedor_id === p.id);
    const e = estadoCuenta(mp, hoy);
    const delMes = mp.filter((m) => m.fecha >= mes && m.fecha < mesFin);
    const porRecibir = mp.filter((m) => { const s = estadoRecepcion(m); return s === "pendiente" || s === "parcial"; });
    const venceProximo = mp.filter((m) => m.tipo === "compra" && m.vence && m.vence >= hoy && m.vence <= en15).reduce((a, m) => a + (e.pendientes.get(m.id) ?? 0), 0);
    return {
      p, e, porRecibir, venceProximo,
      comprasMes: delMes.filter((m) => m.tipo === "compra").reduce((a, m) => a + Number(m.monto), 0),
      pagosMes: delMes.filter((m) => m.tipo === "pago").reduce((a, m) => a + Number(m.monto), 0),
      ultimo: mp.length ? mp[mp.length - 1].fecha : null,
    };
  });
  const visibles = fichas
    .filter(({ p, e, comprasMes, pagosMes }) => p.activo || Math.abs(e.saldo) > 0.005 || comprasMes > 0 || pagosMes > 0)
    .sort((a, b) => b.e.saldo - a.e.saldo || (b.ultimo ?? "").localeCompare(a.ultimo ?? "") || a.p.nombre.localeCompare(b.p.nombre));
  const deuda = fichas.reduce((a, f) => a + Math.max(0, f.e.saldo), 0);
  const vencido = fichas.reduce((a, f) => a + f.e.vencido, 0);
  const venceProximo = fichas.reduce((a, f) => a + f.venceProximo, 0);
  const comprasMes = fichas.reduce((a, f) => a + f.comprasMes, 0);
  const pagosMes = fichas.reduce((a, f) => a + f.pagosMes, 0);

  return (
    <>
      {head}
      {tabs}
      {avisos}
      <AlertaCompras />

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="kpi-row">
          <div className="kpi"><div className="label">Le debes a proveedores</div><div className="value" style={{ color: deuda > 0 ? "var(--alarm)" : undefined }}>{mxn(deuda)}</div><div className="sub">saldo hoy</div></div>
          <div className="kpi"><div className="label">Vencido</div><div className="value" style={{ color: vencido > 0 ? "var(--alarm)" : undefined }}>{mxn(vencido)}</div><div className="sub">ya pasó la fecha</div></div>
          <div className="kpi"><div className="label">Vence en 15 días</div><div className="value">{mxn(venceProximo)}</div></div>
          <div className="kpi"><div className="label">Compras de {mesCorto}</div><div className="value">{mxn(comprasMes)}</div></div>
          <div className="kpi"><div className="label">Pagos de {mesCorto}</div><div className="value">{mxn(pagosMes)}</div></div>
        </div>
      </div>

      {proveedores.length > 0 && (
        <>
          <details className="card acc" style={{ marginBottom: 14 }}>
            <summary><span className="acc-title"><b>Registrar compra a proveedor</b><span className="muted">monto, gramos, kilataje, contado o crédito</span></span></summary>
            <div style={{ padding: "0 16px 16px" }}><FormCompra proveedores={proveedores} hoy={hoy} volver={`/gastos?mes=${mes}`} /></div>
          </details>
          <details className="card acc" style={{ marginBottom: 14 }}>
            <summary><span className="acc-title"><b>Registrar pago a proveedor</b><span className="muted">abono o liquidación (baja la deuda)</span></span></summary>
            <div style={{ padding: "0 16px 16px" }}><FormPago proveedores={proveedores} hoy={hoy} volver={`/gastos?mes=${mes}`} /></div>
          </details>
        </>
      )}

      <h2 id="proveedores" style={{ margin: "18px 0 10px" }}>Proveedores <span className="muted">· toca uno para ver su historial y registrar llegadas</span></h2>
      <div className="grid grid-3" style={{ marginBottom: 14 }}>
        {visibles.map(({ p, e, porRecibir, venceProximo: vp, comprasMes: cm, pagosMes: pm }) => (
          <Link key={p.id} href={`/gastos/proveedor/${p.id}`} className="card" style={{ display: "block", color: "inherit" }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
              <b style={{ fontSize: 17 }}>{p.nombre}</b>
              {!p.activo && <span className="tag neutral">Inactivo</span>}
              <span style={{ marginLeft: "auto", fontWeight: 700, color: e.saldo > 0.005 ? "var(--alarm)" : "var(--calm)" }}>
                {e.saldo > 0.005 ? mxn(e.saldo) : e.saldo < -0.005 ? `${mxn(-e.saldo)} a favor` : "Al corriente"}
              </span>
            </div>
            <div className="muted" style={{ marginTop: 6, lineHeight: 1.6 }}>
              {mesCorto}: compras {mxn(cm)} · pagos {mxn(pm)}<br />
              {e.vencido > 0 ? <span style={{ color: "var(--alarm)" }}>Vencido {mxn(e.vencido)} · </span> : null}
              {vp > 0 ? `Vence pronto ${mxn(vp)}` : e.proximoVence ? `Próximo vencimiento ${fechaCorta(e.proximoVence)}` : "Sin vencimientos"}
            </div>
            {porRecibir.length > 0 && (
              <div style={{ marginTop: 6 }}><span className="tag bad">{porRecibir.length === 1 ? "1 compra" : `${num(porRecibir.length)} compras`} por recibir · {mxn(porRecibir.reduce((a, m) => a + Number(m.monto), 0))}</span></div>
            )}
          </Link>
        ))}
        {visibles.length === 0 && <p className="muted">Sin proveedores. Agrega uno abajo.</p>}
      </div>

      <details className="card acc" style={{ marginBottom: 14 }} open={proveedores.length === 0}>
        <summary><span className="acc-title"><b>Nuevo proveedor</b><span className="muted">oro, piezas, cajas, servicios…</span></span></summary>
        <form action={crearProveedor} className="form-grid" style={{ padding: "0 16px 16px" }}>
          <label>Nombre<input name="nombre" required placeholder="Ej. Dinasti" /></label>
          <label>Contacto<input name="contacto" placeholder="Persona" /></label>
          <label>Teléfono<input name="telefono" placeholder="55 ..." /></label>
          <label>Notas<input name="notas" placeholder="Qué le compras, condiciones de crédito..." /></label>
          <div style={{ gridColumn: "1 / -1" }}><button className="btn" type="submit">Crear proveedor</button></div>
        </form>
      </details>

      <p className="muted">
        Las compras y pagos a proveedores no se restan en el reporte mensual, porque el costo de la mercancía ya entra ahí como gramaje × precio del oro (y costo de piedra o pieza); restarlos otra vez lo contaría doble. Aquí sirven para saber cuánto debes, a quién, cuándo vence y qué mercancía falta por llegar. Los pagos liquidan primero las compras más antiguas.
      </p>
    </>
  );
}
