import Link from "next/link";
import { addDays, fechaCorta, mxn, num, todayCdmx } from "@/lib/format";
import { panelPendientes, parte } from "@/lib/panel-inicio";

const NIVEL: Record<string, string> = {
  green: "verde", "5_green": "verde", light_green: "verde claro", "4_light_green": "verde claro",
  yellow: "amarilla", "3_yellow": "amarilla", orange: "naranja", "2_orange": "naranja", red: "roja", "1_red": "roja",
};
const nivel = (x: string | null | undefined) => (x ? NIVEL[x] ?? x : "—");
const pct = (x: number | null | undefined) => (x == null ? "—" : `${(Number(x) * 100).toFixed(2)}%`);

type Var = { product_id: number; color: string; talla: string; piezas: number; available: number | null; in_transit: number | null; casa: number };

/** Las 4 preguntas del día, hasta arriba del Resumen: con datos reales, sin tener que buscar. */
export async function PreguntasDelDia() {
  const hoy = todayCdmx();
  const ayer = addDays(hoy, -1);
  const mes = hoy.slice(0, 8) + "01";
  // Sale de la consulta de Pendientes del Resumen (ver lib/panel-inicio.ts); cada dato tiene su consulta de respaldo.
  const panel = panelPendientes();
  const [ventasAyer, util, rep, vars, prods] = await Promise.all([
    parte<{ venta: number; ordenes: number; piezas: number }[]>(panel, "ventas_ayer", (sb) => sb.rpc("ventas_resumen", { p_desde: ayer, p_hasta: ayer })),
    parte(panel, "cierre_mes", (sb) => sb.rpc("cierre_utilidad", { p_mes: mes })),
    parte(panel, "reputacion", (sb) => sb.from("meli_reputation").select("fecha,level_id,real_level,protection_end_date,reclamos_real_rate,demoras_real_rate,canceladas_real_rate,ventas_60").order("fecha", { ascending: false }).limit(1).maybeSingle()),
    parte(panel, "variantes", (sb) => sb.rpc("ventas_variantes_todas", { p_desde: addDays(hoy, -59), p_hasta: hoy })),
    parte(panel, "productos", (sb) => sb.from("products").select("id,name").eq("active", true)),
  ]);
  const va = (ventasAyer.data?.[0] ?? null) as { venta: number; ordenes: number; piezas: number } | null;
  const u = util.data as { utilidad_final?: number; gastos_por_confirmar?: number } | null;
  const r = rep.data as { fecha: string; level_id: string | null; real_level: string | null; protection_end_date: string | null; reclamos_real_rate: number | null; demoras_real_rate: number | null; canceladas_real_rate: number | null } | null;
  const nombres = new Map(((prods.data ?? []) as { id: number; name: string }[]).map((p) => [p.id, p.name]));
  // Lo que se está acabando Y sí vende: 3+ piezas en 60 días y menos de 10 días de venta en Full + tránsito + bodega.
  const seAcaba = ((vars.data ?? []) as Var[])
    .filter((v) => nombres.has(v.product_id) && Number(v.piezas) >= 3)
    .map((v) => { const stock = Number(v.available ?? 0) + Number(v.in_transit ?? 0) + Number(v.casa ?? 0); return { ...v, stock, dias: stock / (Number(v.piezas) / 60) }; })
    .filter((v) => v.dias < 10)
    .sort((a, b) => Number(b.piezas) - Number(a.piezas));
  const diaDelMes = Number(hoy.slice(8, 10));
  const protegida = r && r.protection_end_date && r.level_id && r.real_level && nivel(r.level_id) !== nivel(r.real_level);

  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <h2>Preguntas del día</h2>
      <div className="kpi-row">
        <div className="kpi">
          <div className="label">¿Cuánto vendí ayer?</div>
          <div className="value">{mxn(va?.venta ?? 0)}</div>
          <div className="sub">{num(va?.piezas ?? 0)} piezas · {num(va?.ordenes ?? 0)} órdenes · {fechaCorta(ayer)}</div>
        </div>
        <div className="kpi">
          <div className="label">¿Cuánto llevo ganado este mes?</div>
          <div className="value" style={{ color: Number(u?.utilidad_final ?? 0) < 0 ? "var(--alarm)" : undefined }}>{mxn(u?.utilidad_final ?? 0)}</div>
          <div className="sub">utilidad final a {diaDelMes} {diaDelMes === 1 ? "día" : "días"} · <Link href={`/reporte?mes=${mes}`} prefetch={false}>ver cómo sale</Link>{Number(u?.gastos_por_confirmar) > 0 ? ` · incluye ${mxn(u?.gastos_por_confirmar ?? 0)} por confirmar` : ""}</div>
        </div>
        <div className="kpi">
          <div className="label">¿Cómo está mi reputación?</div>
          <div className="value" style={{ fontSize: 20, color: r?.real_level && /yellow|orange|red/.test(r.real_level) ? "var(--alarm)" : undefined }}>{r ? `Real: ${nivel(r.real_level)}` : "Sin dato"}</div>
          <div className="sub">
            {r ? <>reclamos {pct(r.reclamos_real_rate)} · demoras {pct(r.demoras_real_rate)} · cancelaciones {pct(r.canceladas_real_rate)}</> : "todavía no se sincroniza"}
            {protegida ? <> · ML muestra {nivel(r!.level_id)} solo por protección hasta {fechaCorta(String(r!.protection_end_date).slice(0, 10))}</> : null}
            {" · "}<Link href="/reclamos" prefetch={false}>reclamos</Link>
          </div>
        </div>
        <div className="kpi">
          <div className="label">¿Qué se me está acabando que sí vende?</div>
          <div className="value">{num(seAcaba.length)} {seAcaba.length === 1 ? "talla" : "tallas"}</div>
          <div className="sub">vendieron 3+ en 60 días y les quedan menos de 10 días · <Link href="/pedido" prefetch={false}>qué pedir</Link></div>
        </div>
      </div>
      {seAcaba.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary className="muted" style={{ cursor: "pointer" }}>Ver las {Math.min(8, seAcaba.length)} que más venden{seAcaba.length > 8 ? ` (de ${seAcaba.length})` : ""}</summary>
          {seAcaba.slice(0, 8).map((v, i) => (
            <div key={i} style={{ display: "flex", gap: 8, padding: "4px 0", borderTop: "1px solid var(--line)", flexWrap: "wrap" }}>
              <span style={{ flex: "1 1 200px" }}>{nombres.get(v.product_id)} <span className="muted">{[v.color, v.talla].filter(Boolean).join(" · ")}</span></span>
              <span className="muted">vendió {num(v.piezas)} · quedan {num(v.stock)}{v.stock > 0 ? ` (${Math.round(v.dias)} días)` : ""}</span>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

export function PreguntasCargando() {
  return <div className="card" style={{ marginBottom: 14 }}><h2>Preguntas del día</h2><div className="skeleton" style={{ height: 70 }} /></div>;
}
