import Link from "next/link";
import { VerColumnas } from "@/components/VerColumnas";
import { Pestanas } from "@/components/Pestanas";
import { createClient } from "@/lib/supabase/server";
import { addDays, fechaCorta, mxn, num, todayCdmx } from "@/lib/format";
import { TablaPorPaginas } from "@/components/TablaPorPaginas";
import { leer } from "@/lib/cache";

export const dynamic = "force-dynamic";

const RANGOS = [7, 30, 90, 365];

export default async function VentasPage({ searchParams }: { searchParams: Promise<{ dias?: string }> }) {
  const { dias: diasParam } = await searchParams;
  const dias = RANGOS.includes(Number(diasParam)) ? Number(diasParam) : 30;
  const hoy = todayCdmx();
  const desde = addDays(hoy, -(dias - 1));
  const supabase = await createClient();
  const [prods, porDia, resumen, ultNoReventa, devDia, meses, devMeses, cubiertas] = await Promise.all([
    leer(supabase.rpc("ventas_por_producto", { p_desde: desde, p_hasta: hoy })),
    leer(supabase.rpc("ventas_por_dia", { p_desde: desde, p_hasta: hoy })),
    leer(supabase.rpc("ventas_resumen", { p_desde: desde, p_hasta: hoy })),
    // Última venta que NO fue reventa: desde el día siguiente todo es reventa (sin comisión)
    supabase.from("v_ordenes").select("fecha").eq("status", "paid").neq("modo", "reventa").order("fecha", { ascending: false }).limit(1).maybeSingle(),
    // Cobrado que después se canceló o devolvió (el dinero entró y se regresó), por día de la venta.
    leer(supabase.rpc("ventas_devueltas_por_dia", { p_desde: desde, p_hasta: hoy })),
    leer(supabase.rpc("ventas_por_mes", { p_meses: 8 })),
    leer(supabase.rpc("ventas_devueltas_por_dia", { p_desde: `${Number(hoy.slice(0, 4)) - 1}${hoy.slice(4, 8)}01`, p_hasta: hoy })),
    // Ventas donde ML cubrió el reclamo y liberó el dinero (cuentan como cobradas).
    supabase.from("v_ordenes").select("fecha,neto_recibido").eq("cubierto_ml", true).eq("status", "paid").gte("fecha", `${Number(hoy.slice(0, 4)) - 1}${hoy.slice(4, 8)}01`),
  ]);
  const desdeReventa = ultNoReventa.data?.fecha ? addDays(String(ultNoReventa.data.fecha), 1) : null;
  type Dev = { fecha: string; ordenes: number; cobrado: number; depositado: number };
  const devPorDia = new Map(((devDia.data ?? []) as Dev[]).map((d) => [d.fecha, d]));
  const devTotal = ((devDia.data ?? []) as Dev[]).reduce((a, d) => ({ n: a.n + Number(d.ordenes), m: a.m + Number(d.cobrado) }), { n: 0, m: 0 });
  const devMes = new Map<string, { n: number; m: number }>();
  for (const d of (devMeses.data ?? []) as Dev[]) {
    const k = d.fecha.slice(0, 7);
    const c = devMes.get(k) ?? { n: 0, m: 0 };
    devMes.set(k, { n: c.n + Number(d.ordenes), m: c.m + Number(d.cobrado) });
  }
  const cubMes = new Map<string, number>();
  let cubRango = 0;
  for (const c of (cubiertas.data ?? []) as { fecha: string; neto_recibido: number }[]) {
    cubMes.set(c.fecha.slice(0, 7), (cubMes.get(c.fecha.slice(0, 7)) ?? 0) + Number(c.neto_recibido));
    if (c.fecha >= desde) cubRango += Number(c.neto_recibido);
  }
  type Mes = { mes: string; ordenes: number; piezas: number; venta: number; neto_recibido: number };
  const listaMeses = ((meses.data ?? []) as Mes[]).slice().sort((a, b) => a.mes.localeCompare(b.mes));
  const base = listaMeses[0];
  const pctVs = (a: number, b: number | undefined) => (b && b > 0 ? `${a >= b ? "+" : ""}${(((a - b) / b) * 100).toFixed(0)}%` : "—");
  const NOMBRE_MES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const nombreMes = (m: string) => `${NOMBRE_MES[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;
  const r = resumen.data?.[0] ?? { ordenes: 0, piezas: 0, venta: 0, comision: 0, envio: 0, canceladas: 0, ret_iva: 0, ret_isr: 0, cupon: 0, neto_recibido: 0, con_pago: 0, reventa_ordenes: 0, reventa_piezas: 0, reventa_venta: 0, estimadas: 0, devueltas: 0, devueltas_monto: 0, en_disputa: 0, disputa_monto: 0 };
  const totalVenta = Number(r.venta) || 1;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Ventas</h1>
          <div className="muted">Solo órdenes pagadas · del {fechaCorta(desde)} al {fechaCorta(hoy)}</div>
        </div>
        <div className="chips">
          {RANGOS.map((d) => (
            <Link key={d} href={`/ventas?dias=${d}`} className={`chip ${d === dias ? "active" : ""}`}>{d === 365 ? "1 año" : `${d} días`}</Link>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="kpi-row">
          <div className="kpi"><div className="label">Venta</div><div className="value">{mxn(r.venta)}</div></div>
          <div className="kpi"><div className="label">Piezas</div><div className="value">{num(r.piezas)}</div></div>
          <div className="kpi"><div className="label">Órdenes</div><div className="value">{num(r.ordenes)}</div></div>
          <div className="kpi"><div className="label">Comisión ML</div><div className="value">{mxn(r.comision)}</div>{desdeReventa && desdeReventa <= hoy && Number(r.reventa_ordenes) > 0 ? <div className="sub">desde el {fechaCorta(desdeReventa)} el 100% de tus ventas es reventa: ML no cobra comisión ni retiene impuestos en reventa, por eso sale $0</div> : null}</div>
          <div className="kpi"><div className="label">Envíos</div><div className="value">{mxn(r.envio)}</div></div>
          <div className="kpi"><div className="label">Retención IVA</div><div className="value">{mxn(r.ret_iva)}</div></div>
          <div className="kpi"><div className="label">Retención ISR</div><div className="value">{mxn(r.ret_isr)}</div></div>
          <div className="kpi"><div className="label">Cupones</div><div className="value">{mxn(r.cupon)}</div></div>
          <div className="kpi"><div className="label">Te depositaron</div><div className="value">{mxn(r.neto_recibido)}</div><div className="sub">{num(r.con_pago)} de {num(r.ordenes)} órdenes con cargos reales{Number(r.estimadas) > 0 ? ` · ${num(r.estimadas)} estimadas` : ""}{cubRango > 0 ? ` · incluye ${mxn(cubRango)} de ventas con reclamo que ML cubrió y te pagó` : ""}</div></div>
          {Number(r.reventa_ordenes) > 0 && <div className="kpi"><div className="label">Reventa</div><div className="value">{num(r.reventa_piezas)}</div><div className="sub">piezas · {mxn(r.reventa_venta)} · sin comisión ni retenciones, precio con descuento</div></div>}
          <div className="kpi"><div className="label">Canceladas y devueltas</div><div className="value">{num(r.canceladas)}</div>{Number(r.devueltas) > 0 && <div className="sub">{num(r.devueltas)} devueltas después de pagar · {mxn(r.devueltas_monto)} reembolsados</div>}</div>
          {devTotal.n > 0 && <div className="kpi"><div className="label">Cobrado y luego devuelto</div><div className="value">{mxn(devTotal.m)}</div><div className="sub">{num(devTotal.n)} órdenes que pagaron y después se cancelaron o devolvieron; ese dinero ya no es tuyo</div></div>}
          {Number(r.en_disputa) > 0 && <div className="kpi"><div className="label">En disputa</div><div className="value">{mxn(r.disputa_monto)}</div><div className="sub">{num(r.en_disputa)} ventas con reclamo abierto; Mercado Pago retiene el dinero hasta resolverlo</div></div>}
        </div>
      </div>

      <div style={{ marginTop: 14 }}>
      <Pestanas pestanas={[
        { clave: "por-mes", titulo: "Por mes", cuenta: listaMeses.length, contenido: (
      <div className="card tight">
        <h2>Por mes · venta contra lo que te depositaron</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Con la reventa, ML cobra menos al comprador pero no te quita comisión ni retenciones: la venta baja más que el depósito. Compara por lo depositado.
        </p>
        <div className="tbl-wrap">
          <VerColumnas /><table className="mh-3 mh-6 mh-7">
            <thead><tr>
              <th>Mes</th><th className="num">Piezas</th><th className="num">Venta</th><th className="num">vs {base ? nombreMes(base.mes) : "—"}</th>
              <th className="num">Depositado</th><th className="num">vs {base ? nombreMes(base.mes) : "—"}</th><th className="num">Cubierto por ML</th><th className="num">Cobrado y devuelto</th>
            </tr></thead>
            <tbody>
              {listaMeses.slice().reverse().map((m) => {
                const k = m.mes.slice(0, 7);
                return (
                  <tr key={m.mes}>
                    <td>{nombreMes(m.mes)}{k === hoy.slice(0, 7) ? " (en curso)" : ""}</td>
                    <td className="num">{num(m.piezas)}</td>
                    <td className="num">{mxn(m.venta)}</td>
                    <td className="num">{pctVs(Number(m.venta), base ? Number(base.venta) : undefined)}</td>
                    <td className="num"><b>{mxn(m.neto_recibido)}</b></td>
                    <td className="num">{pctVs(Number(m.neto_recibido), base ? Number(base.neto_recibido) : undefined)}</td>
                    <td className="num">{cubMes.get(k) ? mxn(cubMes.get(k)) : "—"}</td>
                    <td className="num">{devMes.get(k) ? `${mxn(devMes.get(k)!.m)} (${num(devMes.get(k)!.n)})` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="muted" style={{ marginBottom: 0, fontSize: 12 }}>
          “Cubierto por ML”: ventas con reclamo donde ML le regresó el dinero al comprador con su protección y a ti te lo liberó; ya cuentan en lo depositado.
          “Cobrado y devuelto”: el comprador pagó y después se canceló o devolvió (entre paréntesis, órdenes); no cuenta en la venta.
        </p>
      </div>
        ) },
        { clave: "por-producto", titulo: "Por producto", cuenta: ((prods.data ?? []) as unknown[]).length, contenido: (
        <div className="card tight">
          <h2>Por producto</h2>
          <TablaPorPaginas><div className="tbl-wrap">
            <table>
              <thead><tr><th>Producto</th><th className="num">Piezas</th><th className="num">Venta</th><th className="num">% del total</th></tr></thead>
              <tbody>
                {((prods.data ?? []) as { product_id: number | null; producto: string; piezas: number; venta: number }[]).map((p) => (
                  <tr key={p.producto}>
                    <td>{p.product_id ? <Link href={`/ventas/${p.product_id}?dias=${dias}`}>{p.producto}</Link> : p.producto}</td>
                    <td className="num">{num(p.piezas)}</td>
                    <td className="num">{mxn(p.venta)}</td>
                    <td className="num">{((Number(p.venta) / totalVenta) * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div></TablaPorPaginas>
        </div>
        ) },
        { clave: "por-dia", titulo: "Por día", cuenta: ((porDia.data ?? []) as unknown[]).length, contenido: (
        <div className="card tight">
          <h2>Por día</h2>
          <TablaPorPaginas><div className="tbl-wrap">
            <VerColumnas /><table className="mh-2 mh-5 mh-6 mh-7">
              <thead><tr><th>Día</th><th className="num">Órdenes</th><th className="num">Piezas</th><th className="num">Venta</th><th className="num">Comisión</th><th className="num">IVA</th><th className="num">ISR</th><th className="num">Depositado</th><th className="num">Cobrado y devuelto</th></tr></thead>
              <tbody>
                {((porDia.data ?? []) as { fecha: string; ordenes: number; piezas: number; venta: number; comision: number; ret_iva: number; ret_isr: number; neto_recibido: number }[]).slice().reverse().map((d) => (
                  <tr key={d.fecha}>
                    <td>{fechaCorta(d.fecha)}</td>
                    <td className="num">{num(d.ordenes)}</td>
                    <td className="num">{num(d.piezas)}</td>
                    <td className="num">{mxn(d.venta)}</td>
                    <td className="num">{mxn(d.comision)}</td>
                    <td className="num">{mxn(d.ret_iva)}</td>
                    <td className="num">{mxn(d.ret_isr)}</td>
                    <td className="num">{mxn(d.neto_recibido)}</td>
                    <td className="num">{devPorDia.get(d.fecha) ? mxn(devPorDia.get(d.fecha)!.cobrado) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div></TablaPorPaginas>
        </div>
        ) },
      ]} />
      </div>
    </>
  );
}
