"use client";

import { useActionState, useEffect, useRef, useState, startTransition } from "react";
import { useRouter } from "next/navigation";
import { registrarLlegadaEstado, type EstadoLlegada } from "../../actions";
import { agregarTallaEstado, type EstadoBodega } from "../../../bodega/actions";

export type ProdLlegada = {
  id: number; nombre: string; abierto: boolean;
  tallas: { id: number; color: string; talla: string; casa: number; deEsta: number; enFull: { n: number; fecha: string }[] }[];
};

const fechaCorta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Captura de lo que llegó de una compra, por talla. Muestra cuántas de cada talla ya se habían ido a Full. */
export function LlegadaForm({ compraId, productos }: { compraId: number; productos: ProdLlegada[] }) {
  const router = useRouter();
  const [estado, guardar, guardando] = useActionState<EstadoLlegada, FormData>(registrarLlegadaEstado, {});
  const [estadoTalla, agregar, agregando] = useActionState<EstadoBodega, FormData>(agregarTallaEstado, {});
  const [entra, setEntra] = useState<Record<number, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const tallaRef = useRef<HTMLFormElement>(null);

  useEffect(() => { if (estado.ok) { setEntra({}); formRef.current?.reset(); router.refresh(); } }, [estado.ok, estado.n, router]);
  useEffect(() => { if (estadoTalla.ok) { tallaRef.current?.reset(); router.refresh(); } }, [estadoTalla.ok, estadoTalla.n, router]);

  const total = Object.values(entra).reduce((a, v) => a + (Number(v) || 0), 0);
  const aFull = productos.flatMap((p) => p.tallas).reduce((a, t) => a + Math.min(Number(entra[t.id]) || 0, t.enFull.reduce((s, f) => s + f.n, 0)), 0);

  return (
    <>
      <form ref={formRef} onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => guardar(fd)); }}>
        <input type="hidden" name="compra_id" value={compraId} />
        {productos.map((p) => {
          const llegaron = p.tallas.reduce((a, t) => a + t.deEsta, 0);
          return (
            <details key={p.id} className="acc" style={{ borderTop: "1px solid var(--line)" }} open={p.abierto}>
              <summary><span className="acc-title"><b>{p.nombre}</b><span className="muted">{p.tallas.length} tallas{llegaron ? ` · ya llegaron ${llegaron}` : ""}</span></span></summary>
              <div className="tallas">
                {p.tallas.length === 0 && <p className="muted" style={{ padding: "6px 16px" }}>Sin tallas registradas: agrégalas abajo.</p>}
                {p.tallas.map((t) => {
                  const enFull = t.enFull.reduce((a, f) => a + f.n, 0);
                  const v = entra[t.id] ?? "";
                  return (
                    <div key={t.id} className="talla-fila" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }}>
                      <div>
                        <div className="t-nombre"><b>{[t.color, t.talla].filter(Boolean).join(" · ") || "Sin talla"}</b></div>
                        <div className="t-info">En bodega {t.casa}{t.deEsta ? ` · ${t.deEsta} ya de esta compra` : ""}</div>
                      </div>
                      <label>Llegan
                        <input name={`entra__${t.id}`} type="number" inputMode="numeric" min="0" step="1" placeholder="0" value={v}
                          className={Number(v) > 0 ? "cambiado" : ""} onChange={(e) => setEntra((s) => ({ ...s, [t.id]: e.target.value }))} />
                      </label>
                      {enFull > 0 && (
                        <div className="t-full">
                          Ya en Full: {enFull} ({t.enFull.map((f) => `envío del ${fechaCorta(f.fecha)}`).join(", ")}). Las primeras {enFull} que escribas aquí se cuentan como ya enviadas y no se quedan en bodega.
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </details>
          );
        })}
        <div className="tarjeta-pie">
          <input name="nota" placeholder="Nota (opcional): factura, quién recibió…" style={{ flex: "1 1 220px" }} />
          <label className="inline" style={{ fontSize: 15 }}><input type="checkbox" name="completa" style={{ width: 20, height: 20 }} /> Ya llegó todo lo de esta compra</label>
          <button className="btn" type="submit" disabled={guardando}>{guardando ? "Guardando…" : total ? `Registrar llegada (${total})` : "Registrar llegada"}</button>
        </div>
        {total > 0 && aFull > 0 && <p className="notice" style={{ margin: "0 16px 12px" }}>De las {total} piezas, {aFull} ya estaban en Full; quedarán {total - aFull} en bodega.</p>}
        {estado.error && (
          <p className="error" style={{ margin: "0 16px 12px" }}>
            {estado.error} {estado.sesion && <a href={`/login?sesion=1&next=${encodeURIComponent(`/gastos/compra/${compraId}`)}`} style={{ textDecoration: "underline", fontWeight: 600 }}>Entrar otra vez</a>}
          </p>
        )}
        {estado.ok && !guardando && <p className="aviso-ok" style={{ margin: "0 16px 12px" }}>{estado.ok}</p>}
      </form>

      <form ref={tallaRef} action={agregar} className="tarjeta-pie" style={{ borderTop: "1px dashed var(--line)" }}>
        <span className="muted">¿Falta una talla?</span>
        <select name="product_id" defaultValue={productos[0]?.id} aria-label="Producto" style={{ maxWidth: 200 }}>
          {productos.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
        <input name="color" placeholder="Color" style={{ width: 100 }} />
        <input name="talla" placeholder="Talla" inputMode="decimal" style={{ width: 80 }} />
        <button className="btn small secondary" type="submit" disabled={agregando}>{agregando ? "Agregando…" : "Agregar talla"}</button>
        {estadoTalla.error && <span className="error">{estadoTalla.error}</span>}
        {estadoTalla.ok && !agregando && <span className="aviso-ok">{estadoTalla.ok} Lo que ya escribiste sigue arriba.</span>}
      </form>
    </>
  );
}
