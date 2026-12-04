"use client";

import { useEffect, useMemo, useRef, useState } from "react";

export type PrecioOro = { mes: string; proveedor: string; kilates: string; precio: number };
export type ProdCosto = { id: number; grams: number | null; cost_fixed: number | null; proveedor: string | null; kilates: string | null };

const mxn = (n: number) => new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(n);

/** Precio del oro del mes de la venta para ese proveedor y kilataje; si ese mes no está capturado, el último anterior. */
export function precioOroMes(precios: PrecioOro[], proveedor: string, kilates: string, fecha: string) {
  const mes = (fecha || new Date().toISOString()).slice(0, 7) + "-01";
  const f = precios.filter((p) => p.proveedor === proveedor && p.kilates === kilates).sort((a, b) => b.mes.localeCompare(a.mes));
  const exacto = f.find((p) => p.mes.slice(0, 7) === mes.slice(0, 7));
  const prev = f.find((p) => p.mes <= mes) ?? f[f.length - 1];
  const usado = exacto ?? prev;
  return usado ? { precio: Number(usado.precio), mes: usado.mes, estimado: !exacto } : null;
}

/**
 * Campos de costo de una venta directa: gramos, proveedor del oro, piedra/hechura y costo final.
 * Lee del mismo formulario el producto, el kilataje y la fecha. El costo se llena solo con
 * gramos × precio del oro del mes del proveedor + piedra (igual que el costo de las ventas de ML),
 * hasta que lo escribas a mano; "Usar sugerido" lo vuelve a poner.
 */
export function CostoSugerido({ precios, productos, inicial }: {
  precios: PrecioOro[];
  productos: ProdCosto[];
  inicial?: { gramos: number | null; proveedor_oro: string | null; costo_piedra: number | null; costo: number | null };
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState({ product_id: "", kilates: "", fecha: "" });
  const [gramos, setGramos] = useState(inicial?.gramos != null ? String(inicial.gramos) : "");
  const [proveedor, setProveedor] = useState(inicial?.proveedor_oro ?? "");
  const [piedra, setPiedra] = useState(inicial?.costo_piedra != null ? String(inicial.costo_piedra) : "");
  const [costo, setCosto] = useState(inicial?.costo != null ? String(inicial.costo) : "");
  const [manual, setManual] = useState(inicial?.costo != null);
  const proveedores = useMemo(() => [...new Set(precios.map((p) => p.proveedor))].sort(), [precios]);

  // Escucha los campos del formulario que no son de este componente.
  useEffect(() => {
    const f = ref.current?.closest("form");
    if (!f) return;
    const leer = () => {
      const val = (n: string) => (f.elements.namedItem(n) as HTMLInputElement | HTMLSelectElement | null)?.value ?? "";
      setForm({ product_id: val("product_id"), kilates: val("kilates"), fecha: val("fecha") });
    };
    leer();
    f.addEventListener("input", leer);
    f.addEventListener("change", leer);
    return () => { f.removeEventListener("input", leer); f.removeEventListener("change", leer); };
  }, []);

  const prod = productos.find((p) => String(p.id) === form.product_id);
  const g = gramos !== "" ? Number(gramos) : prod?.grams != null ? Number(prod.grams) : null;
  const prov = proveedor || prod?.proveedor || "";
  const kil = form.kilates || prod?.kilates || "";
  const pie = piedra !== "" ? Number(piedra) : prod?.cost_fixed != null ? Number(prod.cost_fixed) : 0;
  const oro = prov && kil ? precioOroMes(precios, prov, kil, form.fecha) : null;
  const sugerido = g != null && g > 0 && oro ? Math.round(g * oro.precio + pie) : g == null || g === 0 ? (pie > 0 ? Math.round(pie) : null) : null;

  useEffect(() => {
    if (!manual && sugerido != null) setCosto(String(sugerido));
  }, [sugerido, manual]);

  let explica = "Captura gramos, proveedor del oro y kilates (o elige un producto del catálogo) para calcular el costo.";
  if (g && !kil) explica = "Falta el kilataje para buscar el precio del oro.";
  else if (g && !prov) explica = "Falta el proveedor del oro.";
  else if (g && prov && kil && !oro) explica = `No hay precio del oro capturado para ${prov} ${kil}. Captúralo en Reporte mensual.`;
  else if (sugerido != null && oro && g) {
    explica = `${g} g × ${mxn(oro.precio)} (${prov} ${kil}, ${oro.estimado ? `último precio: ${oro.mes.slice(0, 7)}` : oro.mes.slice(0, 7)}) + piedra ${mxn(pie)} = ${mxn(sugerido)}`;
  } else if (sugerido != null) explica = `Solo piedra/hechura: ${mxn(sugerido)}`;

  return (
    <div ref={ref} style={{ display: "contents" }}>
      <label>Gramos de oro<input name="gramos" type="number" step="0.01" min="0" inputMode="decimal" value={gramos} onChange={(e) => setGramos(e.target.value)} placeholder={prod?.grams != null ? String(prod.grams) : "Ej. 3.2"} /></label>
      <label>Proveedor del oro
        <select name="proveedor_oro" value={proveedor} onChange={(e) => setProveedor(e.target.value)}>
          <option value="">{prod?.proveedor ? `${prod.proveedor} (del catálogo)` : "—"}</option>
          {proveedores.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      <label>Piedra y hechura<input name="costo_piedra" type="number" step="0.01" min="0" inputMode="decimal" value={piedra} onChange={(e) => setPiedra(e.target.value)} placeholder={prod?.cost_fixed != null ? String(prod.cost_fixed) : "0"} /></label>
      <label>Costo de la pieza
        <input name="costo" type="number" step="0.01" min="0" inputMode="decimal" value={costo}
          onChange={(e) => { setCosto(e.target.value); setManual(e.target.value !== ""); }} placeholder="se calcula solo" />
      </label>
      <div className="wide muted" style={{ gridColumn: "1 / -1", fontSize: 13 }}>
        {explica}
        {manual && sugerido != null && String(sugerido) !== costo && (
          <> · <button type="button" className="btn small secondary" onClick={() => { setManual(false); setCosto(String(sugerido)); }}>Usar sugerido {mxn(sugerido)}</button></>
        )}
      </div>
    </div>
  );
}
