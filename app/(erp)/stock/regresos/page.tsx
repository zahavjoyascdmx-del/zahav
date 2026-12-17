import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fechaCorta, mxn, num } from "@/lib/format";
import { BuscarFilas } from "@/components/BuscarFilas";
import { TablaPorPaginas } from "@/components/TablaPorPaginas";
import { leer } from "@/lib/cache";

export const dynamic = "force-dynamic";

type Regreso = {
  tipo: "retiro" | "perdida" | "domicilio"; fecha: string; inventory_id: string | null; item_id: string | null; producto: string | null;
  title: string | null; piezas: number; precio: number | null; claim_id: number | null; order_id: number | null; estado: string | null;
};
type Producto = { id: number; grams: number | null; cost_fixed: number | null; kilates: string | null; proveedor: string | null };
type Oro = { proveedor: string; kilates: string; precio: number; mes: string };

const TIPOS: Record<Regreso["tipo"], { titulo: string; explica: string }> = {
  retiro: { titulo: "En retiro de Full", explica: "piezas que pediste sacar de Full (o que ML va a regresar) y todavía no llegan" },
  perdida: { titulo: "Perdidas por ML", explica: "piezas que ML marca como perdidas en su bodega; se reclaman a ML" },
  domicilio: { titulo: "Devueltas a domicilio", explica: "devoluciones de clientes que van a tu dirección (no a Full), entregadas o en camino" },
};
const ESTADO: Record<string, string> = {
  withdrawal: "en retiro", lost: "perdida", delivered: "entregada", shipped: "en camino", label_generated: "etiqueta lista",
};

/** Solo lectura: lo que sale de Full o regresa por devoluciones, con su valor a precio de venta y a costo. */
export default async function RegresosPage() {
  const desde = "2026-10-12";
  const supabase = await createClient();
  const [reg, prods, oro, its] = await Promise.all([
    leer(supabase.rpc("full_regresos", { p_desde: desde })),
    supabase.from("products").select("id,grams,cost_fixed,kilates,proveedor"),
    supabase.from("gold_prices").select("proveedor,kilates,precio,mes").order("mes", { ascending: false }),
    supabase.from("meli_items").select("item_id,product_id").range(0, 4999),
  ]);
  if (reg.error) {
    return <p className="error">Esta vista necesita el cambio de base de la tanda 3 (función full_regresos). Detalle: {reg.error.message}</p>;
  }
  const filas = (reg.data ?? []) as Regreso[];
  const productos = new Map(((prods.data ?? []) as Producto[]).map((p) => [p.id, p]));
  const precios = (oro.data ?? []) as Oro[];
  const prodDeItem = new Map(((its.data ?? []) as { item_id: string; product_id: number | null }[]).map((i) => [i.item_id, i.product_id]));
  const costo = (r: Regreso): number | null => {
    const pid = r.item_id ? prodDeItem.get(r.item_id) : null;
    const p = pid ? productos.get(pid) : undefined;
    if (!p || (p.grams == null && p.cost_fixed == null)) return null;
    const pr = p.kilates ? precios.find((x) => x.proveedor === p.proveedor && x.kilates === p.kilates)?.precio ?? precios.find((x) => x.kilates === p.kilates)?.precio : undefined;
    if (p.grams != null && !pr) return null;
    return Number(p.grams ?? 0) * Number(pr ?? 0) + Number(p.cost_fixed ?? 0);
  };
  const grupos = (Object.keys(TIPOS) as Regreso["tipo"][]).map((t) => {
    const l = filas.filter((f) => f.tipo === t);
    return {
      t, l,
      piezas: l.reduce((a, f) => a + Number(f.piezas), 0),
      venta: l.reduce((a, f) => a + Number(f.piezas) * Number(f.precio ?? 0), 0),
      costo: l.reduce((a, f) => a + Number(f.piezas) * (costo(f) ?? 0), 0),
      sinCosto: l.filter((f) => costo(f) == null).reduce((a, f) => a + Number(f.piezas), 0),
    };
  });

  return (
    <>
      <div className="page-head">
        <div>
          <div className="muted"><Link href="/stock">← Stock en Full</Link></div>
          <h1>Lo que regresa de Full</h1>
          <div className="muted">Solo para consultar. Retiro y perdidas: foto de stock de Full más reciente. Devueltas a domicilio: reclamos desde el {fechaCorta(desde)}.</div>
        </div>
      </div>

      <div className="grid grid-3" style={{ marginBottom: 14 }}>
        {grupos.map((g) => (
          <div key={g.t} className="card">
            <div className="muted" style={{ fontSize: 13 }}>{TIPOS[g.t].titulo}</div>
            <div style={{ fontSize: 24, fontWeight: 800 }}>{num(g.piezas)} piezas</div>
            <div>{mxn(g.venta)} a precio de venta · {mxn(g.costo)} a costo{g.sinCosto > 0 ? ` (${num(g.sinCosto)} sin costo capturado)` : ""}</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{TIPOS[g.t].explica}</div>
          </div>
        ))}
      </div>

      <BuscarFilas tabla="regresos" placeholder="Buscar producto, publicación o estado…" />
      <div className="card tight">
        <TablaPorPaginas><div className="tbl-wrap">
          <table id="regresos">
            <thead><tr><th>Tipo</th><th>Fecha</th><th>Producto</th><th className="num">Piezas</th><th className="num">Precio de venta</th><th className="num">Costo</th><th>Estado</th><th>Referencia</th></tr></thead>
            <tbody>
              {filas.length === 0 && <tr><td colSpan={8} className="muted">Nada por ahora.</td></tr>}
              {filas.map((f, i) => {
                const c = costo(f);
                return (
                  <tr key={i} data-q={[TIPOS[f.tipo].titulo, f.producto, f.title, f.item_id, ESTADO[f.estado ?? ""] ?? f.estado].filter(Boolean).join(" ")}>
                    <td>{TIPOS[f.tipo].titulo}</td>
                    <td>{fechaCorta(f.fecha)}</td>
                    <td style={{ whiteSpace: "normal", maxWidth: 280 }}>{f.producto ?? <span className="tag warn">sin producto</span>}<div className="muted">{f.title}</div></td>
                    <td className="num">{num(f.piezas)}</td>
                    <td className="num">{mxn(Number(f.piezas) * Number(f.precio ?? 0))}</td>
                    <td className="num">{c == null ? "—" : mxn(Number(f.piezas) * c)}</td>
                    <td>{ESTADO[f.estado ?? ""] ?? f.estado}</td>
                    <td className="muted">{f.claim_id ? <Link href={`/reclamos/${f.claim_id}`}>reclamo {f.claim_id}</Link> : f.inventory_id}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div></TablaPorPaginas>
      </div>
    </>
  );
}
