import Link from "next/link";
import { VerColumnas } from "@/components/VerColumnas";
import { Pestanas } from "@/components/Pestanas";
import { createClient } from "@/lib/supabase/server";
import { addDays, dec1, fechaCorta, mxn, num, pct, todayCdmx } from "@/lib/format";
import { BISUTERIA, calcularFila, esBisuteria, listaMeses, recalcularIndicadores, sugerirPedido, temporadasEn, COBERTURA_TOP, TOP_SELLERS, type FilaCalculada, type FilaReporte, type ProductoSugerido, type VarianteSugerida, type VarianteVenta } from "@/lib/reporte";
import { leer } from "@/lib/cache";

export const dynamic = "force-dynamic";
const RANGOS = [60, 90, 180];
const COBERTURAS = [45, 60, 90, 120];

type MesResumen = { mes: string; neto_recibido: number };

export default async function PedidoPage({ searchParams }: { searchParams: Promise<{ dias?: string; presupuesto?: string; cob?: string }> }) {
  const { dias: diasParam, presupuesto: presuParam, cob: cobParam } = await searchParams;
  const dias = RANGOS.includes(Number(diasParam)) ? Number(diasParam) : 90;
  const hoy = todayCdmx();
  const desde = addDays(hoy, -(dias - 1));
  const meses = listaMeses(hoy, Math.ceil(dias / 30) + 1);
  const supabase = await createClient();
  const mesAntIso = (() => { const d = new Date(hoy.slice(0, 7) + "-01T12:00:00"); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7) + "-01"; })();
  const [reps, pubs, vars, cfg, porMes, comprasRes, oroProv] = await Promise.all([
    Promise.all(meses.map((m) => leer(supabase.rpc("reporte_mensual", { p_mes: m.mes })))),
    Promise.all(meses.map((m) => leer(supabase.rpc("publicidad_mes", { p_mes: m.mes })))),
    leer(supabase.rpc("ventas_variantes_todas", { p_desde: desde, p_hasta: hoy })),
    supabase.from("settings").select("key,value").in("key", ["presupuesto", "lead_time_days", "buffer_days", "gastos_fijos"]),
    leer(supabase.rpc("ventas_por_mes", { p_meses: 4 })),
    // Compras a proveedores de ZAHAV (los que venden oro) del mes pasado y de este, para compararlas con el presupuesto.
    supabase.from("proveedor_movimientos").select("fecha,monto,proveedores(nombre)").eq("tipo", "compra").gte("fecha", mesAntIso),
    supabase.from("products").select("proveedor").eq("active", true).not("kilates", "is", null),
  ]);
  for (const r of reps) if (r.error) throw new Error(r.error.message);
  if (vars.error) throw new Error(vars.error.message);

  const setting = (k: string) => (cfg.data ?? []).find((r) => r.key === k)?.value;
  const presuCfg = (setting("presupuesto") ?? {}) as { pct_recibido?: number; fijo?: number };
  const leadTime = Number(setting("lead_time_days") ?? 30) || 30;
  const buffer = Number(setting("buffer_days") ?? 30) || 30;
  const fijos = (setting("gastos_fijos") ?? {}) as Record<string, number>;
  const totalFijos = Object.values(fijos).reduce((a, v) => a + (Number(v) || 0), 0);

  // Lo que te depositan al mes: promedio de los últimos 3 meses completos
  const mesActual = hoy.slice(0, 7) + "-01";
  const completos = ((porMes.data ?? []) as MesResumen[]).filter((m) => m.mes !== mesActual).slice(0, 3);
  const recibidoProm = completos.length ? completos.reduce((a, m) => a + Number(m.neto_recibido), 0) / completos.length : 0;
  const pctPresu = Number(presuCfg.pct_recibido ?? 60) || 60;
  const presupuestoAuto = Number(presuCfg.fijo) > 0 ? Number(presuCfg.fijo) : Math.round((recibidoProm * pctPresu) / 100);
  const presupuesto = Number(presuParam) > 0 ? Number(presuParam) : presupuestoAuto;
  const provOro = new Set(((oroProv.data ?? []) as { proveedor: string }[]).map((p) => p.proveedor));
  const compras = ((comprasRes.data ?? []) as unknown as { fecha: string; monto: number; proveedores: { nombre: string } | null }[]).filter((c) => provOro.has(c.proveedores?.nombre ?? ""));
  const compradoMes = compras.filter((c) => c.fecha >= mesActual).reduce((a, c) => a + Number(c.monto), 0);
  const compradoAnt = compras.filter((c) => c.fecha < mesActual).reduce((a, c) => a + Number(c.monto), 0);

  // Fila por producto: costo y stock del mes actual, ventas y utilidad acumuladas del periodo (cada mes con su precio de oro)
  const base = new Map<number, FilaCalculada>();
  for (const r of (reps[0].data ?? []) as FilaReporte[]) {
    const f = calcularFila(r, meses[0].mes);
    base.set(f.product_id, { ...f, piezas: 0, venta: 0, comision: 0, envio: 0, ret_iva: 0, ret_isr: 0, cupon: 0, recibido: 0, gastos: 0, insumos: 0, publicidad: 0, utilidad_bruta: 0, utilidad_neta: 0, dias_con_venta: 0 });
  }
  reps.forEach((rep, i) => {
    const pub = new Map<number, number>();
    for (const x of (pubs[i].data ?? []) as { product_id: number | null; cost: number }[]) if (x.product_id != null) pub.set(x.product_id, Number(x.cost));
    for (const r of (rep.data ?? []) as FilaReporte[]) {
      const f = calcularFila({ ...r, publicidad: pub.get(r.product_id) ?? 0 }, meses[i].mes);
      const b = base.get(f.product_id);
      if (!b) continue;
      // el periodo empieza en `desde`: el mes más viejo entra solo en la parte proporcional
      const inicioMes = meses[i].mes;
      const finMes = i === 0 ? hoy : addDays(meses[i - 1].mes, -1);
      const diasMes = Math.max(1, Math.round((Date.parse(finMes) - Date.parse(inicioMes)) / 86400000) + 1);
      const diasDentro = Math.max(0, Math.round((Date.parse(finMes) - Date.parse(inicioMes < desde ? desde : inicioMes)) / 86400000) + 1);
      const k = Math.min(1, diasDentro / diasMes);
      if (k <= 0) continue;
      b.piezas += f.piezas * k; b.venta = Number(b.venta) + Number(f.venta) * k; b.recibido += f.recibido * k;
      b.gastos += f.gastos * k; b.insumos += f.insumos * k; b.publicidad += f.publicidad * k; b.utilidad_bruta += f.utilidad_bruta * k; b.utilidad_neta += f.utilidad_neta * k;
      b.dias_con_venta = Number(b.dias_con_venta) + Number(f.dias_con_venta) * k;
    }
  });
  const filas = [...base.values()].filter((f) => f.activo || f.piezas > 0).map(recalcularIndicadores);
  const variantes = (vars.data ?? []) as VarianteVenta[];
  const coberturaCfg = leadTime + buffer;
  const cobertura = COBERTURAS.includes(Number(cobParam)) ? Number(cobParam) : coberturaCfg;
  const q = (extra: Record<string, string | number>) => {
    const sp = new URLSearchParams({ dias: String(dias), ...(Number(presuParam) > 0 ? { presupuesto: String(presuParam) } : {}), ...(cobertura !== coberturaCfg ? { cob: String(cobertura) } : {}) });
    for (const [k, v] of Object.entries(extra)) sp.set(k, String(v));
    return `/pedido?${sp.toString()}`;
  };
  // La bisutería de volumen (China) no compite con ZAHAV por el presupuesto ni por los top sellers: se calcula aparte, sin tope.
  const res = sugerirPedido(filas.filter((f) => !esBisuteria(f.categoria)), variantes, { dias, hoy, cobertura, presupuesto });
  const filasBisu = filas.filter((f) => esBisuteria(f.categoria));
  const resBisu = sugerirPedido(filasBisu, variantes, { dias, hoy, cobertura, presupuesto: Number.POSITIVE_INFINITY });
  const bisu = resBisu.productos.concat(resBisu.excluidos).sort((a, b) => a.fila.sort_order - b.fila.sort_order);

  const perdiendo = res.productos.concat(res.excluidos).filter((x) => x.demanda_bloqueada > 0.15 && x.utilidad_pieza > 0).sort((a, b) => b.ritmo * b.demanda_bloqueada * b.utilidad_pieza - a.ritmo * a.demanda_bloqueada * a.utilidad_pieza).slice(0, 8);
  const utilidadDiariaPerdida = perdiendo.reduce((a, x) => a + x.ritmo * x.demanda_bloqueada * x.utilidad_pieza, 0);
  const haySnapshots = variantes.some((v) => v.dias_snapshot >= 14);
  const temporadas = temporadasEn(addDays(hoy, 1), Math.max(cobertura, COBERTURA_TOP));
  const coberturaTop = Math.max(cobertura, COBERTURA_TOP);
  // Una fila por producto + color top seller, solo con las tallas de ese color
  const tops = res.productos.concat(res.excluidos).flatMap((x) => x.colores_top.map((color) => {
    const vs = x.variantes.filter((v) => v.color === color);
    const suma = (f: (v: VarianteSugerida) => number) => vs.reduce((a, v) => a + f(v), 0);
    const ritmo = suma((v) => v.ritmo);
    const enFull = suma((v) => (v.available ?? 0) + (v.in_transit ?? 0));
    const casa = suma((v) => v.casa);
    const sugerido = suma((v) => v.sugerido);
    return {
      x, color, vs, ritmo, ritmo_obs: suma((v) => v.ritmo_obs), piezas: suma((v) => v.piezas), objetivo: suma((v) => v.objetivo),
      enFull, casa, alcanza: ritmo > 0 ? (enFull + casa) / ritmo : null, sugerido,
      motivo: sugerido > 0 ? "" : x.motivo && !x.motivo.startsWith("Stock suficiente") ? x.motivo : "Stock suficiente en todas las tallas de este color.",
    };
  })).sort((a, b) => b.piezas - a.piezas);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Qué pedir</h1>
          <div className="muted">Dónde vale la pena invertir: utilidad real por pieza × ritmo de venta, corrigiendo las tallas que estuvieron agotadas. Del {fechaCorta(desde)} al {fechaCorta(hoy)}.</div>
        </div>
        <div className="chips">
          {RANGOS.map((d) => <Link key={d} href={q({ dias: d })} className={`chip ${d === dias ? "active" : ""}`}>{d} días</Link>)}
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="kpi-row">
          <div className="kpi"><div className="label">Te depositan al mes</div><div className="value">{mxn(recibidoProm)}</div><div className="sub">promedio {completos.length} meses completos</div></div>
          <div className="kpi"><div className="label">Presupuesto de compra</div><div className="value">{mxn(presupuesto)}</div><div className="sub">{Number(presuParam) > 0 ? "monto que escribiste" : Number(presuCfg.fijo) > 0 ? "monto fijo en Configuración" : `${pctPresu}% de lo depositado`}{totalFijos > 0 ? ` · gastos fijos ${mxn(totalFijos)}` : ""}</div></div>
          <div className="kpi"><div className="label">Pedido sugerido</div><div className="value">{mxn(res.total)}</div><div className="sub">{num(res.productos.reduce((a, x) => a + x.sugerido, 0))} piezas en {res.productos.length} productos</div></div>
          <div className="kpi"><div className="label">Utilidad esperada</div><div className="value">{mxn(res.utilidad)}</div><div className="sub">al vender ese pedido, con la utilidad neta real del periodo</div></div>
          <div className="kpi"><div className="label">Cobertura objetivo</div><div className="value">{cobertura} días</div><div className="sub">{cobertura === coberturaCfg ? `${leadTime} de entrega + ${buffer} de colchón` : "prueba; la configurada es " + coberturaCfg}{cobertura < COBERTURA_TOP ? ` · top sellers ${COBERTURA_TOP} días` : ""}</div></div>
        </div>
        {(compradoMes > 0 || compradoAnt > presupuestoAuto) && (
          <p className={compradoMes >= presupuesto ? "error" : "notice"} style={{ marginTop: 12 }}>
            {compradoMes > 0 && <>Este mes ya compraste {mxn(compradoMes)} a proveedores de oro: {Math.round((compradoMes / Math.max(1, presupuesto)) * 100)}% del presupuesto ({mxn(presupuesto)}). {compradoMes >= presupuesto ? <b>El presupuesto del mes ya se gastó: lo que sugiere esta página sería además de eso.</b> : <>Te quedan {mxn(presupuesto - compradoMes)}.</>} </>}
            {compradoAnt > presupuestoAuto && <>El mes pasado compraste {mxn(compradoAnt)}, {Math.round((compradoAnt / Math.max(1, presupuestoAuto)) * 100)}% del presupuesto de hoy ({mxn(presupuestoAuto)}).</>}
            {" "}Las compras se registran en <Link href="/gastos" prefetch={false} style={{ textDecoration: "underline" }}>Gastos y proveedores</Link>.
          </p>
        )}
        {temporadas.length > 0 && (
          <p className="notice" style={{ marginTop: 12 }}>
            {temporadas.map((t, i) => {
              const pedirAntes = addDays(t.desde, -leadTime);
              return (
                <span key={t.nombre + t.desde}>
                  {i > 0 && " · "}<b>{t.nombre} ×{t.factor}</b> del {fechaCorta(t.desde)} al {fechaCorta(t.hasta)}: {t.factor < 1 ? `se vende menos: esos días cuentan ×${t.factor} en el pedido` : `la venta de esos días ya se cuenta ${t.factor === 2 ? "doble" : `×${t.factor}`} en el pedido`}
                  {pedirAntes > hoy ? `; para tener el stock a tiempo pide a más tardar el ${fechaCorta(pedirAntes)}` : pedirAntes <= hoy && t.desde > hoy ? "; ya estás dentro del tiempo de entrega, pide hoy" : ""}.
                </span>
              );
            })}
          </p>
        )}
        {presupuesto - res.total > 1000 && (
          <p className="notice" style={{ marginTop: 12, background: "var(--calm-bg)", color: "var(--calm)" }}>
            Con la cobertura de {cobertura} días te sobran {mxn(presupuesto - res.total)} del presupuesto: tienes stock suficiente en la mayoría de los productos. Puedes guardarlos o ver qué pedirías con más cobertura:
            {" "}{COBERTURAS.filter((c) => c !== cobertura).map((c) => <Link key={c} href={q({ cob: c })} className="chip" style={{ marginLeft: 6 }}>{c} días</Link>)}
          </p>
        )}
        <form method="get" className="inline" style={{ marginTop: 12, flexWrap: "wrap" }}>
          <input type="hidden" name="dias" value={dias} />
          {cobertura !== coberturaCfg && <input type="hidden" name="cob" value={cobertura} />}
          <span className="muted">Probar con otro presupuesto:</span>
          <input name="presupuesto" type="number" step="1000" min="0" placeholder={String(presupuestoAuto)} defaultValue={Number(presuParam) > 0 ? presuParam : ""} />
          <button className="btn small secondary" type="submit">Recalcular</button>
          <span className="muted">· el porcentaje y los días se cambian en <Link href="/config">Configuración</Link></span>
        </form>
      </div>

      <Pestanas inicial="pedido-sugerido" pestanas={[
        { clave: "pedido-sugerido", titulo: "Pedido sugerido", cuenta: res.productos.length, contenido: (
      <div className="card tight">
        <h2>Pedido sugerido <span className="muted">· ordenado por utilidad diaria en juego; abre cada producto para ver tallas</span></h2>
        {res.productos.length === 0 && <p className="muted" style={{ padding: "0 18px 16px" }}>Con este presupuesto no alcanza para reponer nada, o no hay faltantes. Prueba con otro monto arriba.</p>}
        {res.productos.map((x) => <FilaPedido key={x.fila.product_id} x={x} dias={dias} />)}
      </div>
        ) },
        { clave: "top-sellers", titulo: "Top sellers", cuenta: tops.length, contenido: tops.length > 0 && (
        <div className="card tight">
          <h2>Top sellers <span className="muted">· tus {TOP_SELLERS} combinaciones de producto y color más vendidas: se cubren {coberturaTop} días de venta{temporadas.length > 0 ? ` (con ${temporadas.map((t) => `${t.nombre} ×${t.factor}`).join(", ")})` : ""} y reciben presupuesto antes que todo lo demás</span></h2>
          <div className="tbl-wrap">
            <VerColumnas /><table className="compact mh-3 mh-4 mh-7 mh-8 mh-10">
              <thead><tr><th>Producto</th><th className="num">Vende/mes</th><th className="num">Venta a cubrir</th><th className="num">Stock (Full + bodega)</th><th className="num">Alcanza</th><th className="num">Pedir</th><th className="num">Costo</th><th className="num">Oro</th><th>Tallas a pedir</th><th>Mandar a Full desde bodega</th></tr></thead>
              <tbody>
                {tops.map((t) => {
                  const aFull = t.vs.filter((v) => v.mandar_a_full);
                  const gramos = t.x.fila.grams != null ? Number(t.x.fila.grams) * t.sugerido : 0;
                  return (
                    <tr key={`${t.x.fila.product_id}-${t.color}`}>
                      <td><Link href={`/ventas/${t.x.fila.product_id}`}><b>{t.x.fila.producto}</b></Link>{t.color && <> · {t.color}</>}</td>
                      <td className="num">{num(Math.round(t.ritmo_obs * 30))}{t.ritmo > t.ritmo_obs * 1.05 && <span className="muted"> ({num(Math.round(t.ritmo * 30))} con todas las tallas)</span>}</td>
                      <td className="num">{num(t.objetivo)} pzas<span className="muted"> en {coberturaTop} días</span></td>
                      <td className="num">{num(t.enFull)} + {num(t.casa)}</td>
                      <td className="num">{t.alcanza != null ? `${num(Math.round(t.alcanza))} días` : "—"}</td>
                      <td className="num"><b>{t.sugerido > 0 ? `${num(t.sugerido)} pzas` : "—"}</b></td>
                      <td className="num">{t.sugerido > 0 ? mxn(t.sugerido * t.x.fila.costo_unitario) : "—"}</td>
                      <td className="num">{gramos > 0 ? `${dec1(gramos)} g` : "—"}</td>
                      <td>{t.sugerido > 0 ? tallasTexto(t.vs.filter((v) => v.sugerido > 0), (v) => v.sugerido) : <span className="muted">{t.motivo}</span>}</td>
                      <td>{aFull.length > 0 ? <Link href={`/bodega#p${t.x.fila.product_id}`}>{tallasTexto(aFull, (v) => v.casa)}</Link> : <span className="muted">—</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ padding: "8px 18px" }}>Las tallas se calculan una por una: si sobran piezas en una talla no cubren otra que se está acabando. Solo cuenta el color top seller: los otros colores del mismo producto se piden con la cobertura normal ({cobertura} días) y después de los top sellers, en el pedido sugerido de abajo. Lo que tienes en bodega ya está descontado; si la talla está en cero en Full pero hay en bodega, aparece en &quot;Mandar a Full&quot; en vez de pedirse.</p>
        </div>
        ) },
        { clave: "ventas-perdidas", titulo: "Ventas perdidas", cuenta: perdiendo.length, alerta: true, contenido: perdiendo.length > 0 && (
        <div className="card pendiente">
          <h2>Ventas que estás perdiendo por tallas agotadas <span className="muted">· aprox. {mxn(utilidadDiariaPerdida * 30)} de utilidad al mes</span></h2>
          <div className="tbl-wrap">
            <VerColumnas /><table className="compact mh-2 mh-4 mh-5 mh-6 mh-7">
              <thead><tr><th>Producto</th><th className="num">Demanda en tallas agotadas</th><th className="num">Tallas agotadas</th><th className="num">De esas, en bodega</th><th className="num">Vende/día (real)</th><th className="num">Vendería/día</th><th className="num">Utilidad/pza</th><th className="num">Utilidad perdida/mes</th></tr></thead>
              <tbody>
                {perdiendo.map((x) => (
                  <tr key={x.fila.product_id}>
                    <td><Link href={`/ventas/${x.fila.product_id}`}>{x.fila.producto}</Link></td>
                    <td className="num">{pct(x.demanda_bloqueada)}</td>
                    <td className="num">{num(x.variantes.filter((v) => v.agotada).length)} de {num(x.variantes.filter((v) => v.en_full && v.activa).length)}</td>
                    <td className="num">{x.variantes.some((v) => v.mandar_a_full) ? <Link href={`/bodega#p${x.fila.product_id}`}>{num(x.variantes.filter((v) => v.mandar_a_full).length)} tallas</Link> : "—"}</td>
                    <td className="num">{dec1(x.ritmo_obs)}</td>
                    <td className="num">{dec1(x.ritmo)}</td>
                    <td className="num">{mxn(x.utilidad_pieza)}</td>
                    <td className="num"><b>{mxn(x.ritmo * x.demanda_bloqueada * x.utilidad_pieza * 30)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        ) },
        { clave: "bisuteria", titulo: BISUTERIA, cuenta: bisu.length, contenido: bisu.length > 0 && (
        <div className="card tight">
          <h2>{BISUTERIA} <span className="muted">· proveedor China, aparte de ZAHAV: no usa el presupuesto de arriba ni cuenta como top seller · cubre {cobertura} días de venta · total {mxn(resBisu.total)}</span></h2>
          <div className="tbl-wrap">
            <VerColumnas /><table className="compact mh-2 mh-4 mh-6 mh-8">
              <thead><tr><th>Producto</th><th className="num">Vendidas</th><th className="num">Vende/mes</th><th className="num">Stock (Full + bodega)</th><th className="num">Alcanza</th><th className="num">Utilidad/pza</th><th className="num">Pedir</th><th className="num">Costo</th><th>Colores a pedir</th></tr></thead>
              <tbody>
                {bisu.map((x) => (
                  <tr key={x.fila.product_id} className={x.fila.piezas === 0 ? "dim" : ""}>
                    <td><Link href={`/ventas/${x.fila.product_id}`}><b>{x.fila.producto}</b></Link></td>
                    <td className="num">{num(Math.round(x.fila.piezas))}</td>
                    <td className="num">{num(Math.round(x.ritmo_obs * 30))}</td>
                    <td className="num">{num(x.fila.stock_full + x.fila.stock_transito)} + {num(x.fila.stock_casa)}</td>
                    <td className="num">{x.cobertura_dias != null ? `${num(Math.round(x.cobertura_dias))} días` : "—"}</td>
                    <td className={`num ${x.utilidad_pieza < 0 ? "zero" : ""}`}>{mxn(x.utilidad_pieza)}</td>
                    <td className="num"><b>{x.sugerido > 0 ? `${num(x.sugerido)} pzas` : "—"}</b></td>
                    <td className="num">{x.sugerido > 0 ? mxn(x.costo_pedido) : "—"}</td>
                    <td>{x.sugerido > 0 ? tallasTexto(x.variantes.filter((v) => v.sugerido > 0), (v) => v.sugerido) : <span className="muted">{x.motivo}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        ) },
        { clave: "no-entra", titulo: "Lo que no entra", cuenta: res.excluidos.length, contenido: (
      <details className="card tight acc" open>
        <summary><span className="acc-title"><b>Lo que no entra este mes</b><span className="muted">{res.excluidos.length} productos: stock suficiente, sin ventas, sin margen o sin presupuesto</span></span></summary>
        <div className="tbl-wrap">
          <VerColumnas /><table className="compact mh-3 mh-4 mh-5 mh-6">
            <thead><tr><th>Producto</th><th className="num">Vendidas</th><th className="num">Vende/día</th><th className="num">Utilidad/pza</th><th className="num">% ganancia</th><th className="num">Stock total</th><th className="num">Alcanza</th><th>Motivo</th></tr></thead>
            <tbody>
              {res.excluidos.map((x) => (
                <tr key={x.fila.product_id} className={x.fila.piezas === 0 ? "dim" : ""}>
                  <td><Link href={`/ventas/${x.fila.product_id}`}>{x.fila.producto}</Link></td>
                  <td className="num">{num(Math.round(x.fila.piezas))}</td>
                  <td className="num">{dec1(x.ritmo)}</td>
                  <td className={`num ${x.utilidad_pieza < 0 ? "zero" : ""}`}>{mxn(x.utilidad_pieza)}</td>
                  <td className={`num ${x.fila.roi != null && x.fila.roi < 0 ? "zero" : ""}`}>{x.fila.roi != null ? `${dec1(x.fila.roi * 100)}%` : "—"}</td>
                  <td className="num">{num(x.fila.stock_total)}</td>
                  <td className="num">{x.cobertura_dias != null ? `${num(Math.round(x.cobertura_dias))} días` : "—"}</td>
                  <td className="muted">{x.motivo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
        ) },
      ]} />

      <p className="muted" style={{ marginTop: 14 }}>
        Cómo se corrige el ritmo: {haySnapshots
          ? "con la foto diaria de stock en Full se cuentan los días que cada talla estuvo en cero y se calcula piezas ÷ días con stock."
          : "la foto diaria de stock en Full empezó a guardarse hoy; mientras no haya 14 días de historia, una talla que hoy está en cero se considera agotada desde su última venta (piezas ÷ días con stock, máximo 3×). Cada semana la estimación será más exacta."}
        {" "}La utilidad por pieza es la real del periodo (recibido − oro − piedra − insumos − publicidad de Product Ads de cada publicación). Temporadas (comprobadas con las ventas del año pasado): Buen Fin ×2, 1 al 14 de febrero ×1.8, Hot Sale ×1.5, 1 al 24 de diciembre ×1.16 y 25 al 31 de diciembre ×0.55; si el periodo de historia incluyó alguna, se descuenta para no inflar el ritmo. El presupuesto se reparte primero a los {TOP_SELLERS} más vendidos y después a lo que más utilidad diaria deja y está por agotarse.
      </p>
    </>
  );
}

/** "talla 11 ×14 · talla 12 ×12"; el color solo aparece si hay más de uno. */
function tallasTexto(vs: VarianteSugerida[], cantidad: (v: VarianteSugerida) => number) {
  const colores = new Set(vs.map((v) => v.color));
  return [...vs].sort((a, b) => cantidad(b) - cantidad(a))
    .map((v) => `${colores.size > 1 && v.color ? v.color + " " : ""}${v.talla ? "talla " + v.talla : "sin talla"} ×${num(cantidad(v))}`)
    .join(" · ");
}

function FilaPedido({ x, dias }: { x: ProductoSugerido; dias: number }) {
  const f = x.fila;
  return (
    <details className="acc" style={{ margin: 0, borderTop: "1px solid var(--line)" }}>
      <summary>
        <span className="acc-title">
          <b>{f.producto}{x.top_seller && <span className="tag ok" style={{ marginLeft: 8 }}>top seller{x.colores_top.some(Boolean) ? ` en ${x.colores_top.join(", ")}` : ""}</span>}</b>
          <span className="muted">
            vende {dec1(x.ritmo_obs)}/día{x.ritmo > x.ritmo_obs * 1.05 ? ` (${dec1(x.ritmo)} con todas las tallas)` : ""} · utilidad {mxn(x.utilidad_pieza)}/pza · {f.roi != null ? `${dec1(f.roi * 100)}% sobre costo` : ""}
            {x.cobertura_dias != null ? ` · stock actual alcanza ${num(Math.round(x.cobertura_dias))} días` : ""}
            {x.demanda_bloqueada > 0 ? ` · ${pct(x.demanda_bloqueada)} de la demanda en tallas agotadas` : ""}
          </span>
          <span style={{ fontSize: 12.5 }}>Pedir: {tallasTexto(x.variantes.filter((v) => v.sugerido > 0), (v) => v.sugerido)}</span>
        </span>
        <span className="acc-nums">
          <span><b>{num(x.sugerido)}</b><small>piezas</small></span>
          <span><b>{mxn(x.costo_pedido)}</b><small>a {mxn(f.costo_unitario)} c/u</small></span>
          <span><b>{mxn(x.utilidad_esperada)}</b><small>utilidad esperada</small></span>
        </span>
      </summary>
      <div className="tbl-wrap">
        <VerColumnas /><table className="compact mh-3 mh-4 mh-5 mh-7 mh-9">
          <thead><tr><th>Color</th><th>Talla</th><th className="num">Vendidas {dias}d</th><th className="num">Días sin stock</th><th className="num">Vende/día</th><th className="num">En Full</th><th className="num">Tránsito</th><th className="num">Bodega</th><th className="num">Objetivo</th><th className="num">Pedir</th></tr></thead>
          <tbody>
            {x.variantes.filter((v) => v.piezas > 0 || v.sugerido > 0 || v.agotada).map((v) => (
              <tr key={`${v.variant_id}-${v.color}-${v.talla}`} className={v.sugerido > 0 ? "" : "dim"}>
                <td>{v.color || "—"}{v.top_seller && <span className="tag ok" style={{ marginLeft: 6 }}>top</span>}</td>
                <td>{v.talla || "—"}</td>
                <td className="num">{num(v.piezas)}</td>
                <td className="num">{v.dias_sin_stock > 0 ? `~${num(v.dias_sin_stock)}` : "0"}</td>
                <td className="num">{dec1(v.ritmo)}</td>
                <td className={`num ${v.agotada ? "zero" : ""}`}>{v.en_full ? num(v.available ?? 0) : "—"}</td>
                <td className="num">{v.en_full ? num(v.in_transit ?? 0) : "—"}</td>
                <td className="num">{num(v.casa)}{v.mandar_a_full && <span className="tag warn" style={{ marginLeft: 6 }}>mandar a Full</span>}</td>
                <td className="num">{num(v.objetivo)}</td>
                <td className="num"><b>{v.sugerido > 0 ? num(v.sugerido) : ""}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
        {(f.stock_casa > 0 || f.stock_amazon > 0) && <p className="muted" style={{ padding: "8px 18px" }}>Ya cuentas con {num(f.stock_casa)} en bodega y {num(f.stock_amazon)} en Amazon; están descontados del pedido. Las tallas marcadas "mandar a Full" están agotadas en Full pero las tienes en <Link href={`/bodega#p${f.product_id}`}>Bodega</Link>.</p>}
      </div>
    </details>
  );
}
