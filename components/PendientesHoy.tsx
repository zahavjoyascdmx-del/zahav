import Link from "next/link";
import { diasDeVenta, motivoLiquidar, type SugeridaLiq } from "@/lib/liquidacion";
import { createClient } from "@/lib/supabase/server";
import { addDays, fechaCorta, mxn, num, todayCdmx } from "@/lib/format";
import { estadoCuenta, type Movimiento } from "@/lib/gastos";
import { mesAnterior, nombreMes } from "@/lib/reporte";
import { folio } from "@/lib/directas";
import { unaVezPorVentana, leer } from "@/lib/cache";

type Item = { key: string; urgente: boolean; texto: string; detalle?: string; href: string; accion: string };

/**
 * Bandeja "Pendientes de hoy" del Resumen: lo que hay que resolver, cada cosa con su enlace a donde se arregla.
 * Solo datos reales; si no hay nada pendiente no se muestra.
 */
export async function PendientesHoy() {
  const hoy = todayCdmx();
  const dia = Number(hoy.slice(8, 10));
  const mesActual = hoy.slice(0, 8) + "01";
  const supabase = await createClient();
  // Precio del oro: solo al cierre de mes (el dueño lo calcula a fin de mes). Del 28 en adelante revisa el mes actual; del 1 al 7, el anterior.
  const mesOro = dia >= 28 ? mesActual : dia <= 7 ? mesAnterior(mesActual) : null;
  // Gastos: en los primeros 5 días se revisa el mes anterior.
  const mesGastos = dia <= 5 ? mesAnterior(mesActual) : mesActual;

  // Crea los gastos fijos del mes si faltan (idempotente): basta revisarlo una vez cada 5 minutos, no en cada visita.
  await unaVezPorVentana(`gastos-recurrentes ${mesActual}`, () => supabase.rpc("generar_gastos_recurrentes", { p_mes: mesActual }));
  const { data: porConfirmar } = await leer(supabase.from("gastos_mensuales").select("monto").eq("por_confirmar", true).lte("mes", mesActual));
  const [sinRecibir, movsRes, directasRes, disputasRes, margenesRes, oroRes, gastosRes, fullRes, pubRes, tallasRes, liqRes] = await Promise.all([
    leer(supabase.rpc("compras_sin_recibir", { p_dias: 2 })),
    leer(supabase.from("proveedor_movimientos").select("*, proveedores(nombre)").order("fecha").order("id").limit(5000)),
    leer(supabase.from("direct_sales").select("id,cliente,precio_total,pagado,estado,entrega_estimada").not("estado", "in", "(cancelada,cotizacion)")),
    // Disputas ABIERTAS (en mediación); los contracargos ya resueltos no cuentan.
    leer(supabase.from("v_pagos").select("order_id,neto_efectivo").eq("en_disputa", true).eq("status", "in_mediation")),
    leer(supabase.rpc("margenes_productos", { p_dias: 60 })),
    mesOro ? leer(supabase.rpc("cierre_utilidad", { p_mes: mesOro })) : Promise.resolve({ data: null }),
    leer(supabase.from("gastos_mensuales").select("monto").eq("mes", mesGastos)),
    leer(supabase.rpc("full_alertas", { p_desde: addDays(hoy, -60), p_hasta: hoy })),
    leer(supabase.rpc("publicidad_sin_stock")),
    leer(supabase.rpc("publicidad_tallas_agotadas")),
    leer(supabase.rpc("liquidacion_sugerida")),
  ]);

  const items: Item[] = [];

  // 1) Compras sin entrada a bodega
  for (const c of (sinRecibir.data ?? []) as { id: number; proveedor: string; fecha: string; monto: number; dias: number }[]) {
    items.push({ key: `c${c.id}`, urgente: true, texto: `Registrar la llegada de la compra #${c.id} a ${c.proveedor} (${mxn(c.monto)})`, detalle: `comprada el ${fechaCorta(c.fecha)}, hace ${c.dias} días, y todavía sin entrada a bodega`, href: `/gastos/compra/${c.id}`, accion: "Registrar llegada" });
  }

  // 2) Pagos a proveedor vencidos o que vencen en 7 días
  const movs = ((movsRes.data ?? []) as (Movimiento & { proveedores: { nombre: string } | null })[]);
  const porProv = new Map<number, typeof movs>();
  for (const m of movs) porProv.set(m.proveedor_id, [...(porProv.get(m.proveedor_id) ?? []), m]);
  const en7 = addDays(hoy, 7);
  for (const [pid, lista] of porProv) {
    const e = estadoCuenta(lista, hoy);
    for (const m of lista) {
      const falta = e.pendientes.get(m.id) ?? 0;
      if (m.tipo !== "compra" || falta <= 0 || !m.vence || m.vence > en7) continue;
      const vencida = m.vence < hoy;
      items.push({ key: `v${m.id}`, urgente: vencida, texto: `${vencida ? "Pago vencido" : "Pago por vencer"} a ${m.proveedores?.nombre ?? "proveedor"}: ${mxn(falta)}`, detalle: `${vencida ? "venció" : "vence"} el ${fechaCorta(m.vence)}`, href: `/gastos/proveedor/${pid}`, accion: "Ver proveedor" });
    }
  }

  // 3) Ventas directas atrasadas o por cobrar
  for (const d of (directasRes.data ?? []) as { id: number; cliente: string; precio_total: number; pagado: number; estado: string; entrega_estimada: string | null }[]) {
    const falta = Number(d.precio_total) - Number(d.pagado);
    if (d.estado !== "entregada" && d.entrega_estimada && d.entrega_estimada < hoy) {
      items.push({ key: `d${d.id}`, urgente: true, texto: `Pedido ${folio(d.id)} de ${d.cliente} atrasado`, detalle: `entrega prometida el ${fechaCorta(d.entrega_estimada)}${falta > 0.5 ? ` · falta cobrar ${mxn(falta)}` : ""}`, href: `/directas/${d.id}`, accion: "Abrir pedido" });
    } else if (d.estado === "entregada" && falta > 0.5) {
      items.push({ key: `d${d.id}`, urgente: false, texto: `Cobrar ${mxn(falta)} a ${d.cliente} (pedido ${folio(d.id)})`, detalle: "ya se entregó y no está pagado completo", href: `/directas/${d.id}`, accion: "Registrar pago" });
    }
  }

  // 4) Disputas abiertas (en mediación)
  const disp = (disputasRes.data ?? []) as { order_id: number; neto_efectivo: number }[];
  const nDisp = new Set(disp.map((d) => d.order_id)).size;
  if (nDisp > 0) {
    items.push({ key: "disp", urgente: true, texto: `${num(nDisp)} ${nDisp === 1 ? "venta" : "ventas"} en disputa abierta por ${mxn(disp.reduce((a, d) => a + Number(d.neto_efectivo), 0))}`, detalle: "Mercado Pago retiene el dinero hasta que se resuelva; responde a tiempo", href: "/ventas?dias=90", accion: "Ver ventas" });
  }

  // 5) Productos que no llegan al margen objetivo (1.8× o el que esté en Configuración)
  // Un renglón por producto (la consulta separa liquidación y precio normal). Sin ventas en reventa se usa el margen de venta directa.
  const filasMargen = (margenesRes.data ?? []) as { producto: string; cumple: boolean | null; margen_rev: number | null; margen_dir: number | null; objetivo: number }[];
  const bajos = [...new Set(filasMargen.filter((f) => f.cumple === false || (f.margen_rev == null && f.margen_dir != null && Number(f.margen_dir) < Number(f.objetivo))).map((f) => f.producto))].map((producto) => ({ producto }));
  if (bajos.length) {
    items.push({ key: "margen", urgente: false, texto: `${num(bajos.length)} ${bajos.length === 1 ? "producto vende" : "productos venden"} debajo del margen objetivo`, detalle: bajos.slice(0, 4).map((b) => b.producto).join(", ") + (bajos.length > 4 ? "…" : ""), href: "/precios", accion: "Revisar precios" });
  }

  // 6) Precio del oro faltante (solo al cierre de mes)
  if (mesOro) {
    const u = oroRes.data as { precios_oro?: { proveedor: string; kilates: string; capturado_este_mes: boolean }[] } | null;
    const faltan = (u?.precios_oro ?? []).filter((p) => !p.capturado_este_mes);
    if (faltan.length) {
      items.push({ key: "oro", urgente: dia <= 7, texto: `Capturar el precio del oro de ${nombreMes(mesOro).toLowerCase()}`, detalle: `falta: ${faltan.map((p) => `${p.proveedor} ${p.kilates}`).join(", ")}. La app sugiere el promedio de las compras del mes.`, href: `/reporte?mes=${mesOro}`, accion: "Capturar precio" });
    }
  }

  // 7) Gastos del mes en cero
  const totalGastos = ((gastosRes.data ?? []) as { monto: number }[]).reduce((a, g) => a + Number(g.monto), 0);
  if (totalGastos === 0 && (dia >= 10 || mesGastos !== mesActual)) {
    items.push({ key: "gastos", urgente: false, texto: `No hay gastos de operación capturados en ${nombreMes(mesGastos).toLowerCase()}`, detalle: "sueldos, renta, envíos, comisiones… sin ellos la utilidad final sale más alta de lo real", href: `/gastos?mes=${mesGastos}#gastos`, accion: "Capturar gastos" });
  }

  // 9) Avisos que antes salían sueltos arriba del Resumen
  const full = ((fullRes.data ?? []) as { revisada: boolean; producto: string }[]).filter((a) => !a.revisada);
  if (full.length) items.push({ key: "full", urgente: true, texto: `Llegaron a Full piezas que no cuadran con bodega en ${num(full.length)} ${full.length === 1 ? "talla" : "tallas"}`, detalle: [...new Set(full.map((a) => a.producto))].slice(0, 3).join(", ") + " · puede ser una etiqueta equivocada", href: "/ingresos-full#alertas", accion: "Revisar" });
  const pub = (pubRes.data ?? []) as { ad_status: string; title: string; gasto_7d: number }[];
  if (pub.length) {
    const activos = pub.filter((f) => f.ad_status === "active").length;
    items.push({ key: "pub", urgente: activos > 0, texto: `${num(pub.length)} ${pub.length === 1 ? "anuncio" : "anuncios"} de publicidad sin stock en Full${activos ? ` (${activos} siguen activos)` : ""}`, detalle: `gastaron ${mxn(pub.reduce((a, f) => a + Number(f.gasto_7d ?? 0), 0))} en 7 días`, href: "/stock#publicidad", accion: "Revisar" });
  }
  const tallas = (tallasRes.data ?? []) as { title: string; gasto_7d: number }[];
  if (tallas.length) items.push({ key: "tallas", urgente: false, texto: `${num(tallas.length)} ${tallas.length === 1 ? "publicación con publicidad tiene" : "publicaciones con publicidad tienen"} agotadas las tallas que más venden`, detalle: tallas.slice(0, 2).map((t) => t.title).join(", "), href: "/stock#tallas-publicidad", accion: "Revisar" });
  // Liquidación: vende muy lento o tiene mucho dinero parado con muchos días de venta. Lo más caro primero.
  const liq = ((liqRes.data ?? []) as (SugeridaLiq & { producto: string; color: string })[])
    .filter((f) => motivoLiquidar(f, hoy)).sort((a, b) => Number(b.valor_costo) - Number(a.valor_costo));
  if (liq.length) items.push({
    key: "liq", urgente: false,
    texto: `${mxn(liq.reduce((a, f) => a + Number(f.valor_costo ?? 0), 0))} a costo parados en ${num(liq.length)} ${liq.length === 1 ? "producto que se vende" : "productos que se venden"} muy lento`,
    detalle: liq.slice(0, 3).map((f) => `${f.producto}${f.color ? ` ${f.color}` : ""}: ${mxn(f.valor_costo)}, ${Number.isFinite(diasDeVenta(f)) ? `${num(Math.round(diasDeVenta(f)))} días de venta` : "sin ventas"}`).join(" · ") + " · considera liquidación",
    href: "/precios#liquidacion-sugerida", accion: "Revisar",
  });

  // 8) Gastos de cada mes por confirmar
  const pc = (porConfirmar ?? []) as { monto: number }[];
  if (pc.length) {
    items.push({ key: "confirmar", urgente: false, texto: `Confirmar ${pc.length} ${pc.length === 1 ? "gasto" : "gastos"} de cada mes (${mxn(pc.reduce((a, g) => a + Number(g.monto), 0))})`, detalle: "se crearon solos; revisa que el monto sea el de este mes", href: `/gastos?mes=${mesActual}#gastos`, accion: "Confirmar" });
  }

  if (!items.length) return null;
  items.sort((a, b) => Number(b.urgente) - Number(a.urgente));
  const renglon = (it: Item) => (
    <div key={it.key} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "8px 0", borderTop: "1px solid var(--line)" }}>
      <span style={{ flex: "1 1 220px" }}>
        {it.urgente ? <span className="tag bad" style={{ marginRight: 6 }}>Urgente</span> : null}
        <b>{it.texto}</b>
        {it.detalle && <div className="muted">{it.detalle}</div>}
      </span>
      <Link className="btn small" href={it.href} prefetch={false}>{it.accion}</Link>
    </div>
  );
  return (
    <div className="card" style={{ marginBottom: 14, borderLeft: "4px solid var(--alarm)" }}>
      <h2>Pendientes de hoy <span className="muted">· {num(items.length)} {items.length === 1 ? "cosa" : "cosas"} por resolver</span></h2>
      {items.slice(0, 3).map(renglon)}
      {items.length > 3 && (
        <details>
          <summary className="muted" style={{ cursor: "pointer", padding: "8px 0", borderTop: "1px solid var(--line)" }}>Ver {items.length - 3} más</summary>
          {items.slice(3).map(renglon)}
        </details>
      )}
    </div>
  );
}

/** Lo que se ve mientras se revisan los pendientes (para que el resto del Resumen salga de inmediato). */
export function PendientesCargando() {
  return <div className="card" style={{ marginBottom: 14 }}><h2>Pendientes de hoy</h2><div className="skeleton" style={{ height: 60 }} /></div>;
}
