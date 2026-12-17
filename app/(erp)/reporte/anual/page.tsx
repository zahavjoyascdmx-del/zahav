import Link from "next/link";
import { VerColumnas } from "@/components/VerColumnas";
import { createClient } from "@/lib/supabase/server";
import { mxn, num } from "@/lib/format";
import type { Utilidad } from "@/components/ComoSaleUtilidad";
import { leer } from "@/lib/cache";

export const dynamic = "force-dynamic";

type R = {
  mes: string; ordenes: number; piezas: number; venta: number; comision: number; envio: number; ret_iva: number; ret_isr: number; cupon: number;
  neto_recibido: number; material: number; insumos: number; sin_costo: number; utilidad: number; canceladas: number; directas_n: number; directas: number; directas_cobrado: number; devueltas: number; en_disputa: number; disputa_monto: number;
};
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const mesTxt = (iso: string) => `${MESES[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

export default async function ReporteAnualPage() {
  const supabase = await createClient();
  const { data, error } = await leer(supabase.rpc("reporte_por_mes", { p_meses: 13 }));
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as R[];
  // La utilidad de cada mes sale de cierre_utilidad, la misma función del Reporte mensual y del Cierre (en paralelo).
  const utils = await Promise.all(rows.map((r) => leer(supabase.rpc("cierre_utilidad", { p_mes: r.mes })).then((x) => (x.data ?? null) as Utilidad | null)));
  const U = (i: number) => utils[i];
  const gastosDe = (u: Utilidad | null) => (u ? Number(u.gastos_fijos_total) + Number(u.gastos_mes) : 0);
  const sum = (k: keyof R) => rows.slice(1).reduce((a, r) => a + Number(r[k]), 0);
  const sumU = (f: (u: Utilidad) => number) => utils.slice(1).reduce((a, u) => a + (u ? f(u) : 0), 0);
  const pct = (a: number, b: number) => (Number(b) ? `${((Number(a) / Number(b)) * 100).toFixed(0)}%` : "—");
  return (
    <>
      <div className="page-head">
        <div>
          <div className="muted"><Link href="/reporte">← Reporte mensual por producto</Link></div>
          <h1>Resumen anual</h1>
          <div className="muted">Mes por mes con cargos reales de Mercado Pago. Material = gramaje × precio del oro del mes de cada proveedor + piedra o plata; insumos por pieza. La utilidad final es la misma del Reporte mensual y del Cierre de mes: depositado − material − insumos − publicidad − otros cargos de ML − gastos + ventas directas.</div>
        </div>
      </div>
      <div className="card tight">
        <div className="tbl-wrap">
          <VerColumnas /><table className="compact mh-2 mh-5 mh-6 mh-7 mh-8 mh-9 mh-11 mh-12 mh-13 mh-14 mh-15 mh-18 mh-19">
            <thead>
              <tr>
                <th>Mes</th><th className="num">Órdenes</th><th className="num">Piezas</th><th className="num">Venta</th><th className="num">Comisión</th><th className="num">Envíos</th>
                <th className="num">IVA</th><th className="num">ISR</th><th className="num">Cupones</th><th className="num">Depositado</th><th className="num">Material</th><th className="num">Insumos</th>
                <th className="num">Publicidad</th><th className="num">Otros cargos ML</th><th className="num">Gastos</th><th className="num">Utilidad final</th><th className="num">Margen</th>
                <th className="num">Cancel. / devueltas</th><th className="num">Directas</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.mes} style={i === 0 ? { opacity: 0.7 } : undefined}>
                  <td style={{ fontWeight: 600 }}>{mesTxt(r.mes)}{i === 0 && <div className="muted">en curso</div>}</td>
                  <td className="num">{num(r.ordenes)}</td>
                  <td className="num">{num(r.piezas)}</td>
                  <td className="num">{mxn(r.venta)}</td>
                  <td className="num">{mxn(r.comision)}</td>
                  <td className="num">{mxn(r.envio)}</td>
                  <td className="num">{mxn(r.ret_iva)}</td>
                  <td className="num">{mxn(r.ret_isr)}</td>
                  <td className="num">{mxn(r.cupon)}</td>
                  <td className="num" style={{ fontWeight: 600 }}>{mxn(r.neto_recibido)}</td>
                  <td className="num">{mxn(r.material)}{Number(r.sin_costo) > 0 && <div className="muted">{num(r.sin_costo)} líneas sin costo</div>}</td>
                  <td className="num">{mxn(r.insumos)}</td>
                  <td className="num">{U(i) ? mxn(U(i)!.publicidad) : "—"}</td>
                  <td className="num">{U(i) ? mxn(U(i)!.otros_cargos) : "—"}</td>
                  <td className="num">{U(i) ? mxn(gastosDe(U(i))) : "—"}</td>
                  <td className="num" style={{ fontWeight: 700, color: Number(U(i)?.utilidad_final ?? 0) >= 0 ? "var(--calm)" : "var(--alarm)" }}>{U(i) ? mxn(U(i)!.utilidad_final) : "—"}{Number(U(i)?.directas.utilidad ?? 0) ? <div className="muted">incluye directas {mxn(U(i)!.directas.utilidad)}</div> : null}</td>
                  <td className="num">{U(i) ? pct(U(i)!.utilidad_final, r.venta) : "—"}</td>
                  <td className="num">{num(r.canceladas)}{Number(r.devueltas) > 0 && <div className="muted">{num(r.devueltas)} devueltas</div>}{Number(r.en_disputa) > 0 && <div className="muted">{num(r.en_disputa)} en disputa</div>}</td>
                  <td className="num">{Number(r.directas_n) ? `${num(r.directas_n)} · ${mxn(r.directas)}` : "—"}</td>
                </tr>
              ))}
              {rows.length > 1 && (
                <tr style={{ background: "#f8faf8", fontWeight: 700 }}>
                  <td>Meses completos</td>
                  <td className="num">{num(sum("ordenes"))}</td><td className="num">{num(sum("piezas"))}</td><td className="num">{mxn(sum("venta"))}</td>
                  <td className="num">{mxn(sum("comision"))}</td><td className="num">{mxn(sum("envio"))}</td><td className="num">{mxn(sum("ret_iva"))}</td>
                  <td className="num">{mxn(sum("ret_isr"))}</td><td className="num">{mxn(sum("cupon"))}</td><td className="num">{mxn(sum("neto_recibido"))}</td>
                  <td className="num">{mxn(sum("material"))}</td><td className="num">{mxn(sum("insumos"))}</td><td className="num">{mxn(sumU((u) => Number(u.publicidad)))}</td><td className="num">{mxn(sumU((u) => Number(u.otros_cargos)))}</td><td className="num">{mxn(sumU((u) => gastosDe(u)))}</td>
                  <td className="num">{mxn(sumU((u) => Number(u.utilidad_final)))}</td>
                  <td className="num">{pct(sumU((u) => Number(u.utilidad_final)), sum("venta"))}</td><td className="num">{num(sum("canceladas"))}</td><td className="num">{mxn(sum("directas"))}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="muted" style={{ marginTop: 10 }}>Las retenciones de IVA e ISR aparecen desde enero de 2026 porque Mercado Pago no las reporta antes. El precio del oro por mes y proveedor se captura en el reporte mensual.</p>
    </>
  );
}
