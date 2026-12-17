import Link from "next/link";
import { AvisoOro } from "@/components/AvisoOro";
import { VerColumnas } from "@/components/VerColumnas";
import { Pestanas } from "@/components/Pestanas";
import { Confirmar } from "@/components/Confirmar";
import { createClient } from "@/lib/supabase/server";
import { dec1, mxn, num, pct, todayCdmx } from "@/lib/format";
import { BISUTERIA, calcularFila, esBisuteria, listaMeses, mesAnterior, mesSiguiente, nombreMes, ordenSeccion, tituloSeccion, totales, type FilaCalculada, type FilaReporte } from "@/lib/reporte";
import { borrarGasto, guardarOro } from "./actions";
import { FormGasto } from "@/components/FormGasto";
import { datosFormGasto } from "@/lib/gastos-datos";
import { precioOroSugerido, type Movimiento } from "@/lib/gastos";
import { ComoSaleUtilidad, type Utilidad } from "@/components/ComoSaleUtilidad";
import { leer } from "@/lib/cache";

export const dynamic = "force-dynamic";

type Oro = { mes: string; proveedor: string; kilates: string; precio: number };
type MesResumen = { mes: string; ordenes: number; piezas: number; venta: number; neto_recibido: number; canceladas: number };
type Pub = { product_id: number | null; cost: number; clicks: number; prints: number; units: number; total_amount: number; dias: number };
type CargoML = { detail_sub_type: string | null; concepto: string | null; amount: number; n: number };
type Gasto = { id: number; mes: string; concepto: string; monto: number; nota: string | null; por_confirmar?: boolean };
type Directa = { id: number; fecha: string; canal: string; cliente: string; precio_total: number; pagado: number; costo: number | null; estado: string; product_id: number | null; descripcion: string | null; products: { name: string } | null };

export default async function ReportePage({ searchParams }: { searchParams: Promise<{ mes?: string; ok?: string }> }) {
  const { mes: mesParam, ok } = await searchParams;
  const hoy = todayCdmx();
  const meses = listaMeses(hoy, 12);
  const mes = meses.some((m) => m.mes === mesParam) ? (mesParam as string) : meses[0].mes;
  const anterior = mesAnterior(mes);
  const supabase = await createClient();
  const [rep, oro, cfg, porMes, pub, cargos, gastosRes, directasRes, comprasRes, utilRes] = await Promise.all([
    leer(supabase.rpc("reporte_mensual", { p_mes: mes })),
    supabase.from("gold_prices").select("mes,proveedor,kilates,precio").in("mes", [mes, anterior]),
    supabase.from("settings").select("key,value").in("key", ["gastos_fijos"]),
    leer(supabase.rpc("ventas_por_mes", { p_meses: 13 })),
    leer(supabase.rpc("publicidad_mes", { p_mes: mes })),
    leer(supabase.rpc("cargos_ml_mes", { p_mes: mes })),
    supabase.from("gastos_mensuales").select("*").eq("mes", mes).order("id"),
    supabase.from("direct_sales").select("id,fecha,canal,cliente,precio_total,pagado,costo,estado,product_id,descripcion,products(name)").neq("estado", "cancelada").gte("fecha", mes).lt("fecha", mesSiguiente(mes)).order("fecha"),
    supabase.from("proveedor_movimientos").select("*, proveedores(nombre)").eq("tipo", "compra").gte("fecha", mes).lt("fecha", mesSiguiente(mes)).order("fecha"),
    leer(supabase.rpc("cierre_utilidad", { p_mes: mes })),
  ]);
  if (rep.error) throw new Error(rep.error.message);

  // Publicidad real de Product Ads por producto (publicaciones mapeadas); lo no mapeado se muestra aparte
  const pubs = (pub.data ?? []) as Pub[];
  const pubPorProducto = new Map<number, number>();
  for (const x of pubs) if (x.product_id != null) pubPorProducto.set(x.product_id, Number(x.cost));
  const pubSinProducto = pubs.filter((x) => x.product_id == null).reduce((a, x) => a + Number(x.cost), 0);
  const pubTotal = pubs.reduce((a, x) => a + Number(x.cost), 0);
  const pubDias = pubs.reduce((a, x) => Math.max(a, Number(x.dias)), 0);
  const pubVentas = pubs.reduce((a, x) => a + Number(x.total_amount), 0);
  const hayPublicidad = pubs.length > 0;
  const listaCargos = (cargos.data ?? []) as CargoML[];
  const otrosCargos = listaCargos.reduce((a, c) => a + Number(c.amount), 0);

  const filas = ((rep.data ?? []) as FilaReporte[]).map((r) => calcularFila({ ...r, publicidad: pubPorProducto.get(r.product_id) ?? 0 }, mes));
  const gastos = (gastosRes.data ?? []) as Gasto[];
  const totalGastosManuales = gastos.reduce((a, g) => a + Number(g.monto), 0);
  // Ventas fuera de Mercado Libre (pedidos directos del mes): utilidad = precio − costo del producto del catálogo (si está mapeado)
  const directas = ((directasRes.data ?? []) as unknown as Directa[]);
  // Costo de una venta directa: el capturado a mano; si no, el del producto del catálogo. Sin costo no suma utilidad.
  const costoDe = (d: Directa) => (d.costo != null ? Number(d.costo) : d.product_id ? filas.find((f) => f.product_id === d.product_id)?.costo_unitario ?? null : null);
  const dirVenta = directas.reduce((a, d) => a + Number(d.precio_total), 0);
  const dirCobrado = directas.reduce((a, d) => a + Number(d.pagado), 0);
  const dirConCosto = directas.filter((d) => costoDe(d) != null);
  const dirSinCosto = directas.length - dirConCosto.length;
  const dirCosto = dirConCosto.reduce((a, d) => a + Number(costoDe(d)), 0);
  const dirUtilidad = dirConCosto.reduce((a, d) => a + Number(d.precio_total), 0) - dirCosto;
  const conVentas = filas.filter((f) => f.piezas > 0 || f.stock_total > 0);
  const t = totales(filas);
  // ZAHAV (oro, plata, diamante) y bisutería de volumen se reportan por separado
  const filasBisu = filas.filter((f) => esBisuteria(f.categoria));
  const tZahav = totales(filas.filter((f) => !esBisuteria(f.categoria)));
  const tBisu = totales(filasBisu);
  const fijosCfg = ((cfg.data ?? []).find((r) => r.key === "gastos_fijos")?.value ?? {}) as Record<string, number>;
  // Si hay datos reales de Product Ads, la publicidad ya va dentro de la utilidad neta; el monto manual solo aplica a meses sin datos.
  const publicidadManual = hayPublicidad ? 0 : Number(fijosCfg.publicidad) || 0;
  const fijos: Record<string, number> = { contabilidad: Number(fijosCfg.contabilidad) || 0, intereses: Number(fijosCfg.intereses) || 0, ...(publicidadManual ? { publicidad: publicidadManual } : {}) };
  const totalFijos = Object.values(fijos).reduce((a, v) => a + v, 0);
  // LA utilidad del mes sale de cierre_utilidad (la misma función que usan Cierre y Resumen anual).
  const u = (utilRes.data ?? null) as Utilidad | null;
  const utilidadFinal = u ? Number(u.utilidad_final) : t.utilidad_neta + dirUtilidad - pubSinProducto - otrosCargos - totalFijos - totalGastosManuales;
  const utilidadNeta = u ? Number(u.utilidad_neta) : t.utilidad_neta;
  const bonPub = Number(u?.publicidad_bonificacion ?? 0);
  const resumenMes = ((porMes.data ?? []) as MesResumen[]).find((m) => m.mes === mes);
  const ventaSinProducto = resumenMes ? Number(resumenMes.venta) - t.venta : 0;

  // Precio del oro: combinaciones proveedor × kilates que tienen productos con gramaje
  const precios = (oro.data ?? []) as Oro[];
  const combos = [...new Map(filas.filter((f) => f.grams != null && f.kilates).map((f) => [`${f.proveedor}__${f.kilates}`, { proveedor: f.proveedor, kilates: f.kilates as string }])).values()]
    .sort((a, b) => ordenSeccion(a.proveedor, a.kilates) - ordenSeccion(b.proveedor, b.kilates));
  const precioDe = (m: string, p: string, k: string) => precios.find((x) => x.mes === m && x.proveedor === p && x.kilates === k)?.precio;
  const faltanPrecios = combos.filter((c) => precioDe(mes, c.proveedor, c.kilates) == null);
  // Precio sugerido = promedio de las compras del mes (monto ÷ gramos). Solo se guarda si el dueño aprieta "Usar este precio".
  const comprasMes = ((comprasRes.data ?? []) as (Movimiento & { proveedores: { nombre: string } | null })[]).map((m) => ({ ...m, proveedor: m.proveedores?.nombre ?? "" }));
  const proveedoresOro = new Set(filas.filter((f) => f.kilates).map((f) => f.proveedor));
  const oroSug = precioOroSugerido(comprasMes, mes, mesSiguiente(mes), proveedoresOro);

  // Secciones como en el Excel
  const secciones = new Map<string, FilaCalculada[]>();
  for (const f of conVentas) {
    const k = tituloSeccion(f.proveedor, f.kilates, f.categoria);
    secciones.set(k, [...(secciones.get(k) ?? []), f]);
  }
  const listaSecciones = [...secciones.entries()].sort((a, b) => ordenSeccion(a[1][0].proveedor, a[1][0].kilates, a[1][0].categoria) - ordenSeccion(b[1][0].proveedor, b[1][0].kilates, b[1][0].categoria));
  const sinCosto = filas.filter((f) => f.sin_costo && f.piezas > 0);
  const esMesActual = mes === meses[0].mes;
  const formGasto = await datosFormGasto(supabase, hoy);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Reporte mensual · {nombreMes(mes)} <Link href="/reporte/anual" className="chip" style={{ verticalAlign: "middle", marginLeft: 8, fontSize: 13 }}>Resumen anual</Link> <Link href={`/reporte/cierre?mes=${mes}`} className="chip" style={{ verticalAlign: "middle", marginLeft: 4, fontSize: 13 }}>Cierre de mes</Link></h1>
          <div className="muted">
            Mismo cálculo que tu Excel: costo = gramaje × precio del oro del mes de cada proveedor (+ costo fijo de piedra o pieza), insumos por pieza, utilidad neta y % de ganancia sobre lo invertido.
            {esMesActual && " Mes en curso: los números crecen cada día."}
          </div>
        </div>
        <div className="chips">
          {meses.map((m) => (
            <Link key={m.mes} href={`/reporte?mes=${m.mes}`} className={`chip ${m.mes === mes ? "active" : ""}`}>{m.label.replace(/ de \d{4}/, "").slice(0, 3)} {m.mes.slice(2, 4)}</Link>
          ))}
        </div>
      </div>

      {ok && <p className="notice" style={{ background: "var(--calm-bg)", color: "var(--calm)", marginBottom: 14 }}>Precios del oro guardados. El reporte ya está recalculado.</p>}

      <AvisoOro mes={mes} />
      <div className="grid grid-2" style={{ marginBottom: 14 }}>
        <div className={`card ${faltanPrecios.length ? "pendiente" : ""}`}>
          <h2>Precio del oro · {nombreMes(mes)} <span className="muted">$ por gramo, según lo que te cobra cada proveedor</span></h2>
          {faltanPrecios.length > 0 && (
            <p className="notice" style={{ marginBottom: 10 }}>
              Falta capturar {faltanPrecios.length === 1 ? "un precio" : `${faltanPrecios.length} precios`} de este mes. Mientras, uso el último mes conocido (marcado con ~).
            </p>
          )}
          <form action={guardarOro} className="form-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0,1fr))" }}>
            <input type="hidden" name="mes" value={mes} />
            {combos.map((c) => {
              const actual = precioDe(mes, c.proveedor, c.kilates);
              const prev = precioDe(anterior, c.proveedor, c.kilates);
              const usado = filas.find((f) => f.proveedor === c.proveedor && f.kilates === c.kilates && f.grams != null)?.precio_oro ?? undefined;
              return (
                <label key={`${c.proveedor}__${c.kilates}`}>
                  {c.proveedor} · {c.kilates} {actual == null && <span className="tag warn">sin capturar</span>}
                  <input name={`oro__${c.proveedor}__${c.kilates}`} type="number" step="1" min="0" defaultValue={actual ?? usado ?? prev ?? ""} placeholder={prev ? `mes anterior ${num(prev)}` : ""} />
                  <span className="muted" style={{ fontSize: 11 }}>{actual != null ? `capturado` : usado != null ? `~ usando ${num(usado)}` : "sin referencia"}{prev != null ? ` · mes anterior ${num(prev)}` : ""}</span>
                </label>
              );
            })}
            <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, alignItems: "center" }}>
              <button className="btn" type="submit">Guardar precios de {nombreMes(mes).split(" ")[0]}</button>
              <span className="muted">Los proveedores se asignan por producto en <Link href="/productos">Catálogo</Link>.</span>
            </div>
          </form>
          <div style={{ marginTop: 14, borderTop: "1px solid var(--line)", paddingTop: 10 }}>
            <b>Sugerido con las compras del mes</b> <span className="muted">· monto ÷ gramos de lo que compraste a cada proveedor en {nombreMes(mes).toLowerCase()}</span>
            {oroSug.sugeridos.length === 0 && <p className="muted" style={{ margin: "6px 0" }}>Todavía no hay compras de oro con gramos y kilataje en este mes.</p>}
            {oroSug.sugeridos.map((sg) => {
              const actual = precioDe(mes, sg.proveedor, sg.kilates);
              const precio = Math.round(sg.precio * 100) / 100;
              return (
                <form key={`${sg.proveedor}__${sg.kilates}`} action={guardarOro} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "6px 0" }}>
                  <input type="hidden" name="mes" value={mes} />
                  <input type="hidden" name={`oro__${sg.proveedor}__${sg.kilates}`} value={precio} />
                  <span style={{ flex: "1 1 220px" }}>
                    {sg.proveedor} · {sg.kilates}: <b>{mxn(precio)}/g</b>
                    <span className="muted"> · {sg.compras === 1 ? "1 compra" : `${sg.compras} compras`}, {num(sg.gramos)} g, {mxn(sg.monto)}{actual != null ? ` · capturado ${num(actual)}` : ""}</span>
                  </span>
                  {actual != null && Math.abs(Number(actual) - precio) < 0.01
                    ? <span className="tag ok">Ya es el precio del mes</span>
                    : <button className="btn small" type="submit">Usar este precio</button>}
                </form>
              );
            })}
            {oroSug.sinDatos.length > 0 && (
              <p className="notice" style={{ marginTop: 6 }}>
                {oroSug.sinDatos.length === 1 ? "Hay 1 compra" : `Hay ${oroSug.sinDatos.length} compras`} de oro de este mes sin gramos o sin kilataje, y no entran en el promedio:{" "}
                {oroSug.sinDatos.map((m, i) => <span key={m.id}>{i > 0 && ", "}<Link href={`/gastos/proveedor/${m.proveedor_id}`} style={{ textDecoration: "underline" }}>{m.proveedor} {mxn(m.monto)}</Link></span>)}.
                Complétalas en su proveedor (“Completar datos”).
              </p>
            )}
          </div>
        </div>
        <div className="card">
          <h2>Resultado del mes</h2>
          <div className="kpi-row">
            <div className="kpi"><div className="label">Ventas</div><div className="value">{mxn(t.venta)}</div><div className="sub">{num(t.piezas)} piezas · {resumenMes ? `${num(resumenMes.canceladas)} canceladas fuera` : ""}</div></div>
            <div className="kpi"><div className="label">Te depositaron</div><div className="value">{mxn(t.recibido)}</div><div className="sub">tras comisión, envíos, IVA/ISR y cupones{t.piezas_reventa > 0 ? ` · incluye ${num(t.piezas_reventa)} pzas en reventa (${mxn(t.venta_reventa)}) sin comisión ni retención` : ""}</div></div>
            <div className="kpi"><div className="label">Gasto en producto</div><div className="value">{mxn(t.gastos)}</div><div className="sub">oro × gramaje + piedra/pieza</div></div>
            <div className="kpi"><div className="label">Insumos</div><div className="value">{mxn(t.insumos)}</div><div className="sub">cajas y empaque</div></div>
            <div className="kpi"><div className="label">Publicidad</div><div className="value">{mxn(hayPublicidad ? Number(u?.publicidad ?? pubTotal) : publicidadManual)}</div><div className="sub">{hayPublicidad ? `Product Ads, ${num(pubDias)} días · ${u?.publicidad_iva === "sin" ? "sin IVA" : "con IVA"}${bonPub > 0 ? ` · menos ${mxn(bonPub)} bonificados por ML` : ""} · generó ${mxn(pubVentas)} en ventas` : "monto manual de Configuración (sin datos de Product Ads para este mes)"}</div></div>
            <div className="kpi"><div className="label">Utilidad neta</div><div className="value">{mxn(utilidadNeta)}</div><div className="sub">tras producto, insumos y toda la publicidad{t.venta > 0 ? ` · ${pct(utilidadNeta / t.venta)} de la venta` : ""}{t.gastos > 0 ? ` · ${pct(utilidadNeta / t.gastos)} sobre lo invertido` : ""}</div></div>
            <div className="kpi"><div className="label">Otros cargos ML</div><div className="value">{mxn(Number(u?.otros_cargos ?? otrosCargos) + Number(u?.cargos_canceladas ?? 0))}</div><div className="sub">{listaCargos.length ? "almacenamiento Full, retiros, eShop, devoluciones…" : "sin datos de facturación para este mes"}</div></div>
            <div className="kpi"><div className="label">Gastos fijos</div><div className="value">{mxn(totalFijos + totalGastosManuales)}</div><div className="sub">{[...Object.entries(fijos).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${mxn(v)}`), ...(totalGastosManuales > 0 ? [`otros ${mxn(totalGastosManuales)}`] : [])].join(" · ") || "configúralos en Configuración"}</div></div>
            {directas.length > 0 && <div className="kpi"><div className="label">Ventas directas</div><div className="value">{mxn(dirUtilidad)}</div><div className="sub">utilidad de {num(dirConCosto.length)} de {num(directas.length)} pedidos fuera de ML · venta {mxn(dirVenta)} · cobrado {mxn(dirCobrado)}{dirSinCosto ? ` · ${dirSinCosto} sin costo capturado: no suman utilidad` : ""}</div></div>}
            <div className="kpi"><div className="label">Utilidad final</div><div className={`value ${utilidadFinal < 0 ? "zero" : ""}`}>{mxn(utilidadFinal)}</div><div className="sub">{(u as { definitivo?: boolean } | null)?.definitivo ? "cierre DEFINITIVO: ya no cambia · " : ""}neta − otros cargos ML − gastos fijos y del mes + directas · mismo número que Cierre y Resumen anual</div></div>
            <div className="kpi"><div className="label">Inventario a costo</div><div className="value">{mxn(t.valor_stock)}</div><div className="sub">{num(t.stock_total)} piezas en Full, tránsito, bodega y Amazon</div></div>
          </div>
          {u && (
            <details style={{ marginTop: 12 }}>
              <summary className="muted" style={{ cursor: "pointer" }}>Cómo sale la utilidad final (qué incluye cada renglón)</summary>
              <ComoSaleUtilidad u={u} />
            </details>
          )}
          {(t.ordenes_sin_pago > 0 || ventaSinProducto > 50 || sinCosto.length > 0 || pubSinProducto > 0 || bonPub > 0) && (
            <ul className="muted" style={{ margin: "12px 0 0", paddingLeft: 18 }}>
              {pubSinProducto > 0 && <li>{mxn(pubSinProducto)} de publicidad son de publicaciones sin producto asignado; se restan en la utilidad neta pero no aparecen por producto.</li>}
              {bonPub > 0 && <li>Mercado Libre bonificó {mxn(bonPub)} de publicidad este mes: se descuenta de la publicidad en el total, pero no aparece por producto (las tablas de abajo muestran la publicidad sin bonificar).</li>}
              {t.ordenes_sin_pago > 0 && <li>{num(t.ordenes_sin_pago)} órdenes aún sin cargos reales de Mercado Pago; para ellas se estima recibido = venta − comisión − envío.</li>}
              {ventaSinProducto > 50 && <li>{mxn(ventaSinProducto)} de venta son publicaciones sin producto asignado y no entran en las tablas (revisa <Link href="/publicaciones">Publicaciones</Link>).</li>}
              {sinCosto.length > 0 && <li>Sin costo capturado (utilidad sobreestimada): {sinCosto.map((f) => f.producto).join(", ")}. Captúralo en <Link href="/productos">Catálogo</Link>.</li>}
            </ul>
          )}
        </div>
      </div>

      <Pestanas pestanas={[
        { clave: "zahav-y-bisuteria", titulo: "ZAHAV y bisutería", contenido: filasBisu.length > 0 && (
        <div className="card">
          <h2>ZAHAV y bisutería por separado <span className="muted">· la bisutería de volumen (China) solo genera ventas y baja el % de reclamos; no se mezcla con lo de ZAHAV</span></h2>
          <div className="tbl-wrap">
            <VerColumnas /><table className="compact mh-2 mh-4 mh-5 mh-6 mh-7 mh-10">
              <thead><tr><th></th><th className="num">Piezas</th><th className="num">Ventas</th><th className="num">Te depositaron</th><th className="num">Gasto producto</th><th className="num">Insumos</th><th className="num">Publicidad</th><th className="num">Utilidad neta</th><th className="num">% de la venta</th><th className="num">Inventario a costo</th></tr></thead>
              <tbody>
                {([["ZAHAV (sin bisutería)", tZahav], [BISUTERIA, tBisu]] as const).map(([nombre, x]) => (
                  <tr key={nombre}>
                    <td><b>{nombre}</b></td>
                    <td className="num">{num(x.piezas)}</td><td className="num">{mxn(x.venta)}</td><td className="num">{mxn(x.recibido)}</td><td className="num">{mxn(x.gastos)}</td>
                    <td className="num">{mxn(x.insumos)}</td><td className="num">{mxn(x.publicidad)}</td><td className={`num ${x.utilidad_neta < 0 ? "zero" : ""}`}><b>{mxn(x.utilidad_neta)}</b></td>
                    <td className="num">{x.venta > 0 ? pct(x.utilidad_neta / x.venta) : "—"}</td><td className="num">{mxn(x.valor_stock)}</td>
                  </tr>
                ))}
                <tr className="total">
                  <td>Total</td><td className="num">{num(t.piezas)}</td><td className="num">{mxn(t.venta)}</td><td className="num">{mxn(t.recibido)}</td><td className="num">{mxn(t.gastos)}</td>
                  <td className="num">{mxn(t.insumos)}</td><td className="num">{mxn(t.publicidad)}</td><td className="num">{mxn(t.utilidad_neta)}</td><td className="num">{t.venta > 0 ? pct(t.utilidad_neta / t.venta) : "—"}</td><td className="num">{mxn(t.valor_stock)}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ margin: "8px 0 0" }}>Los totales de arriba (Resultado del mes) incluyen las dos. Gastos fijos, otros cargos de ML y ventas directas no se reparten entre ZAHAV y bisutería.</p>
        </div>
        ) },
        ...listaSecciones.map(([titulo, lista], i) => {
        const st = totales(lista);
        return { clave: `seccion-${i}`, titulo, contenido: (
          <div className="card tight">
            <h2>{titulo} <span className="muted">· {num(st.piezas)} piezas · utilidad neta {mxn(st.utilidad_neta)}</span></h2>
            <div className="tbl-wrap">
              <VerColumnas /><table className="compact mh-2 mh-3 mh-4 mh-5 mh-7 mh-9 mh-10 mh-11 mh-12 mh-13 mh-14 mh-15 mh-16 mh-19 mh-20 mh-21 mh-23">
                <thead>
                  <tr>
                    <th>Producto</th><th className="num">g</th><th className="num">Oro $/g</th><th className="num">Costo</th><th className="num">P. sugerido</th>
                    <th className="num">Vendidas</th><th className="num">Reventa</th><th className="num">Ventas</th><th className="num">Cargos</th><th className="num">Impuestos</th><th className="num">Recibiste</th><th className="num">Recibido/pza</th>
                    <th className="num">Gasto producto</th><th className="num">Utilidad bruta</th><th className="num">Insumos</th><th className="num">Publicidad</th><th className="num">Utilidad neta</th><th className="num">% ganancia</th>
                    <th className="num">Bodega</th><th className="num">Full</th><th className="num">Amazon</th><th className="num">Total</th><th className="num">Valor stock</th>
                  </tr>
                </thead>
                <tbody>
                  {lista.sort((a, b) => a.sort_order - b.sort_order || a.producto.localeCompare(b.producto)).map((f) => (
                    <tr key={f.product_id} className={f.piezas === 0 ? "dim" : ""}>
                      <td><Link href={`/ventas/${f.product_id}`}>{f.producto}</Link>{f.agotadas > 0 && <span className="tag bad" style={{ marginLeft: 6 }}>{f.agotadas} tallas agotadas</span>}</td>
                      <td className="num">{f.grams != null ? dec1(f.grams) : f.cost_fixed ? "pza" : "—"}</td>
                      <td className="num">{f.grams != null ? `${f.oro_es_estimado ? "~" : ""}${num(f.precio_oro)}` : "—"}</td>
                      <td className={`num ${f.sin_costo ? "zero" : ""}`}>{f.sin_costo ? "falta" : mxn(f.costo_unitario)}</td>
                      <td className="num">{f.sin_costo ? "—" : mxn(f.precio_sugerido)}</td>
                      <td className="num"><b>{num(f.piezas)}</b></td>
                      <td className="num">{Number(f.piezas_reventa) > 0 ? num(f.piezas_reventa) : "—"}</td>
                      <td className="num">{mxn(f.venta)}</td>
                      <td className="num">{mxn(Number(f.comision) + Number(f.envio) + Number(f.cupon))}</td>
                      <td className="num">{mxn(Number(f.ret_iva) + Number(f.ret_isr))}</td>
                      <td className="num">{mxn(f.recibido)}</td>
                      <td className="num">{f.recibido_pieza != null ? mxn(f.recibido_pieza) : "—"}</td>
                      <td className="num">{mxn(f.gastos)}</td>
                      <td className="num">{mxn(f.utilidad_bruta)}</td>
                      <td className="num">{mxn(f.insumos)}</td>
                      <td className="num">{f.publicidad > 0 ? mxn(f.publicidad) : "—"}</td>
                      <td className={`num ${f.utilidad_neta < 0 && f.piezas > 0 ? "zero" : ""}`}><b>{mxn(f.utilidad_neta)}</b></td>
                      <td className={`num ${f.roi != null && f.roi < 0 ? "zero" : ""}`}>{f.roi != null ? `${dec1(f.roi * 100)}%` : "—"}</td>
                      <td className="num">{num(f.stock_casa)}</td>
                      <td className="num">{num(f.stock_full)}{f.stock_transito > 0 ? <span className="muted"> +{num(f.stock_transito)}</span> : null}</td>
                      <td className="num">{num(f.stock_amazon)}</td>
                      <td className="num">{num(f.stock_total)}</td>
                      <td className="num">{mxn(f.valor_stock)}</td>
                    </tr>
                  ))}
                  <tr className="total">
                    <td>Total {titulo}</td><td></td><td></td><td></td><td></td>
                    <td className="num">{num(st.piezas)}</td><td className="num">{st.piezas_reventa > 0 ? num(st.piezas_reventa) : "—"}</td><td className="num">{mxn(st.venta)}</td><td className="num">{mxn(st.comision + st.envio + st.cupon)}</td><td className="num">{mxn(st.impuestos)}</td><td className="num">{mxn(st.recibido)}</td>
                    <td className="num">{st.piezas > 0 ? mxn(st.recibido / st.piezas) : "—"}</td>
                    <td className="num">{mxn(st.gastos)}</td><td className="num">{mxn(st.utilidad_bruta)}</td><td className="num">{mxn(st.insumos)}</td><td className="num">{mxn(st.publicidad)}</td><td className="num">{mxn(st.utilidad_neta)}</td>
                    <td className="num">{st.gastos > 0 ? `${dec1((st.utilidad_neta / st.gastos) * 100)}%` : "—"}</td>
                    <td></td><td></td><td></td><td className="num">{num(st.stock_total)}</td><td className="num">{mxn(st.valor_stock)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        ) };
        }),
        { clave: "cargos-ml", titulo: "Otros cargos ML", contenido: listaCargos.length > 0 && (
        <div className="card tight">
          <h2>Otros cargos de Mercado Libre · {mxn(otrosCargos)} <span className="muted">· de tu factura de ML; no se descuentan de cada venta, ML los cobra aparte</span></h2>
          <div className="tbl-wrap">
            <table className="compact">
              <thead><tr><th>Concepto</th><th>Clave</th><th className="num">Movimientos</th><th className="num">Importe</th></tr></thead>
              <tbody>
                {listaCargos.map((c) => (
                  <tr key={c.detail_sub_type ?? "?"}><td>{c.concepto ?? "—"}</td><td className="muted">{c.detail_sub_type ?? "—"}</td><td className="num">{num(c.n)}</td><td className="num">{mxn(c.amount)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        ) },
        { clave: "otros-gastos", titulo: "Otros gastos", cuenta: gastos.length, contenido: (
      <div id="gastos" className="card">
        <h2>Otros gastos de {nombreMes(mes)} <span className="muted">· lo que no viene de Mercado Libre: sueldos, renta, envíos, comisiones bancarias… Se restan en la utilidad final. Para corregir o confirmar gastos ve a <Link href={`/gastos?mes=${mes}#gastos`} style={{ textDecoration: "underline" }}>Gastos y proveedores</Link>.</span></h2>
        {gastos.length > 0 && (
          <div className="tbl-wrap" style={{ marginBottom: 10 }}>
            <table className="compact">
              <thead><tr><th>Concepto</th><th>Nota</th><th className="num">Monto</th><th></th></tr></thead>
              <tbody>
                {gastos.map((g) => (
                  <tr key={g.id}>
                    <td>{g.concepto}{g.por_confirmar ? <span className="tag warn" style={{ marginLeft: 6 }}>por confirmar</span> : null}</td><td className="muted">{g.nota ?? ""}</td><td className="num">{mxn(g.monto)}</td>
                    <td><form action={borrarGasto}><input type="hidden" name="id" value={g.id} /><input type="hidden" name="mes" value={mes} /><Confirmar mensaje={`¿Quitar el gasto "${g.concepto}" de ${mxn(g.monto)}?`}>Quitar</Confirmar></form></td>
                  </tr>
                ))}
                <tr className="total"><td>Total</td><td></td><td className="num">{mxn(totalGastosManuales)}</td><td></td></tr>
              </tbody>
            </table>
          </div>
        )}
        <details className="acc">
          <summary><span className="acc-title"><b>+ Gasto</b><span className="muted">se guarda en {nombreMes(mes).toLowerCase()} si eliges una fecha de ese mes</span></span></summary>
          <div style={{ padding: "0 4px 12px" }}>
            <FormGasto hoy={esMesActual ? hoy : mes} volver={`/reporte?mes=${mes}#gastos`} atajos={formGasto.atajos} ultimaCategoria={formGasto.ultimaCategoria} ultimoMetodo={formGasto.ultimoMetodo} />
          </div>
        </details>
      </div>
        ) },
      ]} />

      <p className="muted">
        Cargos = comisión de Mercado Libre + envíos a tu cargo + cupones. Impuestos = retenciones de IVA e ISR que descuenta Mercado Pago, tomadas de cada pago real (equivalen a 6.9% y 2.16% de la venta). Las ventas en modo reventa no llevan comisión ni retención y se muestran en su columna. Si una orden aún no tiene cargos reales, se estiman con esos porcentajes y se marca como estimada. % ganancia = utilidad neta ÷ gasto en producto, como en tu hoja. La publicidad es el gasto real de Product Ads (sin IVA) de las publicaciones de cada producto; lo que te deposita Mercado Pago por venta no la incluye, así que no se descuenta dos veces.
        Los meses anteriores usan el precio del oro que tenías en el Excel; puedes corregirlo arriba y el mes se recalcula.
      </p>
    </>
  );
}
