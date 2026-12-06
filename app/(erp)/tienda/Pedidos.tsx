"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent } from "react";
import { CopyLink } from "@/components/CopyLink";
import { folio as folioVenta, whatsappUrl } from "@/lib/directas";
import { fechaHora, mxn } from "@/lib/format";
import {
  DISPONIBILIDAD, ESTADOS_GUIA, ESTADOS_PEDIDO, PAQUETERIAS, metodoPago, nombreEvento, nombrePaqueteria, textoDireccion, type TEvento,
  type TPedido,
} from "@/lib/tienda";
import { accionPedido } from "./actions";

const LISTO: Record<string, string> = {
  enviado: "Marcado como enviado. Le mandamos al cliente el correo con su número de guía.",
  entregado: "Marcado como entregado.",
  pagado: "Regresó a por enviar.",
  cancelar: "Pedido cancelado.",
  reintentar_guia: "Volvemos a intentar la guía. Tarda unos segundos.",
  reenviar_correos: "Reenviando los correos.",
  verificar_pago: "Revisando el pago en Mercado Pago…",
};
// Estas acciones terminan en segundo plano: se recarga la página unas veces para ver el resultado.
const EN_SEGUNDO_PLANO = ["enviado", "reintentar_guia", "reenviar_correos", "verificar_pago"];

const RECHAZOS: Record<string, string> = {
  cc_rejected_insufficient_amount: "fondos insuficientes",
  cc_rejected_bad_filled_security_code: "código de seguridad incorrecto",
  cc_rejected_bad_filled_date: "fecha de vencimiento incorrecta",
  cc_rejected_bad_filled_other: "datos de tarjeta incorrectos",
  cc_rejected_call_for_authorize: "el banco pidió autorizar el pago",
  cc_rejected_card_disabled: "tarjeta inactiva",
  cc_rejected_high_risk: "rechazado por prevención de fraude",
  cc_rejected_duplicated_payment: "pago duplicado",
  cc_rejected_max_attempts: "demasiados intentos",
  cc_rejected_other_reason: "el banco lo rechazó",
  pending_contingency: "en revisión",
  pending_review_manual: "en revisión manual",
  accredited: "acreditado",
};

export default function Pedidos({ pedidos, url }: { pedidos: TPedido[]; url: string }) {
  if (!pedidos.length) return <div className="card muted">No hay pedidos en esta vista.</div>;
  return (
    <div>
      {pedidos.map((p) => (
        <Pedido key={p.id} p={p} url={url} abierto={pedidos.length === 1} />
      ))}
    </div>
  );
}

function Pedido({ p, url, abierto }: { p: TPedido; url: string; abierto: boolean }) {
  const router = useRouter();
  const [ocupado, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const est = ESTADOS_PEDIDO[p.estado] ?? { label: p.estado, cls: "neutral" };
  const guia = p.guia_estado ? ESTADOS_GUIA[p.guia_estado] : null;
  const piezas = p.items.reduce((a, i) => a + i.cantidad, 0);
  const d = p.direccion ?? {};
  const lineas = textoDireccion(d);
  const recibe = d.nombre || p.nombre;
  const telRecibe = d.telefono || p.telefono;
  const pagado = Boolean(p.pagado_at);
  const vencido = p.estado === "pendiente" && new Date(p.expira).getTime() < Date.now();

  function correr(accion: string, datos: Record<string, string> = {}, confirmar?: string) {
    if (confirmar && !window.confirm(confirmar)) return;
    setMsg(null);
    start(async () => {
      const r = await accionPedido(p.id, accion, datos);
      if (!r?.ok) {
        setMsg({ ok: false, texto: r?.error ?? "No se pudo." });
        return;
      }
      setMsg({ ok: true, texto: LISTO[accion] ?? "Listo." });
      router.refresh();
      if (EN_SEGUNDO_PLANO.includes(accion)) for (const ms of [4000, 9000, 16000]) setTimeout(() => router.refresh(), ms);
    });
  }

  function marcarEnviado(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const datos = { guia: String(fd.get("guia") ?? "").trim(), paqueteria: String(fd.get("paqueteria") ?? "").trim(), rastreo: String(fd.get("rastreo") ?? "").trim() };
    const aviso = datos.guia ? undefined : "¿Marcar como enviado sin número de guía? (por ejemplo, si lo entregaste en persona)";
    correr("enviado", datos, aviso);
  }

  const textoCopiar = [recibe, ...lineas, `Tel. ${telRecibe}`].join("\n");
  const wa = whatsappUrl(p.telefono, `Hola ${p.nombre.split(" ")[0]}, te escribimos de ZAHAV Joyas por tu pedido ${p.folio}.`);

  return (
    <details className="card acc pedido" open={abierto}>
      <summary>
        <span className="acc-title">
          <b>
            {p.folio} · {p.nombre}
          </b>
          <span className="muted">
            {fechaHora(p.created_at)} · {piezas === 1 ? "1 pieza" : `${piezas} piezas`} · {p.items.map((i) => i.titulo).join(", ").slice(0, 90)}
          </span>
        </span>
        <span className="acc-nums">
          {p.estado === "pagado" && guia && <span className={`tag ${guia.cls}`}>{guia.label}</span>}
          <span className={`tag ${vencido ? "neutral" : est.cls}`}>{vencido ? "Venció sin pagar" : est.label}</span>
          <span>
            <b>{mxn(p.total)}</b>
          </span>
        </span>
      </summary>

      <div className="pedido-cuerpo">
        <div>
          <h3>Piezas</h3>
          <div className="tbl-wrap">
            <table className="compact">
              <tbody>
                {p.items.map((i) => (
                  <tr key={i.id}>
                    <td style={{ width: 52 }}>
                      {i.imagen ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={i.imagen} alt="" className="mini-foto" loading="lazy" />
                      ) : (
                        <span className="mini-foto" />
                      )}
                    </td>
                    <td className="pieza">
                      <a href={`https://articulo.mercadolibre.com.mx/${i.item_id.replace(/^MLM/, "MLM-")}`} target="_blank" rel="noopener noreferrer">
                        {i.titulo}
                      </a>
                      <div className="muted">
                        {[i.color, i.talla && `talla ${i.talla}`, i.item_id].filter(Boolean).join(" · ")}
                      </div>
                      <span className={`tag ${i.disponibilidad === "inmediata" ? "ok" : "warn"}`}>
                        {DISPONIBILIDAD[i.disponibilidad] ?? i.disponibilidad}
                        {i.dias ? ` · ${i.dias} días` : ""}
                      </span>
                    </td>
                    <td className="num">
                      {i.cantidad} × {mxn(i.precio)}
                      <div className="muted">ML {mxn(i.precio_ml)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <table className="compact totales">
            <tbody>
              <tr>
                <td>Subtotal</td>
                <td className="num">{mxn(p.subtotal)}</td>
              </tr>
              <tr>
                <td>Envío</td>
                <td className="num">{Number(p.envio) ? mxn(p.envio) : "Gratis"}</td>
              </tr>
              <tr className="total">
                <td>Total</td>
                <td className="num">{mxn(p.total)}</td>
              </tr>
              {Number(p.ahorro) > 0 && (
                <tr className="dim">
                  <td>El cliente ahorró contra Mercado Libre</td>
                  <td className="num">{mxn(p.ahorro)}</td>
                </tr>
              )}
            </tbody>
          </table>
          {p.notas && (
            <p className="pedido-nota">
              <b>Nota del cliente:</b> {p.notas}
            </p>
          )}
          {p.ventas_erp && p.ventas_erp.length > 0 && (
            <p className="muted">
              En Ventas directas:{" "}
              {p.ventas_erp.map((id, n) => (
                <span key={id}>
                  {n > 0 && ", "}
                  <Link href={`/directas/${id}`}>{folioVenta(id)}</Link>
                </span>
              ))}
            </p>
          )}
        </div>

        <div>
          <h3>Enviar a</h3>
          <p>
            <b>{recibe}</b>
            {lineas.map((l) => (
              <span key={l}>
                <br />
                {l}
              </span>
            ))}
            <br />
            Tel. {telRecibe}
          </p>
          <CopyLink url={textoCopiar} label="Copiar dirección" small />

          <h3>Cliente</h3>
          <p>
            {p.nombre}
            <br />
            <a href={`mailto:${p.email}`}>{p.email}</a>
            <br />
            <a href={wa} target="_blank" rel="noopener noreferrer">
              {p.telefono} (WhatsApp)
            </a>
            {!p.cliente_id && <span className="muted"> · compró sin cuenta</span>}
          </p>

          <h3>Pago</h3>
          {pagado ? (
            <p>
              Pagado {fechaHora(p.pagado_at)} con {metodoPago(p.mp_metodo, p.mp_tipo) || "Mercado Pago"}
              {p.mp_cuotas && p.mp_cuotas > 1 ? ` a ${p.mp_cuotas} meses` : ""}
              {p.mp_neto ? (
                <>
                  <br />
                  <span className="muted">
                    Te quedan {mxn(p.mp_neto)} después de comisiones · pago {p.mp_pago_id}
                  </span>
                </>
              ) : null}
            </p>
          ) : (
            <p>
              {p.mp_estado
                ? `Último intento: ${p.mp_estado === "rejected" ? "rechazado" : p.mp_estado}${p.mp_detalle ? ` (${RECHAZOS[p.mp_detalle] ?? p.mp_detalle})` : ""}`
                : "Aún no paga."}
              <br />
              <span className="muted">
                {vencido ? "El tiempo para pagar ya pasó; las piezas se liberaron." : `Tiene hasta ${fechaHora(p.expira)} para pagar.`}
              </span>
            </p>
          )}

          {pagado && (
            <>
              <h3>Guía</h3>
              {p.guia_numero ? (
                <p>
                  {[nombrePaqueteria(p.guia_paqueteria), p.guia_servicio].filter(Boolean).join(" · ")} · <b>{p.guia_numero}</b>
                  {p.guia_costo ? <span className="muted"> · costó {mxn(p.guia_costo)}</span> : null}
                  <br />
                  {p.guia_pdf && (
                    <a className="btn small" href={p.guia_pdf} target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", marginTop: 6 }}>
                      Descargar guía (PDF)
                    </a>
                  )}{" "}
                  {p.guia_rastreo && (
                    <a className="btn small secondary" href={p.guia_rastreo} target="_blank" rel="noopener noreferrer" style={{ display: "inline-block", marginTop: 6 }}>
                      Rastrear
                    </a>
                  )}
                </p>
              ) : p.guia_estado === "error" ? (
                <p className="error" style={{ margin: "0 0 6px" }}>
                  {p.guia_error ?? "No se pudo generar."} <span className="muted">({p.guia_intentos} intentos)</span>
                </p>
              ) : p.guia_estado === "pendiente" ? (
                <p className="muted">Se está generando. Si tarda más de 15 minutos, revisa tu saldo en Envia.</p>
              ) : (
                <p className="muted">Sin guía.</p>
              )}

              <h3>Correos</h3>
              <p className="correos">
                <Marca hecho={p.correo_cliente_at} texto="Confirmación al cliente" />
                <Marca hecho={p.correo_dueno_at} texto="Aviso de venta para ti" />
                {(p.estado === "enviado" || p.estado === "entregado") && <Marca hecho={p.correo_envio_at} texto="Guía al cliente" />}
              </p>
              {p.correo_error && <p className="muted">Último error: {p.correo_error}</p>}
            </>
          )}
        </div>
      </div>

      <div className="pedido-acciones">
        {p.estado === "pagado" && (
          <form onSubmit={marcarEnviado}>
            <input name="guia" placeholder="Número de guía" defaultValue={p.guia_numero ?? ""} aria-label="Número de guía" />
            <input name="paqueteria" placeholder="Paquetería" defaultValue={p.guia_paqueteria ?? ""} list="paqueterias-tienda" aria-label="Paquetería" />
            <input name="rastreo" placeholder="Enlace de rastreo (opcional)" defaultValue={p.guia_rastreo ?? ""} aria-label="Enlace de rastreo" />
            <datalist id="paqueterias-tienda">
              {PAQUETERIAS.map(([id, nombre]) => (
                <option key={id} value={id}>
                  {nombre}
                </option>
              ))}
            </datalist>
            <button className="btn small" type="submit" disabled={ocupado}>
              Marcar como enviado
            </button>
          </form>
        )}
        {p.estado === "pagado" && (p.guia_estado === "error" || p.guia_estado === "pendiente") && (
          <button
            className="btn small secondary"
            type="button"
            disabled={ocupado}
            onClick={() => correr("reintentar_guia", {}, "Antes de reintentar, revisa en Envia que no se haya creado ya una guía para este pedido. ¿Reintentar?")}
          >
            Reintentar guía
          </button>
        )}
        {p.estado === "enviado" && (
          <button className="btn small" type="button" disabled={ocupado} onClick={() => correr("entregado")}>
            Marcar como entregado
          </button>
        )}
        {(p.estado === "enviado" || p.estado === "entregado") && (
          <button className="btn small secondary" type="button" disabled={ocupado} onClick={() => correr("pagado", {}, "¿Regresar este pedido a por enviar?")}>
            Regresar a por enviar
          </button>
        )}
        {pagado && (
          <button className="btn small secondary" type="button" disabled={ocupado} onClick={() => correr("reenviar_correos", {}, "¿Volver a mandar el correo de confirmación al cliente y el aviso de venta?")}>
            Reenviar correos
          </button>
        )}
        {!pagado && p.estado !== "reembolsado" && (
          <button className="btn small secondary" type="button" disabled={ocupado} onClick={() => correr("verificar_pago")}>
            Revisar pago en Mercado Pago
          </button>
        )}
        {p.estado === "pendiente" && (
          <button className="btn small peligro" type="button" disabled={ocupado} onClick={() => correr("cancelar", {}, `¿Cancelar el pedido ${p.folio}? Las piezas se liberan.`)}>
            Cancelar pedido
          </button>
        )}
        {url && (
          <a className="btn small secondary" href={`${url}/pedido/${p.token}`} target="_blank" rel="noopener noreferrer">
            Ver como lo ve el cliente
          </a>
        )}
        {ocupado && <span className="muted">Un momento…</span>}
        {msg && <span className={msg.ok ? "notice ok" : "error"}>{msg.texto}</span>}
      </div>

      {p.eventos.length > 0 && (
        <details className="historial">
          <summary>Historial ({p.eventos.length})</summary>
          <ul>
            {[...p.eventos].reverse().map((e, n) => (
              <li key={n}>
                <span className="muted">{fechaHora(e.fecha)}</span> · {nombreEvento(e.tipo)}
                {detalleEvento(e) && <span className="muted"> · {detalleEvento(e)}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </details>
  );
}

function Marca({ hecho, texto }: { hecho: string | null; texto: string }) {
  return (
    <span className={hecho ? "hecho" : "falta"} title={hecho ? fechaHora(hecho) : "Pendiente"}>
      {hecho ? "✓" : "…"} {texto}
    </span>
  );
}

function detalleEvento(e: TEvento): string {
  const d = e.detalle ?? {};
  const s = (k: string) => (d[k] == null ? "" : String(d[k]));
  if (e.tipo.startsWith("pago_") && e.tipo !== "pago_error") {
    return [s("monto") && mxn(Number(s("monto"))), metodoPago(s("metodo") || null, s("tipo") || null), RECHAZOS[s("detalle")] ?? ""]
      .filter(Boolean)
      .join(" · ");
  }
  if (e.tipo === "guia") return [nombrePaqueteria(s("paqueteria")), s("numero")].filter(Boolean).join(" ");
  if (e.tipo === "alerta") return s("mensaje");
  if (e.tipo === "creado") return s("total") ? mxn(Number(s("total"))) : "";
  if (e.tipo.startsWith("erp_")) return [s("por"), s("guia")].filter(Boolean).join(" · ");
  return (s("error") || s("motivo")).slice(0, 200);
}
