import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { addDays, fechaCorta, mxn, todayCdmx } from "@/lib/format";
import { gramosEnTexto, type Renglon } from "@/lib/gastos";
import { nombreMes } from "@/lib/reporte";

type Oro = { mes: string; proveedor: string; kilates: string; precio: number };

/**
 * Aviso cuando el costo de los productos usa un precio del oro que no es del mes (p. ej. octubre en diciembre)
 * o el de OTRO proveedor porque falta el suyo, y cómo se compara con lo que de verdad pagaste en tu última compra.
 */
export async function AvisoOro({ mes: mesParam }: { mes?: string }) {
  const hoy = todayCdmx();
  const mes = mesParam ?? hoy.slice(0, 8) + "01";
  const supabase = await createClient();
  const [prodsRes, oroRes, comprasRes] = await Promise.all([
    supabase.from("products").select("proveedor,kilates,grams").eq("active", true).not("kilates", "is", null).not("grams", "is", null),
    supabase.from("gold_prices").select("mes,proveedor,kilates,precio").lte("mes", mes).order("mes", { ascending: false }),
    supabase.from("proveedor_movimientos").select("fecha,monto,gramos,kilates,renglones,concepto,nota,proveedores(nombre)").eq("tipo", "compra").gte("fecha", addDays(hoy, -75)).order("fecha", { ascending: false }),
  ]);
  const precios = (oroRes.data ?? []) as Oro[];
  const combos = [...new Map(((prodsRes.data ?? []) as { proveedor: string; kilates: string }[]).map((p) => [`${p.proveedor}__${p.kilates}`, p])).values()];
  const avisos: string[] = [];
  const usados = new Map<string, { precio: number; kilates: string }[]>();
  for (const c of combos) {
    const propio = precios.find((x) => x.proveedor === c.proveedor && x.kilates === c.kilates);
    const otro = precios.find((x) => x.kilates === c.kilates);
    const usado = propio ?? otro;
    if (usado) usados.set(c.proveedor, [...(usados.get(c.proveedor) ?? []), { precio: Number(usado.precio), kilates: c.kilates }]);
    if (!propio && otro) avisos.push(`${c.proveedor} ${c.kilates}: no tiene precio propio y usa el de ${otro.proveedor} (${mxn(otro.precio)}/g de ${nombreMes(otro.mes).toLowerCase()})`);
    else if (propio && propio.mes.slice(0, 10) < mes) avisos.push(`${c.proveedor} ${c.kilates}: usa el oro de ${nombreMes(propio.mes).toLowerCase()} (${mxn(propio.precio)}/g)`);
  }
  if (!avisos.length) return null;

  // Lo que de verdad costó el gramo en la compra más reciente de cada proveedor (últimos 75 días).
  const compras: string[] = [];
  const vistos = new Set<string>();
  for (const m of (comprasRes.data ?? []) as unknown as { fecha: string; monto: number; gramos: number | null; kilates: string | null; renglones: Renglon[] | null; concepto: string | null; nota: string | null; proveedores: { nombre: string } | null }[]) {
    const prov = m.proveedores?.nombre ?? "";
    if (!usados.has(prov) || vistos.has(prov)) continue;
    const oro = (m.renglones ?? []).filter((r) => r.tipo === "oro" && Number(r.gramos) > 0);
    const usadosProv = usados.get(prov) ?? [];
    if (oro.length) {
      vistos.add(prov);
      for (const r of oro) {
        const real = Number(r.monto) / Number(r.gramos);
        const u = usadosProv.find((x) => x.kilates === r.kilates);
        if (u && Math.abs(real - u.precio) / real > 0.05) compras.push(`${prov} ${r.kilates}: tu compra del ${fechaCorta(m.fecha)} salió a ${mxn(real)}/g y el costo usa ${mxn(u.precio)} (${Math.round(((u.precio - real) / real) * 100)}%)`);
      }
      continue;
    }
    const g = Number(m.gramos) || gramosEnTexto(m.concepto) || gramosEnTexto(m.nota);
    if (g) {
      vistos.add(prov);
      const real = Number(m.monto) / g;
      compras.push(`${prov}: tu compra del ${fechaCorta(m.fecha)} salió a ${mxn(real)}/g (sin separar kilataje); el costo usa ${usadosProv.map((u) => `${mxn(u.precio)} en ${u.kilates}`).join(" y ")}`);
    }
  }

  return (
    <div className="notice" style={{ marginBottom: 14 }}>
      <b>El costo de los productos no usa el oro de {nombreMes(mes).toLowerCase()}.</b>
      <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
        {avisos.map((a, i) => <li key={i}>{a}</li>)}
        {compras.map((a, i) => <li key={`c${i}`}>{a}</li>)}
      </ul>
      <div style={{ marginTop: 4 }}>Captura el precio del mes en el <Link href={`/reporte?mes=${mes}`} prefetch={false} style={{ textDecoration: "underline" }}>Reporte mensual</Link> (ahí sale el sugerido de tus compras) para que costos, márgenes y pedido salgan bien.</div>
    </div>
  );
}
