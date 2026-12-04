import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fechaCorta, fechaHora, mxn, num } from "@/lib/format";
import { estadoRecepcion, RECEPCION, type Movimiento } from "@/lib/gastos";
import { ordenSeccion } from "@/lib/reporte";
import { marcarRecepcion, registrarLlegada } from "../../actions";

export const dynamic = "force-dynamic";

type Prod = { id: number; name: string; category: string | null; kilates: string | null; proveedor: string; sort_order: number };
type Var = { id: number; product_id: number; color: string; talla: string };
type MovStock = { variant_id: number; product_id: number; qty: number; created_at: string; note: string | null; created_by: string | null };

const tallaNum = (t: string) => { const n = parseFloat(t.replace(/[^0-9.]/g, "")); return Number.isFinite(n) ? n : 999; };

export default async function CompraLlegadaPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; completa?: string; error?: string; todos?: string }> }) {
  const { id } = await params;
  const { ok, completa, error, todos } = await searchParams;
  const supabase = await createClient();
  const { data: compra } = await supabase.from("proveedor_movimientos").select("*, proveedores(nombre)").eq("id", Number(id)).eq("tipo", "compra").maybeSingle();
  if (!compra) notFound();
  const c = compra as Movimiento & { proveedores: { nombre: string } | null };
  const proveedor = c.proveedores?.nombre ?? "";

  const [prodsRes, recibidoRes] = await Promise.all([
    todos ? supabase.from("products").select("id,name,category,kilates,proveedor,sort_order").eq("active", true)
      : supabase.from("products").select("id,name,category,kilates,proveedor,sort_order").eq("active", true).eq("proveedor", proveedor),
    supabase.from("stock_movements").select("variant_id,product_id,qty,created_at,note,created_by").eq("ref", `compra:${c.id}`).order("created_at"),
  ]);
  const prods = ((prodsRes.data ?? []) as Prod[]).sort((a, b) =>
    // primero los del mismo kilataje de la compra
    Number(Boolean(c.kilates) && b.kilates === c.kilates) - Number(Boolean(c.kilates) && a.kilates === c.kilates)
    || ordenSeccion(a.proveedor, a.kilates, a.category) - ordenSeccion(b.proveedor, b.kilates, b.category) || a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const ids = prods.map((p) => p.id);
  const varsRes = ids.length ? await supabase.from("variants").select("id,product_id,color,talla").in("product_id", ids) : { data: [] };
  const vars = (varsRes.data ?? []) as Var[];
  const stockRes = vars.length ? await supabase.from("stock_bodega").select("variant_id,casa").in("variant_id", vars.map((v) => v.id)) : { data: [] };
  const casa = new Map(((stockRes.data ?? []) as { variant_id: number; casa: number }[]).map((s) => [s.variant_id, Number(s.casa)]));
  const recibidos = (recibidoRes.data ?? []) as MovStock[];
  const recibidoPorVar = new Map<number, number>();
  for (const r of recibidos) recibidoPorVar.set(r.variant_id, (recibidoPorVar.get(r.variant_id) ?? 0) + Number(r.qty));
  const totalRecibido = recibidos.reduce((a, r) => a + Number(r.qty), 0);
  const llegadas = [...new Set(recibidos.map((r) => r.created_at.slice(0, 16)))];
  const est = estadoRecepcion(c);
  const formId = "llegada";

  return (
    <>
      <div className="page-head">
        <div>
          <div className="muted"><Link href={`/gastos/proveedor/${c.proveedor_id}`}>← {proveedor}</Link></div>
          <h1>Registrar llegada · compra #{c.id}</h1>
          <div className="muted">
            {proveedor} · {fechaCorta(c.fecha)} · {mxn(c.monto)}{c.gramos ? ` · ${c.gramos} g` : ""}{c.kilates ? ` · ${c.kilates}` : ""}{c.concepto ? ` · ${c.concepto}` : ""}
          </div>
        </div>
        {est && <span className={`tag ${RECEPCION[est].cls}`} style={{ alignSelf: "center" }}>{RECEPCION[est].label}</span>}
      </div>

      {ok !== undefined && <p className="notice" style={{ background: "var(--calm-bg)", color: "var(--calm)", marginBottom: 14 }}>
        {Number(ok) > 0 ? `Listo: ${num(Number(ok))} piezas sumadas a la bodega.` : "Listo."} {completa ? "La compra quedó como recibida completa." : "Si todavía falta mercancía, la compra queda como \"llegó una parte\"."}
      </p>}
      {error === "piezas" && <p className="error" style={{ marginBottom: 14 }}>Escribe cuántas piezas llegaron en cada talla, o marca “Ya llegó todo”.</p>}

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="kpi-row">
          <div className="kpi"><div className="label">Piezas ya recibidas</div><div className="value">{num(totalRecibido)}</div><div className="sub">{llegadas.length ? `en ${llegadas.length} ${llegadas.length === 1 ? "llegada" : "llegadas"}` : "todavía ninguna"}</div></div>
          <div className="kpi"><div className="label">Monto de la compra</div><div className="value">{mxn(c.monto)}</div><div className="sub">{c.forma_pago === "contado" ? "pagada de contado" : c.forma_pago === "credito" ? `a crédito${c.vence ? ` · vence ${fechaCorta(c.vence)}` : ""}` : ""}</div></div>
          {c.gramos ? <div className="kpi"><div className="label">Gramos</div><div className="value">{num(c.gramos)} g</div><div className="sub">{mxn(Number(c.monto) / Number(c.gramos))} por gramo</div></div> : null}
        </div>
      </div>

      <form id={formId} action={registrarLlegada}><input type="hidden" name="compra_id" value={c.id} /></form>
      <div className="card tight" style={{ marginBottom: 14 }}>
        <h2 style={{ padding: "12px 16px 0" }}>¿Qué llegó? <span className="muted">escribe las piezas por talla (se suman a lo que hay en bodega)</span></h2>
        <p className="muted" style={{ padding: "4px 16px 8px" }}>
          {todos ? "Mostrando todos los productos." : <>Productos de {proveedor}{c.kilates ? `; primero los de ${c.kilates}` : ""}. <Link href={`/gastos/compra/${c.id}?todos=1`} style={{ textDecoration: "underline" }}>Ver todos los productos</Link></>}
          {" "}¿Falta una talla? Agrégala en <Link href="/bodega" style={{ textDecoration: "underline" }}>Bodega</Link> y regresa.
        </p>
        {prods.length === 0 && <p className="muted" style={{ padding: "0 16px 14px" }}>No hay productos activos de {proveedor} en el catálogo. <Link href={`/gastos/compra/${c.id}?todos=1`}>Ver todos</Link>.</p>}
        {prods.map((p, i) => {
          const lista = vars.filter((v) => v.product_id === p.id).sort((a, b) => a.color.localeCompare(b.color) || tallaNum(a.talla) - tallaNum(b.talla));
          const yaLlego = lista.reduce((a, v) => a + (recibidoPorVar.get(v.id) ?? 0), 0);
          return (
            <details key={p.id} className="acc" style={{ borderTop: "1px solid var(--line)" }} open={i < 3 && (!c.kilates || p.kilates === c.kilates) && !todos}>
              <summary><span className="acc-title"><b>{p.name}</b><span className="muted">{lista.length} tallas{yaLlego ? ` · ya llegaron ${num(yaLlego)}` : ""}</span></span></summary>
              <div className="tbl-wrap">
                <table className="compact editable">
                  <thead><tr><th>Color</th><th>Talla</th><th className="num">En bodega</th><th className="num">Llegan (+)</th></tr></thead>
                  <tbody>
                    {lista.map((v) => (
                      <tr key={v.id}>
                        <td>{v.color || "—"}</td>
                        <td>{v.talla || "—"}</td>
                        <td className="num">{num(casa.get(v.id) ?? 0)}{recibidoPorVar.get(v.id) ? <div className="muted">+{num(recibidoPorVar.get(v.id) ?? 0)} de esta compra</div> : null}</td>
                        <td className="num"><input form={formId} name={`entra__${v.id}`} type="number" inputMode="numeric" min="0" step="1" placeholder="0" style={{ width: 70 }} /></td>
                      </tr>
                    ))}
                    {lista.length === 0 && <tr><td colSpan={4} className="muted">Sin tallas registradas.</td></tr>}
                  </tbody>
                </table>
              </div>
            </details>
          );
        })}
        <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap", padding: "12px 16px 16px", borderTop: "1px solid var(--line)" }}>
          <input form={formId} name="nota" placeholder="Nota (opcional): factura, quién recibió…" style={{ flex: "1 1 220px" }} />
          <label className="inline"><input form={formId} type="checkbox" name="completa" /> Ya llegó todo lo de esta compra</label>
          <button form={formId} className="btn" type="submit">Registrar llegada</button>
        </div>
      </div>

      {recibidos.length > 0 && (
        <div className="card tight" style={{ marginBottom: 14 }}>
          <h2 style={{ padding: "12px 16px 0" }}>Lo que ya llegó de esta compra</h2>
          <div className="tbl-wrap">
            <table className="compact">
              <thead><tr><th>Cuándo</th><th>Producto</th><th>Talla</th><th className="num">Piezas</th></tr></thead>
              <tbody>
                {recibidos.map((r, i) => {
                  const v = vars.find((x) => x.id === r.variant_id);
                  const p = prods.find((x) => x.id === r.product_id);
                  return <tr key={i}><td>{fechaHora(r.created_at)}</td><td>{p?.name ?? `Producto ${r.product_id}`}</td><td>{v ? `${v.color ? v.color + " · " : ""}${v.talla}` : r.variant_id}</td><td className="num">{num(r.qty)}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <details className="card acc" style={{ marginBottom: 14 }}>
        <summary><span className="acc-title"><b>Otras opciones</b><span className="muted">si esta compra no lleva piezas a bodega o ya las habías registrado</span></span></summary>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", padding: "0 16px 16px" }}>
          {est !== "recibida" && (
            <form action={marcarRecepcion}>
              <input type="hidden" name="id" value={c.id} /><input type="hidden" name="proveedor_id" value={c.proveedor_id} /><input type="hidden" name="estado" value="recibida" /><input type="hidden" name="volver" value={`/gastos/compra/${c.id}`} />
              <button className="btn small secondary" type="submit">Ya la había sumado en Bodega: marcar como recibida</button>
            </form>
          )}
          {est !== "no_aplica" && (
            <form action={marcarRecepcion}>
              <input type="hidden" name="id" value={c.id} /><input type="hidden" name="proveedor_id" value={c.proveedor_id} /><input type="hidden" name="estado" value="no_aplica" /><input type="hidden" name="volver" value={`/gastos/compra/${c.id}`} />
              <button className="btn small secondary" type="submit">No entra a bodega (piedras, servicio, saldo…)</button>
            </form>
          )}
          {est !== "pendiente" && (
            <form action={marcarRecepcion}>
              <input type="hidden" name="id" value={c.id} /><input type="hidden" name="proveedor_id" value={c.proveedor_id} /><input type="hidden" name="estado" value="pendiente" /><input type="hidden" name="volver" value={`/gastos/compra/${c.id}`} />
              <button className="btn small secondary" type="submit">Volver a “falta que llegue”</button>
            </form>
          )}
        </div>
      </details>
    </>
  );
}
