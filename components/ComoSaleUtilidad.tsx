import { mxn, num } from "@/lib/format";

/** Resultado de la función cierre_utilidad: LA utilidad del mes (Reporte, Cierre y Resumen anual usan esta). */
export type Utilidad = {
  mes: string; recibido: number; piezas: number; recibido_total?: number; recibido_sin_producto?: number;
  material: number; insumos: number; publicidad: number; publicidad_sin_producto: number;
  publicidad_bruta?: number; publicidad_bonificacion?: number; otros_cargos: number;
  gastos_fijos: Record<string, number>; gastos_fijos_total: number; gastos_mes: number;
  directas: { n: number; con_costo: number; sin_costo: number; utilidad: number; venta: number };
  utilidad_bruta?: number; utilidad_neta: number; utilidad_final: number;
  gastos_por_confirmar?: number; retiros?: number; queda_en_negocio?: number; publicidad_iva?: string; cargos_canceladas?: number;
};

/** Desglose de la utilidad, renglón por renglón, con lo que incluye cada uno. */
export function ComoSaleUtilidad({ u, anterior }: { u: Utilidad; anterior?: number | null }) {
  const bon = Number(u.publicidad_bonificacion ?? 0);
  const fila = (txt: string, ayuda: string, valor: string, cls?: string) => (
    <tr className={cls}><td>{txt}<div className="muted" style={{ fontSize: 12, whiteSpace: "normal" }}>{ayuda}</div></td><td className="num">{valor}</td></tr>
  );
  return (
    <div className="tbl-wrap">
      <table className="compact">
        <tbody>
          {fila(`Te depositó Mercado Pago (${num(u.piezas)} piezas con producto)`, "Venta menos comisión, envío a tu cargo, retenciones de IVA/ISR y cupones, de las órdenes pagadas del mes.", mxn(u.recibido))}
          {fila("Material", "Gramaje × precio del oro del mes de cada proveedor y kilataje, más piedra o costo de la pieza.", `−${mxn(u.material)}`)}
          {fila("Insumos", "Caja y empaque por pieza vendida.", `−${mxn(u.insumos)}`)}
          {fila("Publicidad", `Product Ads ${u.publicidad_iva === "sin" ? "sin IVA" : "con IVA (lo que cobra Mercado Libre)"} ${mxn(u.publicidad_bruta ?? u.publicidad + bon)}${bon > 0 ? ` menos ${mxn(bon)} que Mercado Libre bonificó` : ""}. La regla de IVA se cambia en Configuración.`, `−${mxn(u.publicidad)}`)}
          {fila("Utilidad neta", "Lo que dejan las ventas de Mercado Libre después de producto, insumos y publicidad.", mxn(u.utilidad_neta), "total")}
          {fila("Otros cargos de Mercado Libre", "Facturación de ML fuera de cada venta: almacenamiento y colecta de Full, stock antiguo, espacio extra, cargos por venta o devolución facturados aparte, Mi página. Ya descuenta las anulaciones de esos cargos.", `−${mxn(u.otros_cargos)}`)}
          {Number(u.cargos_canceladas) !== 0 && fila("Cargos en órdenes canceladas", "Lo que Mercado Libre descontó de ventas que al final se cancelaron o devolvieron (cargo por devolución, envío).", `−${mxn(u.cargos_canceladas ?? 0)}`)}
          {Number(u.gastos_fijos_total) > 0 && fila("Gastos fijos (Configuración)", Object.entries(u.gastos_fijos ?? {}).filter(([, x]) => Number(x) > 0).map(([k, x]) => `${k} ${mxn(x)}`).join(", "), `−${mxn(u.gastos_fijos_total)}`)}
          {fila("Gastos del mes", `Lo capturado en Gastos y proveedores (sueldos, renta, envíos, intereses, contabilidad…). Las compras a proveedor no entran aquí: ya están en Material.${Number(u.gastos_por_confirmar) > 0 ? ` Incluye ${mxn(u.gastos_por_confirmar ?? 0)} por confirmar.` : ""}`, `−${mxn(u.gastos_mes)}`)}
          {fila(`Ventas directas (${num(u.directas.con_costo)} de ${num(u.directas.n)} con costo)`, u.directas.sin_costo ? `${num(u.directas.sin_costo)} sin costo capturado no suman hasta que les pongas costo.` : "Precio menos costo de los pedidos fuera de Mercado Libre.", `+${mxn(u.directas.utilidad)}`)}
          {fila("Utilidad final", `La utilidad del mes. Es el mismo número en Reporte, Cierre de mes y Resumen anual.${Number(u.gastos_por_confirmar) > 0 ? ` Incluye ${mxn(u.gastos_por_confirmar ?? 0)} de gastos por confirmar.` : ""}`, mxn(u.utilidad_final), "total")}
          {anterior != null && <tr className="dim"><td>Mes anterior</td><td className="num">{mxn(anterior)}</td></tr>}
          {Number(u.retiros) > 0 && fila("Retiros del dueño", "Lo que sacaste para ti. No es gasto: no baja la utilidad.", `−${mxn(u.retiros ?? 0)}`)}
          {Number(u.retiros) > 0 && fila("Se quedó en el negocio", "Utilidad final menos retiros.", mxn(u.queda_en_negocio ?? 0), "total")}
          {Number(u.recibido_sin_producto ?? 0) > 50 && (
            <tr className="dim"><td colSpan={2} style={{ whiteSpace: "normal" }}>No entra: {mxn(u.recibido_sin_producto ?? 0)} depositados de publicaciones sin producto en el catálogo (no se sabe su costo). Asígnalas en Publicaciones.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
