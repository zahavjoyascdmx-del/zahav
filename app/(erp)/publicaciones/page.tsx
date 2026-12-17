import { createClient } from "@/lib/supabase/server";
import { addDays, mxn, num, todayCdmx } from "@/lib/format";
import { BuscarFilas } from "@/components/BuscarFilas";
import { ligarProducto } from "./actions";
import { TablaPorPaginas } from "@/components/TablaPorPaginas";
import { leer } from "@/lib/cache";

export const dynamic = "force-dynamic";

export default async function PublicacionesPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string }> }) {
  const { ok, error } = await searchParams;
  const supabase = await createClient();
  const hoy = todayCdmx();
  const desde = addDays(hoy, -29);
  const [items, visitas, prods, manual] = await Promise.all([
    supabase.from("meli_items").select("item_id,title,status,logistic_type,price,available_quantity,sold_quantity,permalink,has_variations,raw->tags,products(name)").order("status").order("title").range(0, 4999),
    // Suma en la base (meli_visits tiene miles de filas y la API corta en 1,000).
    leer(supabase.rpc("visitas_por_publicacion", { p_desde: desde, p_hasta: hoy })),
    supabase.from("products").select("name").eq("active", true).order("name"),
    supabase.from("meli_items_producto_manual").select("item_id"),
  ]);
  const ligadas = new Set(((manual.data ?? []) as { item_id: string }[]).map((m) => m.item_id));
  const vis = new Map<string, number>();
  if (!visitas.error) {
    for (const v of (visitas.data ?? []) as { item_id: string; visitas: number }[]) vis.set(v.item_id, Number(v.visitas));
  } else {
    // Respaldo mientras no exista la función: leer por páginas de 1,000.
    for (let from = 0; from < 100_000; from += 1000) {
      const { data } = await supabase.from("meli_visits").select("item_id,visits").gte("visit_date", desde)
        .order("visit_date").order("item_id").range(from, from + 999);
      for (const v of data ?? []) vis.set(v.item_id, (vis.get(v.item_id) ?? 0) + v.visits);
      if (!data || data.length < 1000) break;
    }
  }
  type Item = { item_id: string; title: string; status: string; logistic_type: string | null; price: number; available_quantity: number; sold_quantity: number; permalink: string; has_variations: boolean; tags: string[] | null; products: { name: string } | null };
  const rows = (items.data ?? []) as unknown as Item[];

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Publicaciones</h1>
          <div className="muted">{num(rows.length)} publicaciones en Mercado Libre · {num(rows.filter((r) => r.status === "active").length)} activas · {num(rows.filter((r) => (r.tags ?? []).includes("resale_enabled")).length)} en modo reventa (ML no cobra comisión ni retiene impuestos en esas ventas, pero paga un precio menor)</div>
        </div>
      </div>
      {ok && <p className="notice" style={{ background: "var(--calm-bg)", color: "var(--calm)", marginBottom: 14 }}>Liga guardada para {ok}. La tarea de cada hora ya no la cambia.</p>}
      {error && <p className="error" style={{ marginBottom: 14 }}>{error}</p>}
      <datalist id="productos">{((prods.data ?? []) as { name: string }[]).map((p) => <option key={p.name} value={p.name} />)}</datalist>
      <BuscarFilas tabla="publicaciones" placeholder="Buscar título, producto, MLM, estado…" />
      <div className="card tight">
        <TablaPorPaginas><div className="tbl-wrap">
          <table id="publicaciones">
            <thead><tr><th>Publicación</th><th>Producto</th><th>Estado</th><th>Modo</th><th>Logística</th><th className="num">Precio</th><th className="num">Stock pub.</th><th className="num">Visitas 30d</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.item_id} id={r.item_id} data-q={[r.title, r.item_id, r.products?.name ?? "sin mapear", r.status === "active" ? "activa" : r.status === "paused" ? "pausada" : r.status, r.logistic_type === "fulfillment" ? "full" : r.logistic_type, (r.tags ?? []).includes("resale_enabled") ? "reventa" : ""].filter(Boolean).join(" ")}>
                  <td><a href={r.permalink} target="_blank" rel="noreferrer">{r.title}</a></td>
                  <td>
                    <form action={ligarProducto} className="inline" style={{ gap: 4 }}>
                      <input type="hidden" name="item_id" value={r.item_id} />
                      <input name="producto" list="productos" defaultValue={r.products?.name ?? ""} placeholder="sin producto" aria-label="Producto" style={{ width: 170 }} />
                      <button className="btn small secondary" type="submit" title="Guardar liga">✓</button>
                    </form>
                    {!r.products?.name && <span className="tag warn">sin mapear</span>}
                    {ligadas.has(r.item_id) && <span className="muted" style={{ fontSize: 11 }}> ligada a mano</span>}
                  </td>
                  <td><span className={`tag ${r.status === "active" ? "ok" : r.status === "paused" ? "warn" : "neutral"}`}>{r.status}</span></td>
                  <td>{(r.tags ?? []).includes("resale_enabled") ? <span className="tag warn">Reventa</span> : <span className="tag neutral">Venta directa</span>}</td>
                  <td>{r.logistic_type === "fulfillment" ? "Full" : r.logistic_type ?? "—"}</td>
                  <td className="num">{mxn(r.price)}</td>
                  <td className={`num ${r.available_quantity === 0 ? "zero" : ""}`}>{num(r.available_quantity)}</td>
                  <td className="num">{vis.has(r.item_id) ? num(vis.get(r.item_id)) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div></TablaPorPaginas>
      </div>
    </>
  );
}
