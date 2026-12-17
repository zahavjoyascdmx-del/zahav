import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { AlertasFull } from "@/components/AlertasFull";
import { AlertaCompras } from "@/components/AlertaCompras";
import { addDays, fechaCorta, mxn, num, todayCdmx } from "@/lib/format";
import { ordenSeccion } from "@/lib/reporte";
import { BodegaProducto, type TallaBodega } from "./BodegaProducto";
import { leer } from "@/lib/cache";

export const dynamic = "force-dynamic";

type Producto = { id: number; name: string; category: string | null; proveedor: string; kilates: string | null; grams: number | null; cost_fixed: number | null; active: boolean; sort_order: number; stock_amazon: number; pieza_menor: boolean };
type Var = { product_id: number; variant_id: number; color: string; talla: string; piezas: number; available: number | null; in_transit: number | null; en_full: boolean; activa: boolean; casa: number; ultima_venta: string | null };
type Oro = { proveedor: string; kilates: string; precio: number };

const tallaNum = (t: string) => { const n = parseFloat(t.replace(/[^0-9.]/g, "")); return Number.isFinite(n) ? n : 999; };

export default async function BodegaPage({ searchParams }: { searchParams: Promise<{ ok?: string; q?: string; error?: string }> }) {
  const { ok, q } = await searchParams;
  const hoy = todayCdmx();
  const desde = addDays(hoy, -89);
  const supabase = await createClient();
  const [prods, vars, oro, snap, todasVars, stockRes, comprasRes] = await Promise.all([
    supabase.from("products").select("id,name,category,proveedor,kilates,grams,cost_fixed,active,sort_order,stock_amazon,pieza_menor").eq("active", true),
    leer(supabase.rpc("ventas_variantes_todas", { p_desde: desde, p_hasta: hoy })),
    supabase.from("gold_prices").select("proveedor,kilates,precio").order("mes", { ascending: false }),
    supabase.from("meli_stock_snapshots").select("snapshot_date").order("snapshot_date", { ascending: false }).limit(1).maybeSingle(),
    // TODAS las tallas del catálogo (la consulta de ventas solo trae las que vendieron en 90 días)
    supabase.from("variants").select("id,product_id,color,talla").range(0, 4999),
    supabase.from("stock_bodega").select("variant_id,casa").range(0, 4999),
    leer(supabase.rpc("compras_sin_recibir", { p_dias: 0 })),
  ]);
  if (vars.error) throw new Error(vars.error.message);
  const precios = (oro.data ?? []) as Oro[];
  const costo = (p: Producto) => {
    const pr = p.kilates ? precios.find((x) => x.proveedor === p.proveedor && x.kilates === p.kilates)?.precio : undefined;
    return (p.grams != null && pr ? Number(p.grams) * pr : 0) + Number(p.cost_fixed ?? 0);
  };
  const filtro = (q ?? "").trim().toLowerCase();
  const productos = ((prods.data ?? []) as Producto[])
    .filter((p) => !filtro || p.name.toLowerCase().includes(filtro))
    .sort((a, b) => ordenSeccion(a.proveedor, a.kilates, a.category) - ordenSeccion(b.proveedor, b.kilates, b.category) || a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  // Une el catálogo completo de tallas con las ventas/Full de la consulta de ventas.
  const ventasPorVar = new Map(((vars.data ?? []) as Var[]).map((v) => [v.variant_id, v]));
  const casaPorVar = new Map(((stockRes.data ?? []) as { variant_id: number; casa: number }[]).map((x) => [x.variant_id, Number(x.casa)]));
  const activos = new Set(((prods.data ?? []) as Producto[]).map((p) => p.id));
  const todas: Var[] = ((todasVars.data ?? []) as { id: number; product_id: number; color: string; talla: string }[])
    .filter((v) => activos.has(v.product_id))
    .map((v) => ventasPorVar.get(v.id) ?? { product_id: v.product_id, variant_id: v.id, color: v.color ?? "", talla: v.talla ?? "", piezas: 0, available: null, in_transit: null, en_full: false, activa: false, casa: casaPorVar.get(v.id) ?? 0, ultima_venta: null });
  const porProducto = new Map<number, Var[]>();
  for (const v of todas) porProducto.set(v.product_id, [...(porProducto.get(v.product_id) ?? []), v]);
  // Una talla en blanco (sin color ni talla, sin piezas) solo estorba si el producto ya tiene otras tallas
  // (p. ej. la que se creó por error el 23-nov en Argolla 3mm). En productos de talla única sí se muestra.
  for (const [pid, l] of porProducto) {
    if (l.length > 1) porProducto.set(pid, l.filter((v) => v.color !== "" || v.talla !== "" || Number(v.casa) !== 0 || Number(v.piezas) > 0));
  }
  // Compras sin recibir por proveedor (para sugerir registrar la llegada desde la compra).
  const compraPorProv = new Map<string, { id: number; texto: string }>();
  for (const c of (comprasRes.data ?? []) as { id: number; proveedor: string; fecha: string; monto: number }[]) {
    if (!compraPorProv.has(c.proveedor)) compraPorProv.set(c.proveedor, { id: c.id, texto: `la compra #${c.id} a ${c.proveedor} del ${fechaCorta(c.fecha)} (${mxn(c.monto)})` });
  }
  // Piezas menores (baratas): siguen en bodega pero no cuentan en el total ni en el valor.
  const menores = new Set(((prods.data ?? []) as Producto[]).filter((p) => p.pieza_menor).map((p) => p.id));
  const contables = todas.filter((v) => !menores.has(v.product_id));
  const totalCasa = contables.reduce((a, v) => a + Number(v.casa), 0);
  const totalMenores = todas.filter((v) => menores.has(v.product_id)).reduce((a, v) => a + Number(v.casa), 0);
  const totalFull = todas.reduce((a, v) => a + Number(v.available ?? 0), 0);
  const totalAmazon = ((prods.data ?? []) as Producto[]).reduce((a, p) => a + Number(p.stock_amazon), 0);
  const valorCasa = ((prods.data ?? []) as Producto[]).filter((p) => !p.pieza_menor).reduce((a, p) => a + costo(p) * (porProducto.get(p.id) ?? []).reduce((s, v) => s + Number(v.casa), 0), 0);
  const paraFull = todas.filter((v) => v.en_full && v.activa && (v.available ?? 0) === 0 && Number(v.casa) > 0 && Number(v.piezas) > 0);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Bodega</h1>
          <div className="muted">Stock fuera de Full, por talla y color. Abre un producto: en "Llegaron +" escribe las piezas que entraron (se suman) y en "En bodega" corrige con un conteo; luego Guardar. Si la mercancía viene de una compra a proveedor, regístrala desde la compra. Lo que Mercado Libre recibe en Full se resta solo. Full se actualiza solo (foto del {snap.data ? fechaCorta(snap.data.snapshot_date) : "—"}). <Link href="/bodega/movimientos">Ver historial de movimientos</Link> · <Link href="/bodega/envios-full">Envíos a Full (descuento automático)</Link> · <a href="/bodega/excel">Descargar Excel de existencias</a></div>
        </div>
        <form method="get" className="inline">
          <input name="q" placeholder="Buscar producto…" defaultValue={q ?? ""} style={{ width: 200 }} />
          <button className="btn small secondary" type="submit">Buscar</button>
          {q && <Link href="/bodega" className="chip">Ver todos</Link>}
        </form>
      </div>
      <AlertaCompras />
      <AlertasFull />

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="kpi-row">
          <div className="kpi"><div className="label">En bodega</div><div className="value">{num(totalCasa)}</div><div className="sub">piezas · {mxn(valorCasa)} a costo{totalMenores > 0 ? ` · + ${num(totalMenores)} piezas menores` : ""}</div></div>
          <div className="kpi"><div className="label">En Full</div><div className="value">{num(totalFull)}</div><div className="sub">disponibles</div></div>
          <div className="kpi"><div className="label">En Amazon</div><div className="value">{num(totalAmazon)}</div></div>
          <div className="kpi"><div className="label">Para mandar a Full</div><div className="value">{num(paraFull.length)}</div><div className="sub">tallas agotadas en Full que sí tienes en bodega</div></div>
        </div>
      </div>

      {paraFull.length > 0 && !filtro && (
        <details className="card tight acc pendiente" style={{ marginBottom: 14 }}>
          <summary><span className="acc-title"><b>Mandar a Full antes de comprar</b><span className="muted">tallas con ventas en 90 días, agotadas en Full y con piezas en bodega</span></span></summary>
          <div className="tbl-wrap">
            <table className="compact">
              <thead><tr><th>Producto</th><th>Color</th><th>Talla</th><th className="num">Vendidas 90d</th><th className="num">En bodega</th><th>Última venta</th></tr></thead>
              <tbody>
                {paraFull.sort((a, b) => Number(b.piezas) - Number(a.piezas)).map((v) => (
                  <tr key={v.variant_id}>
                    <td><a href={`#p${v.product_id}`}>{productos.find((p) => p.id === v.product_id)?.name ?? v.product_id}</a></td>
                    <td>{v.color || "—"}</td><td>{v.talla || "—"}</td>
                    <td className="num">{num(v.piezas)}</td><td className="num"><b>{num(v.casa)}</b></td><td>{v.ultima_venta ? fechaCorta(v.ultima_venta) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {productos.map((p) => {
        const lista = (porProducto.get(p.id) ?? []).slice().sort((a, b) => a.color.localeCompare(b.color) || tallaNum(a.talla) - tallaNum(b.talla));
        const tallas: TallaBodega[] = lista.map((v) => ({
          variant_id: v.variant_id, color: v.color, talla: v.talla, casa: Number(v.casa), full: v.en_full ? Number(v.available ?? 0) : null,
          transito: v.en_full ? Number(v.in_transit ?? 0) : null, vendidas: Number(v.piezas), agotadaFull: v.en_full && v.activa && (v.available ?? 0) === 0,
        }));
        return (
          <BodegaProducto key={p.id} productId={p.id} nombre={p.name}
            sub={`${lista.length} tallas · costo ${costo(p) > 0 ? mxn(costo(p)) : "sin capturar"}${p.pieza_menor ? " · pieza menor (no cuenta en el total)" : ""}`}
            tallas={tallas} amazon={Number(p.stock_amazon)} abierta={Boolean(filtro) || String(ok) === String(p.id)}
            compraPendiente={compraPorProv.get(p.proveedor) ?? null}
            nums={{ casa: lista.reduce((a, v) => a + Number(v.casa), 0), full: lista.reduce((a, v) => a + Number(v.available ?? 0), 0), amazon: Number(p.stock_amazon) }} />
        );
      })}
      <datalist id="colores">{["Amarillo", "Blanco", "Rosa", "Rojo", "Verde", "Azul", "Negro"].map((c) => <option key={c} value={c} />)}</datalist>
    </>
  );
}
