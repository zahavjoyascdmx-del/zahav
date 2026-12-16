import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { AlertaCompras } from "@/components/AlertaCompras";
import { Confirmar } from "@/components/Confirmar";
import { BotonEnviar } from "@/components/BotonEnviar";
import { FormGasto } from "@/components/FormGasto";
import { addDays, fechaCorta, mxn, num, todayCdmx } from "@/lib/format";
import { mesAnterior, mesSiguiente, nombreMes } from "@/lib/reporte";
import { METODOS } from "@/lib/directas";
import { CATEGORIAS, categoriaLabel, estadoCuenta, estadoRecepcion, type Gasto, type Movimiento, type Proveedor, type Recurrente, type Retiro } from "@/lib/gastos";
import { datosFormGasto } from "@/lib/gastos-datos";
import { agregarRetiro, borrarGasto, borrarRetiro, confirmarGastos, crearProveedor, editarGasto, guardarRecurrente } from "./actions";
import { FormCompra, type ProvForm } from "./FormCompra";
import { FormPago } from "./FormPago";
import { Pestanas } from "@/components/Pestanas";

export const dynamic = "force-dynamic";

const OK: Record<string, string> = {
  gasto: "Gasto registrado.",
  editado: "Cambios guardados.",
  confirmado: "Gastos confirmados.",
  recurrente: "Guardado en “Lo que pago cada mes”.",
  retiro: "Retiro registrado (no cuenta como gasto).",
  compra: "Compra registrada a crédito: se sumó a la deuda. Cuando llegue la mercancía, registra su llegada.",
  compra_contado: "Compra de contado registrada (con su pago). Cuando llegue la mercancía, registra su llegada.",
  compra_anticipo: "Compra registrada con su anticipo; el resto quedó a crédito. Cuando llegue la mercancía, registra su llegada.",
  pago: "Pago registrado: se restó de la deuda del proveedor.",
};
const ERR: Record<string, string> = { gasto: "Captura concepto y un monto mayor a cero.", monto: "Elige proveedor y captura un monto mayor a cero.", duplicado: "Ya existe un proveedor con ese nombre." };

export default async function GastosPage({ searchParams }: { searchParams: Promise<{ mes?: string; ok?: string; error?: string }> }) {
  const { mes: mesParam, ok, error } = await searchParams;
  const hoy = todayCdmx();
  const mesActual = hoy.slice(0, 8) + "01";
  const mes = /^\d{4}-\d{2}-01$/.test(mesParam ?? "") && (mesParam as string) <= mesActual ? (mesParam as string) : mesActual;
  const mesFin = mesSiguiente(mes);
  const mesCorto = nombreMes(mes).split(" ")[0].toLowerCase();
  const volver = `/gastos?mes=${mes}`;
  const supabase = await createClient();
  // Los gastos de cada mes se crean solos (por confirmar) al abrir el mes actual.
  if (mes === mesActual) await supabase.rpc("generar_gastos_recurrentes", { p_mes: mes });

  const [gastosRes, recRes, retRes, provRes, movRes, prodsRes, form] = await Promise.all([
    supabase.from("gastos_mensuales").select("*").eq("mes", mes).order("por_confirmar", { ascending: false }).order("fecha", { ascending: false }).order("id", { ascending: false }),
    supabase.from("gastos_recurrentes").select("*").order("activo", { ascending: false }).order("concepto"),
    supabase.from("retiros_dueno").select("*").gte("fecha", mes).lt("fecha", mesFin).order("fecha", { ascending: false }),
    supabase.from("proveedores").select("*").order("nombre"),
    supabase.from("proveedor_movimientos").select("*").order("fecha").order("id").limit(20000),
    supabase.from("products").select("proveedor,kilates").eq("active", true),
    datosFormGasto(supabase, hoy),
  ]);
  const gastos = (gastosRes.data ?? []) as Gasto[];
  const totalMes = gastos.reduce((a, g) => a + Number(g.monto), 0);
  const porConfirmar = gastos.filter((g) => g.por_confirmar);
  const totalPorConfirmar = porConfirmar.reduce((a, g) => a + Number(g.monto), 0);
  const recurrentes = (recRes.data ?? []) as Recurrente[];
  const retiros = (retRes.data ?? []) as Retiro[];
  const totalRetiros = retiros.reduce((a, r) => a + Number(r.monto), 0);

  const proveedores = (provRes.data ?? []) as Proveedor[];
  const conOro = new Set(((prodsRes.data ?? []) as { proveedor: string; kilates: string | null }[]).filter((p) => p.kilates).map((p) => p.proveedor));
  const provForm: ProvForm[] = proveedores.map((p) => ({ id: p.id, nombre: p.nombre, activo: p.activo, vendeOro: conOro.has(p.nombre), plazo_dias: p.plazo_dias ?? null }));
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

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Gastos y proveedores</h1>
          <div className="muted">Gastos del negocio (se restan de la utilidad) y lo que compras y debes a cada proveedor (no se resta: la mercancía ya entra como gramos × precio del oro).</div>
        </div>
        <div className="chips">
          <Link href={`/gastos?mes=${mesAnterior(mes)}`} className="chip">‹</Link>
          <span className="chip active">{nombreMes(mes)}</span>
          {mes < mesActual && <Link href={`/gastos?mes=${mesSiguiente(mes)}`} className="chip">›</Link>}
        </div>
      </div>
      {ok && OK[ok] && <p className="aviso-ok" style={{ marginBottom: 14 }}>{OK[ok]}</p>}
      {error && ERR[error] && <p className="error" style={{ marginBottom: 14 }}>{ERR[error]}</p>}

      <Pestanas pestanas={[
        { clave: "gastos-del-mes", titulo: `Gastos de ${mesCorto}`, contenido: (
          <>
      {/* ================================================================ GASTOS DEL MES */}
      <div id="gastos" className="card">
        <div style={{ display: "flex", gap: 12, alignItems: "baseline", flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>Gastos de {mesCorto}: {mxn(totalMes)}</h2>
          {totalPorConfirmar > 0 && <span className="tag warn">por confirmar {mxn(totalPorConfirmar)}</span>}
          {totalRetiros > 0 && <span className="muted">· retiros {mxn(totalRetiros)} (no son gasto)</span>}
        </div>
        <details className="acc" style={{ marginTop: 8 }} open={gastos.length === 0}>
          <summary><span className="acc-title"><b>+ Gasto</b><span className="muted">sueldos, renta, envíos, comisiones…</span></span></summary>
          <div style={{ padding: "0 4px 12px" }}>
            <FormGasto hoy={mes === mesActual ? hoy : mes} volver={`${volver}#gastos`} atajos={form.atajos} ultimaCategoria={form.ultimaCategoria} ultimoMetodo={form.ultimoMetodo} />
          </div>
        </details>

        {porConfirmar.length > 0 && (
          <div className="notice" style={{ marginTop: 8 }}>
            <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <b style={{ flex: "1 1 200px" }}>{porConfirmar.length} {porConfirmar.length === 1 ? "gasto de cada mes" : "gastos de cada mes"} por confirmar ({mxn(totalPorConfirmar)})</b>
              <form action={confirmarGastos}><input type="hidden" name="mes" value={mes} /><input type="hidden" name="volver" value={`${volver}#gastos`} /><BotonEnviar className="btn small">Confirmar todos</BotonEnviar></form>
            </div>
            <div className="muted" style={{ fontSize: 12 }}>Se crearon solos con el monto de “Lo que pago cada mes”. Si alguno cambió este mes, corrígelo abajo antes de confirmar.</div>
          </div>
        )}

        <div style={{ marginTop: 8 }}>
          {gastos.length === 0 && <p className="muted">Sin gastos en {nombreMes(mes).toLowerCase()}.</p>}
          {gastos.map((g) => (
            <details key={g.id} style={{ borderTop: "1px solid var(--line)", padding: "8px 0" }}>
              <summary style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", cursor: "pointer", listStyle: "none" }}>
                <span className="muted" style={{ minWidth: 50 }}>{fechaCorta(g.fecha ?? g.mes)}</span>
                <span style={{ flex: "1 1 160px" }}>{g.concepto} {g.por_confirmar && <span className="tag warn">por confirmar</span>}<div className="muted">{categoriaLabel(g.categoria)}{g.metodo ? ` · ${g.metodo}` : ""}{g.nota ? ` · ${g.nota}` : ""}</div></span>
                <b>{mxn(g.monto)}</b>
              </summary>
              <form action={editarGasto} className="form-grid" style={{ marginTop: 8 }}>
                <input type="hidden" name="id" value={g.id} /><input type="hidden" name="volver" value={`${volver}#gastos`} />
                <label>Monto<input name="monto" inputMode="decimal" defaultValue={g.monto} required /></label>
                <label>Fecha<input type="date" name="fecha" defaultValue={g.fecha ?? g.mes} max={hoy} /></label>
                <label>Método<select name="metodo" defaultValue={g.metodo ?? "transferencia"}>{METODOS.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
                <label>Categoría<select name="categoria" defaultValue={g.categoria}>{!CATEGORIAS[g.categoria] && <option value={g.categoria}>{categoriaLabel(g.categoria)}</option>}{Object.entries(CATEGORIAS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                <label className="wide">Concepto<input name="concepto" defaultValue={g.concepto} /></label>
                <div style={{ gridColumn: "1 / -1", display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <BotonEnviar className="btn small" confirmar="¿Guardar los cambios de este gasto?">{g.por_confirmar ? "Guardar y confirmar" : "Guardar cambios"}</BotonEnviar>
                </div>
              </form>
              <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
                {g.por_confirmar && <form action={confirmarGastos}><input type="hidden" name="id" value={g.id} /><input type="hidden" name="mes" value={mes} /><input type="hidden" name="volver" value={`${volver}#gastos`} /><BotonEnviar className="btn small secondary">Confirmar así</BotonEnviar></form>}
                <form action={borrarGasto}><input type="hidden" name="id" value={g.id} /><input type="hidden" name="mes" value={mes} /><input type="hidden" name="volver" value={`${volver}#gastos`} /><Confirmar mensaje={`¿Quitar el gasto "${g.concepto}" de ${mxn(g.monto)}?`}>Quitar</Confirmar></form>
              </div>
            </details>
          ))}
        </div>

        <details id="recurrentes" className="acc" style={{ marginTop: 8, borderTop: "1px solid var(--line)" }}>
          <summary><span className="acc-title"><b>Lo que pago cada mes</b><span className="muted">{recurrentes.filter((r) => r.activo).length} gastos · se crean solos cada mes para que solo los confirmes</span></span></summary>
          <div style={{ padding: "0 4px 12px" }}>
            {recurrentes.map((r) => (
              <form key={r.id} action={guardarRecurrente} className="form-grid" style={{ borderTop: "1px solid var(--line)", paddingTop: 8, marginTop: 8 }}>
                <input type="hidden" name="id" value={r.id} /><input type="hidden" name="volver" value={`${volver}#recurrentes`} />
                <label className="wide">Concepto<input name="concepto" defaultValue={r.concepto} /></label>
                <label>Monto<input name="monto" inputMode="decimal" defaultValue={r.monto} /></label>
                <label>Categoría<select name="categoria" defaultValue={r.categoria}>{Object.entries(CATEGORIAS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
                <label>¿Sigue?<select name="activo" defaultValue={r.activo ? "on" : "off"}><option value="on">Sí, cada mes</option><option value="off">Ya no</option></select></label>
                <div style={{ alignSelf: "end" }}><BotonEnviar className="btn small secondary">Guardar</BotonEnviar></div>
                {r.desde > mesActual && <p className="muted" style={{ gridColumn: "1 / -1", margin: 0 }}>Empieza en {nombreMes(r.desde).toLowerCase()}.</p>}
              </form>
            ))}
            <form action={guardarRecurrente} className="form-grid" style={{ borderTop: "1px dashed var(--line)", paddingTop: 8, marginTop: 8 }}>
              <input type="hidden" name="volver" value={`${volver}#recurrentes`} />
              <label className="wide">Nuevo: concepto<input name="concepto" placeholder="Ej. Sueldo de bodega" required /></label>
              <label>Monto al mes<input name="monto" inputMode="decimal" required placeholder="0" /></label>
              <label>Categoría<select name="categoria" defaultValue="sueldos">{Object.entries(CATEGORIAS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <div style={{ alignSelf: "end" }}><BotonEnviar className="btn small">Agregar</BotonEnviar></div>
            </form>
          </div>
        </details>

        <details id="retiros" className="acc" style={{ marginTop: 8, borderTop: "1px solid var(--line)" }}>
          <summary><span className="acc-title"><b>Retiros del dueño · {mxn(totalRetiros)}</b><span className="muted">lo que sacas para ti: NO es gasto y no baja la utilidad</span></span></summary>
          <div style={{ padding: "0 4px 12px" }}>
            {retiros.map((r) => (
              <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "6px 0", borderTop: "1px solid var(--line)" }}>
                <span className="muted" style={{ minWidth: 50 }}>{fechaCorta(r.fecha)}</span>
                <span style={{ flex: "1 1 120px" }}>{r.nota ?? "Retiro"}{r.metodo ? <span className="muted"> · {r.metodo}</span> : null}</span>
                <b>{mxn(r.monto)}</b>
                <form action={borrarRetiro}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="volver" value={`${volver}#retiros`} /><Confirmar mensaje={`¿Quitar el retiro de ${mxn(r.monto)}?`}>Quitar</Confirmar></form>
              </div>
            ))}
            <form action={agregarRetiro} className="form-grid" style={{ marginTop: 8 }}>
              <input type="hidden" name="volver" value={`${volver}#retiros`} />
              <label>Monto<input name="monto" inputMode="decimal" required placeholder="0" /></label>
              <label>Fecha<input type="date" name="fecha" defaultValue={mes === mesActual ? hoy : mes} max={hoy} /></label>
              <label>Método<select name="metodo" defaultValue="transferencia">{METODOS.map((m) => <option key={m} value={m}>{m}</option>)}</select></label>
              <label>Nota<input name="nota" placeholder="Opcional" /></label>
              <div style={{ gridColumn: "1 / -1" }}><BotonEnviar className="btn small">Registrar retiro</BotonEnviar></div>
            </form>
          </div>
        </details>
      </div>
          </>
        ) },
        { clave: "proveedores-y-compras", titulo: "Proveedores", cuenta: deuda > 0 ? mxn(deuda) : undefined, alerta: vencido > 0, contenido: (
          <>
      {/* ================================================================ PROVEEDORES */}
      <AlertaCompras />
      <div className="card" style={{ marginBottom: 14 }}>
        <div className="kpi-row">
          <div className="kpi"><div className="label">Le debes a proveedores</div><div className="value" style={{ color: deuda > 0 ? "var(--alarm)" : undefined }}>{mxn(deuda)}</div></div>
          <div className="kpi"><div className="label">Vencido</div><div className="value" style={{ color: vencido > 0 ? "var(--alarm)" : undefined }}>{mxn(vencido)}</div></div>
          <div className="kpi"><div className="label">Compras de {mesCorto}</div><div className="value">{mxn(fichas.reduce((a, f) => a + f.comprasMes, 0))}</div></div>
          <div className="kpi"><div className="label">Pagos de {mesCorto}</div><div className="value">{mxn(fichas.reduce((a, f) => a + f.pagosMes, 0))}</div></div>
        </div>
      </div>
      {proveedores.length > 0 && (
        <>
          <details className="card acc" style={{ marginBottom: 14 }}>
            <summary><span className="acc-title"><b>Registrar compra a proveedor</b><span className="muted">oro por kilataje, cuánto pagaste hoy</span></span></summary>
            <div style={{ padding: "0 16px 16px" }}><FormCompra proveedores={provForm} hoy={hoy} volver={volver} /></div>
          </details>
          <details className="card acc" style={{ marginBottom: 14 }}>
            <summary><span className="acc-title"><b>Registrar pago a proveedor</b><span className="muted">abono o liquidación</span></span></summary>
            <div style={{ padding: "0 16px 16px" }}><FormPago proveedores={provForm} hoy={hoy} volver={volver} /></div>
          </details>
        </>
      )}

      <h2 id="proveedores" style={{ margin: "4px 0 10px" }}>Proveedores <span className="muted">· toca uno para ver su historial, abonar o registrar llegadas</span></h2>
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
            {porRecibir.length > 0 && <div style={{ marginTop: 6 }}><span className="tag bad">{porRecibir.length === 1 ? "1 compra" : `${num(porRecibir.length)} compras`} por recibir · {mxn(porRecibir.reduce((a, m) => a + Number(m.monto), 0))}</span></div>}
          </Link>
        ))}
        {visibles.length === 0 && <p className="muted">Sin proveedores. Agrega uno abajo.</p>}
      </div>

      <details className="card acc" style={{ marginBottom: 14 }} open={proveedores.length === 0}>
        <summary><span className="acc-title"><b>Nuevo proveedor</b><span className="muted">oro, piezas, cajas, servicios…</span></span></summary>
        <form action={crearProveedor} className="form-grid" style={{ padding: "0 16px 16px" }}>
          <label>Nombre<input name="nombre" required placeholder="Ej. Dinasti" /></label>
          <label>Contacto<input name="contacto" placeholder="Persona" /></label>
          <label>Teléfono<input name="telefono" inputMode="tel" placeholder="55 ..." /></label>
          <label>Días de crédito<input name="plazo_dias" inputMode="numeric" placeholder="Ej. 60" /></label>
          <label className="wide">Notas<input name="notas" placeholder="Qué le compras, condiciones…" /></label>
          <div style={{ gridColumn: "1 / -1" }}><BotonEnviar>Crear proveedor</BotonEnviar></div>
        </form>
      </details>
          </>
        ) },
      ]} />
    </>
  );
}
