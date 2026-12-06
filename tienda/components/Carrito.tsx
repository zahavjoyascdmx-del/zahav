"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { revisarCarrito } from "@/app/acciones";
import { carrito, leerCarrito, subtotal, useCarrito, useMontado, vendibles } from "@/lib/carrito";
import { pesos } from "@/lib/formato";
import type { Linea } from "@/lib/tipos";
import { IconoCandado } from "./Iconos";

/** Revisa en el servidor el precio y la disponibilidad de hoy de lo que hay en el carrito. */
export function useRevision(): { revisando: boolean; cambios: string[] } {
  const [revisando, setRevisando] = useState(true);
  const [cambios, setCambios] = useState<string[]>([]);
  useEffect(() => {
    const l = leerCarrito();
    if (!l.length) {
      setRevisando(false);
      return;
    }
    let vivo = true;
    revisarCarrito(l.map((x) => ({ key: x.key, item_id: x.item_id, vid: x.vid })))
      .then((r) => {
        if (vivo) setCambios(carrito.actualizar(r));
      })
      .catch(() => {})
      .finally(() => vivo && setRevisando(false));
    return () => {
      vivo = false;
    };
  }, []);
  return { revisando, cambios };
}

export function envioDe(sub: number, cfg: { envio_gratis_desde: number; envio_costo: number }) {
  return sub <= 0 || sub >= cfg.envio_gratis_desde ? 0 : cfg.envio_costo;
}

export const ahorroDe = (l: Linea[]) => vendibles(l).reduce((s, x) => s + Math.max(0, x.precio_ml - x.precio) * x.cantidad, 0);

export function textoEntrega(x: Pick<Linea, "disp" | "dias">): string {
  if (x.disp === "inmediata") return "Envío inmediato";
  if (x.disp === "fabricacion") return x.dias ? `Se fabrica en ${x.dias} días` : "Se fabrica para ti";
  if (x.disp === "sobre_pedido") return "Sobre pedido";
  return "Agotada";
}

export default function Carrito({ cfg }: { cfg: { envio_gratis_desde: number; envio_costo: number } }) {
  const lineas = useCarrito();
  const montado = useMontado();
  const { revisando, cambios } = useRevision();

  if (!montado) return <p className="suave">Cargando tu carrito…</p>;
  if (!lineas.length)
    return (
      <div className="vacio">
        <p>Tu carrito está vacío.</p>
        <Link href="/joyas" className="boton">
          Ver joyas
        </Link>
      </div>
    );

  const sub = subtotal(lineas);
  const envio = envioDe(sub, cfg);
  const ahorro = ahorroDe(lineas);
  const falta = cfg.envio_gratis_desde - sub;
  const hayVendibles = vendibles(lineas).length > 0;

  return (
    <div className="dos-columnas">
      <div className="caja">
        {cambios.length > 0 && (
          <div className="aviso alerta" style={{ marginBottom: 16 }}>
            <p>Actualizamos tu carrito con los precios y existencias de hoy:</p>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              {cambios.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="lineas">
          {lineas.map((x) => {
            const agotada = x.disp === "agotado" || x.max < 1;
            return (
              <div className="linea" key={x.key}>
                <Link href={x.url} className="img">
                  {x.foto && <img src={x.foto} alt="" width={84} height={84} loading="lazy" referrerPolicy="no-referrer" />}
                </Link>
                <div>
                  <Link href={x.url} className="nombre">
                    {x.nombre}
                  </Link>
                  {x.etiqueta && <div className="detalle">{x.etiqueta}</div>}
                  <div className="detalle" style={agotada ? { color: "var(--error)" } : undefined}>
                    {agotada ? "Ya no está disponible" : textoEntrega(x)}
                  </div>
                  {!agotada && (
                    <div className="cantidad chica" style={{ marginTop: 10 }}>
                      <button type="button" aria-label="Menos" disabled={x.cantidad <= 1} onClick={() => carrito.cantidad(x.key, x.cantidad - 1)}>
                        −
                      </button>
                      <span aria-label="Cantidad">{x.cantidad}</span>
                      <button
                        type="button"
                        aria-label="Más"
                        disabled={x.cantidad >= Math.min(20, x.max || 20)}
                        onClick={() => carrito.cantidad(x.key, x.cantidad + 1)}
                      >
                        +
                      </button>
                    </div>
                  )}
                </div>
                <div className="derecha">
                  <strong style={agotada ? { textDecoration: "line-through", color: "var(--suave)" } : undefined}>{pesos(x.precio * x.cantidad)}</strong>
                  {x.precio_ml > x.precio && !agotada && <span className="mini tachado">{pesos(x.precio_ml * x.cantidad)}</span>}
                  <button type="button" className="quitar" onClick={() => carrito.quitar(x.key)}>
                    Quitar
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <p style={{ marginTop: 16 }}>
          <Link href="/joyas" className="enlace">
            Seguir comprando
          </Link>
        </p>
      </div>

      <aside className="caja resumen">
        <h2>Resumen</h2>
        <div className="totales">
          <div className="fila">
            <span>Subtotal</span>
            <span>{pesos(sub)}</span>
          </div>
          <div className="fila">
            <span>Envío</span>
            <span>{envio ? pesos(envio) : "Gratis"}</span>
          </div>
          <div className="fila total">
            <span>Total</span>
            <span>{pesos(sub + envio)}</span>
          </div>
          {ahorro > 0 && (
            <div className="fila ahorro">
              <span>Te ahorras contra Mercado Libre</span>
              <span>{pesos(ahorro)}</span>
            </div>
          )}
        </div>
        {falta > 0 && sub > 0 && (
          <div className="mini suave" style={{ marginBottom: 14 }}>
            <div className="barra-envio">
              <div style={{ width: `${Math.min(100, (sub / cfg.envio_gratis_desde) * 100)}%` }} />
            </div>
            Te faltan {pesos(falta)} para el envío gratis.
          </div>
        )}
        {hayVendibles ? (
          <Link href="/pagar" className={`boton ancho${revisando ? " cargando" : ""}`} aria-disabled={revisando}>
            <IconoCandado width={18} height={18} /> {revisando ? "Revisando precios…" : "Continuar al pago"}
          </Link>
        ) : (
          <div className="aviso info">Las piezas de tu carrito ya no están disponibles.</div>
        )}
        <p className="mini suave centro" style={{ marginTop: 12 }}>
          Pago seguro con Mercado Pago: tarjeta de crédito o débito, Apple Pay o saldo de Mercado Pago.
        </p>
      </aside>
    </div>
  );
}
