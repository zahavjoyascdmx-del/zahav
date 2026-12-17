import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { fechaCorta, fechaHora, mxn, num } from "@/lib/format";
import { estadoRecepcion, RECEPCION, type Movimiento } from "@/lib/gastos";
import { ordenSeccion } from "@/lib/reporte";
import { actualizarCostoProducto, marcarRecepcion } from "../../actions";
import { BotonEnviar } from "@/components/BotonEnviar";
import { LlegadaForm, type ProdLlegada } from "./LlegadaForm";
import { leer } from "@/lib/cache";

export const dynamic = "force-dynamic";

type Prod = { id: number; name: string; category: string | null; kilates: string | null; proveedor: string; sort_order: number; cost_fixed: number | null };
type Var = { id: number; product_id: number; color: string; talla: string };
type MovStock = { variant_id: number; product_id: number; qty: number; created_at: string; note: string | null; created_by: string | null; kind: string };

/** Quién registró cada pieza de la compra: el equipo a mano, o el supervisor al encontrarla en Full o en un conteo. */
type Origen = "mano" | "full" | "conteo";
const origenDe = (r: MovStock): Origen => (r.kind === "conteo" || r.kind === "ajuste" ? "conteo" : r.created_by === "supervisor" ? "full" : "mano");
const ORIGEN: Record<Origen, { label: string; cls: string }> = {
  mano: { label: "A mano", cls: "ok" },
  full: { label: "Supervisor, por Full", cls: "warn" },
  conteo: { label: "Supervisor, por conteo", cls: "warn" },
};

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
    todos ? supabase.from("products").select("id,name,category,kilates,proveedor,sort_order,cost_fixed").eq("active", true)
      : supabase.from("products").select("id,name,category,kilates,proveedor,sort_order,cost_fixed").eq("active", true).eq("proveedor", proveedor),
    supabase.from("stock_movements").select("variant_id,product_id,qty,created_at,note,created_by,kind").eq("ref", `compra:${c.id}`).order("created_at"),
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
  const porOrigen: Record<Origen, number> = { mano: 0, full: 0, conteo: 0 };
  for (const r of recibidos) porOrigen[origenDe(r)] += Number(r.qty);
  const desglose = [porOrigen.mano && `${num(porOrigen.mano)} a mano`, porOrigen.full && `${num(porOrigen.full)} ya en Full`, porOrigen.conteo && `${num(porOrigen.conteo)} en conteos`].filter(Boolean).join(" · ");
  const est = estadoRecepcion(c);
  // Faltantes de envíos a Full de estas tallas (ya están en Full: al llegar no se quedan en bodega)
  const { data: faltRes } = await leer(supabase.rpc("compra_faltantes_full", { p_compra_id: c.id }));
  const faltPorVar = new Map<number, { n: number; fecha: string }[]>();
  for (const f of (faltRes ?? []) as { variant_id: number; faltante: number; fecha: string }[]) faltPorVar.set(f.variant_id, [...(faltPorVar.get(f.variant_id) ?? []), { n: Number(f.faltante), fecha: f.fecha }]);
  const productosForm: ProdLlegada[] = prods.map((p, i) => ({
    id: p.id, nombre: p.name, abierto: i < 3 && (!c.kilates || p.kilates === c.kilates) && !todos,
    tallas: vars.filter((v) => v.product_id === p.id && (v.color !== "" || v.talla !== ""))
      .sort((a, b) => a.color.localeCompare(b.color) || tallaNum(a.talla) - tallaNum(b.talla))
      .map((v) => ({ id: v.id, color: v.color, talla: v.talla, casa: casa.get(v.id) ?? 0, deEsta: recibidoPorVar.get(v.id) ?? 0, enFull: faltPorVar.get(v.id) ?? [] })),
  }));

  return (
    <>
      <div className="page-head">
        <div>
          <div className="muted"><Link href="/compras">← Compras de mercancía</Link> · <Link href={`/gastos/proveedor/${c.proveedor_id}`}>{proveedor}</Link></div>
          <h1>Compra #{c.id} · registrar llegada</h1>
          <div className="muted">
            {proveedor} · {fechaCorta(c.fecha)} · {mxn(c.monto)}{c.gramos ? ` · ${c.gramos} g` : ""}{c.kilates ? ` · ${c.kilates}` : ""}{c.concepto ? ` · ${c.concepto}` : ""}
          </div>
          {c.nota && <div className="muted" style={{ marginTop: 4 }}>{c.nota}</div>}
        </div>
        {est && <span className={`tag ${RECEPCION[est].cls}`} style={{ alignSelf: "center" }}>{RECEPCION[est].label}</span>}
      </div>

      {ok === "estado" && <p className="aviso-ok" style={{ marginBottom: 14 }}>Estado de la compra actualizado.</p>}
      {ok === "costo" && <p className="aviso-ok" style={{ marginBottom: 14 }}>Costo del producto actualizado.</p>}

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="kpi-row">
          <div className="kpi"><div className="label">Piezas ya recibidas</div><div className="value">{num(totalRecibido)}</div><div className="sub">{totalRecibido ? desglose : "todavía ninguna"}</div></div>
          <div className="kpi"><div className="label">Monto de la compra</div><div className="value">{mxn(c.monto)}</div><div className="sub">{c.forma_pago === "contado" ? "pagada de contado" : c.forma_pago === "credito" ? `a crédito${c.vence ? ` · vence ${fechaCorta(c.vence)}` : ""}` : ""}</div></div>
          {c.gramos ? <div className="kpi"><div className="label">Gramos</div><div className="value">{num(c.gramos)} g</div><div className="sub">{mxn(Number(c.monto) / Number(c.gramos))} por gramo</div></div> : null}
        </div>
      </div>

      <div className="card tight" style={{ marginBottom: 14 }}>
        <h2 style={{ padding: "12px 16px 0" }}>¿Qué llegó? <span className="muted">escribe las piezas por talla (se suman a lo que hay en bodega)</span></h2>
        <p className="muted" style={{ padding: "4px 16px 8px" }}>
          {todos ? "Mostrando todos los productos." : <>Productos de {proveedor}{c.kilates ? `; primero los de ${c.kilates}` : ""}. <Link href={`/gastos/compra/${c.id}?todos=1`} style={{ textDecoration: "underline" }}>Ver todos los productos</Link></>}
          {" "}¿Falta una talla? Agrégala abajo sin salir de aquí.
        </p>
        {prods.length === 0 && <p className="muted" style={{ padding: "0 16px 14px" }}>No hay productos activos de {proveedor} en el catálogo. <Link href={`/gastos/compra/${c.id}?todos=1`}>Ver todos</Link>.</p>}
        <LlegadaForm compraId={c.id} productos={productosForm} />
      </div>

      {c.piezas && Number(c.piezas) > 0 && prods.some((p) => !p.kilates) && (() => {
        const porPieza = Math.round((Number(c.monto) / Number(c.piezas)) * 100) / 100;
        const candidatos = prods.filter((p) => !p.kilates && Math.abs(Number(p.cost_fixed ?? 0) - porPieza) > 0.005);
        if (!candidatos.length) return null;
        return (
          <div className="card" style={{ marginBottom: 14 }}>
            <h2>Costo por pieza de esta compra: {mxn(porPieza)} <span className="muted">· {mxn(c.monto)} ÷ {num(Number(c.piezas))} piezas</span></h2>
            <p className="muted">¿Actualizar el costo del producto con el de esta compra? Así el reporte y los precios usan el costo nuevo.</p>
            {candidatos.map((p) => (
              <form key={p.id} action={actualizarCostoProducto} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "6px 0", borderTop: "1px solid var(--line)" }}>
                <input type="hidden" name="product_id" value={p.id} /><input type="hidden" name="compra_id" value={c.id} /><input type="hidden" name="costo" value={porPieza} />
                <span style={{ flex: "1 1 200px" }}>{p.name} <span className="muted">· hoy {p.cost_fixed ? mxn(p.cost_fixed) : "sin costo"}</span></span>
                <BotonEnviar className="btn small secondary" confirmar={`¿Cambiar el costo de ${p.name} a ${mxn(porPieza)} por pieza?`}>Usar {mxn(porPieza)}</BotonEnviar>
              </form>
            ))}
          </div>
        );
      })()}

      {recibidos.length > 0 && (
        <div className="card tight" style={{ marginBottom: 14 }}>
          <h2 style={{ padding: "12px 16px 0" }}>Lo que ya llegó de esta compra</h2>
          {(porOrigen.full > 0 || porOrigen.conteo > 0) && (
            <p className="muted" style={{ padding: "4px 16px 0", margin: 0 }}>Las marcadas “Supervisor” no se registraron al llegar: el supervisor las encontró en los envíos a Full o en el conteo de bodega y las ligó a esta compra, sin mover el stock.</p>
          )}
          <div className="tbl-wrap">
            <table className="compact">
              <thead><tr><th>Cuándo</th><th>Producto</th><th>Talla</th><th className="num">Piezas</th><th>Cómo se registró</th></tr></thead>
              <tbody>
                {recibidos.map((r, i) => {
                  const v = vars.find((x) => x.id === r.variant_id);
                  const p = prods.find((x) => x.id === r.product_id);
                  return <tr key={i}><td>{fechaHora(r.created_at)}</td><td>{p?.name ?? `Producto ${r.product_id}`}</td><td>{v ? `${v.color ? v.color + " · " : ""}${v.talla}` : r.variant_id}</td><td className="num">{num(r.qty)}</td><td><span className={`tag ${ORIGEN[origenDe(r)].cls}`}>{ORIGEN[origenDe(r)].label}</span></td></tr>;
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
