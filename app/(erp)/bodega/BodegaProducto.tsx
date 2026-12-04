"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, startTransition } from "react";
import { useRouter } from "next/navigation";
import { agregarTallaEstado, guardarProductoBodega, type EstadoBodega } from "./actions";

export type TallaBodega = { variant_id: number; color: string; talla: string; casa: number; full: number | null; transito: number | null; vendidas: number; agotadaFull: boolean };

const MOTIVOS = ["Compra a proveedor", "Fabricación propia", "Regalo o cambio", "Devolución de cliente", "Otro"];

/**
 * Tarjeta de un producto en Bodega, pensada para el iPhone: una fila por talla con "En bodega" (conteo) y
 * "Llegaron (+)", un solo botón Guardar que se apaga mientras guarda, y el resultado o el error dentro de la tarjeta
 * sin perder lo escrito.
 */
export function BodegaProducto({ productId, nombre, sub, tallas, amazon, abierta, compraPendiente, nums }: {
  productId: number; nombre: string; sub: string; tallas: TallaBodega[]; amazon: number; abierta: boolean;
  compraPendiente?: { id: number; texto: string } | null; nums: { casa: number; full: number; amazon: number };
}) {
  const router = useRouter();
  const [estado, guardar, guardando] = useActionState<EstadoBodega, FormData>(guardarProductoBodega, {});
  const [estadoTalla, agregar, agregando] = useActionState<EstadoBodega, FormData>(agregarTallaEstado, {});
  const [casa, setCasa] = useState<Record<number, string>>({});
  const [entra, setEntra] = useState<Record<number, string>>({});
  const [amz, setAmz] = useState<string>(String(amazon));
  const [cargadoAt, setCargadoAt] = useState(() => new Date().toISOString());
  const [abierto, setAbierto] = useState(abierta);
  const formRef = useRef<HTMLFormElement>(null);
  const tallaRef = useRef<HTMLFormElement>(null);
  const firma = tallas.map((t) => `${t.variant_id}:${t.casa}`).join(",") + `|${amazon}`;

  // Cuando llegan datos nuevos del servidor (después de guardar), los conteos vuelven a ser los guardados.
  useEffect(() => {
    setCasa(Object.fromEntries(tallas.map((t) => [t.variant_id, String(t.casa)])));
    setAmz(String(amazon));
    setCargadoAt(new Date().toISOString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firma]);
  useEffect(() => {
    if (estado.ok) { setEntra({}); router.refresh(); }
  }, [estado.ok, estado.n, router]);
  useEffect(() => {
    if (estadoTalla.ok) { tallaRef.current?.reset(); router.refresh(); }
  }, [estadoTalla.ok, estadoTalla.n, router]);

  const enviar = (confirmado: boolean) => {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    if (confirmado) fd.set("confirmado", "1");
    startTransition(() => guardar(fd));
  };
  const hayEntradas = Object.values(entra).some((v) => Number(v) > 0);

  return (
    <details id={`p${productId}`} className="card tight acc" open={abierto} onToggle={(e) => setAbierto((e.target as HTMLDetailsElement).open)}>
      <summary>
        <span className="acc-title"><b>{nombre}</b><span className="muted">{sub}</span></span>
        <span className="acc-nums">
          <span><b>{nums.casa}</b><small>bodega</small></span>
          <span><b>{nums.full}</b><small>Full</small></span>
          {nums.amazon > 0 && <span><b>{nums.amazon}</b><small>Amazon</small></span>}
        </span>
      </summary>

      <form ref={formRef} onSubmit={(e) => { e.preventDefault(); enviar(false); }}>
        <input type="hidden" name="product_id" value={productId} />
        <input type="hidden" name="cargado_at" value={cargadoAt} />
        <input type="hidden" name="orig_amazon" value={amazon} />
        <div className="tallas">
          {tallas.length === 0 && <p className="muted" style={{ padding: "8px 16px" }}>Este producto no tiene tallas registradas. Agrega una abajo.</p>}
          {tallas.map((t) => {
            const v = casa[t.variant_id] ?? String(t.casa);
            return (
              <div key={t.variant_id} className="talla-fila">
                <div>
                  <div className="t-nombre"><b>{[t.color, t.talla].filter(Boolean).join(" · ") || "Sin talla"}</b></div>
                  <div className="t-info">
                    Full {t.full ?? "—"}{t.transito ? ` (+${t.transito} en camino)` : ""} · vendió {t.vendidas} en 90 días
                    {t.agotadaFull && t.casa > 0 ? <span style={{ color: "var(--alarm)" }}> · agotada en Full, manda de bodega</span> : null}
                  </div>
                </div>
                <label>En bodega
                  <input type="hidden" name={`orig__${t.variant_id}`} value={t.casa} />
                  <input name={`casa__${t.variant_id}`} type="number" inputMode="numeric" min="0" step="1" value={v}
                    className={v !== String(t.casa) ? "cambiado" : ""}
                    onChange={(e) => setCasa((s) => ({ ...s, [t.variant_id]: e.target.value }))} />
                </label>
                <label>Llegaron +
                  <input name={`entra__${t.variant_id}`} type="number" inputMode="numeric" min="0" step="1" placeholder="0" value={entra[t.variant_id] ?? ""}
                    className={Number(entra[t.variant_id]) > 0 ? "cambiado" : ""}
                    onChange={(e) => setEntra((s) => ({ ...s, [t.variant_id]: e.target.value }))} />
                </label>
              </div>
            );
          })}
        </div>
        <div className="tarjeta-pie">
          <label className="inline muted">Amazon (total)
            <input name="amazon" type="number" inputMode="numeric" min="0" step="1" value={amz} onChange={(e) => setAmz(e.target.value)} style={{ width: 80 }} />
          </label>
          {hayEntradas && (
            <>
              <select name="motivo" defaultValue={compraPendiente ? "Compra a proveedor" : "Fabricación propia"} aria-label="De dónde llegó">
                {MOTIVOS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              <input name="nota" placeholder="Nota (factura, quién entregó…)" style={{ flex: "1 1 180px" }} />
            </>
          )}
          <button className="btn" type="submit" disabled={guardando}>{guardando ? "Guardando…" : "Guardar"}</button>
        </div>
        {hayEntradas && compraPendiente && (
          <p className="notice" style={{ margin: "0 16px 12px" }}>
            ¿Esta mercancía es de {compraPendiente.texto}? Mejor regístrala desde la compra para que quede ligada:{" "}
            <Link href={`/gastos/compra/${compraPendiente.id}`} style={{ textDecoration: "underline" }}>Registrar llegada de la compra</Link>
          </p>
        )}
        {estado.confirmar && (
          <div className="notice" style={{ margin: "0 16px 12px" }}>
            {estado.confirmar}
            <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
              <button type="button" className="btn small" disabled={guardando} onClick={() => enviar(true)}>Sí, mi conteo ya las descuenta: guardar</button>
              <button type="button" className="btn small secondary" onClick={() => { setCasa(Object.fromEntries(tallas.map((t) => [t.variant_id, String(t.casa)]))); router.refresh(); }}>No, vuelvo a contar</button>
            </div>
          </div>
        )}
        {estado.error && (
          <p className="error" style={{ margin: "0 16px 12px" }}>
            {estado.error} {estado.sesion && <a href={`/login?sesion=1&next=${encodeURIComponent(`/bodega#p${productId}`)}`} style={{ textDecoration: "underline", fontWeight: 600 }}>Entrar otra vez</a>}
            {estado.sesion && <span> (lo que escribiste sigue aquí; anótalo antes de salir)</span>}
          </p>
        )}
        {estado.ok && !guardando && <p className="aviso-ok" style={{ margin: "0 16px 12px" }}>{estado.ok}</p>}
      </form>

      <form ref={tallaRef} action={agregar} className="tarjeta-pie" style={{ borderTop: "1px dashed var(--line)" }}>
        <input type="hidden" name="product_id" value={productId} />
        <span className="muted">¿Falta una talla?</span>
        <input name="color" placeholder="Color" list="colores" style={{ width: 110 }} />
        <input name="talla" placeholder="Talla" inputMode="decimal" style={{ width: 80 }} />
        <button className="btn small secondary" type="submit" disabled={agregando}>{agregando ? "Agregando…" : "Agregar talla"}</button>
        {estadoTalla.error && <span className="error">{estadoTalla.error}</span>}
        {estadoTalla.ok && !agregando && <span className="aviso-ok">{estadoTalla.ok}</span>}
      </form>
    </details>
  );
}
