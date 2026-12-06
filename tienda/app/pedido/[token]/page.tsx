import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BotonPagar, Refrescar, VaciarCarrito } from "@/components/PedidoCliente";
import { IconoCheck } from "@/components/Iconos";
import { llamar } from "@/lib/api";
import { fecha, pesos, textoDireccion, whatsappUrl } from "@/lib/formato";
import { config } from "@/lib/sitio";
import type { Pedido } from "@/lib/tipos";

export const metadata: Metadata = { title: "Tu pedido", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const RECHAZOS: Record<string, string> = {
  cc_rejected_insufficient_amount: "La tarjeta no tiene fondos suficientes.",
  cc_rejected_bad_filled_security_code: "El código de seguridad no es correcto.",
  cc_rejected_bad_filled_date: "La fecha de vencimiento no es correcta.",
  cc_rejected_bad_filled_card_number: "El número de tarjeta no es correcto.",
  cc_rejected_bad_filled_other: "Revisa los datos de la tarjeta.",
  cc_rejected_call_for_authorize: "Tu banco pide que autorices el pago: llámales y vuelve a intentarlo.",
  cc_rejected_card_disabled: "La tarjeta no está activa. Llama a tu banco o usa otra.",
  cc_rejected_duplicated_payment: "Ya hiciste un pago por este mismo monto.",
  cc_rejected_high_risk: "El pago se rechazó por seguridad. Intenta con otra tarjeta.",
  cc_rejected_max_attempts: "Llegaste al límite de intentos. Usa otra tarjeta.",
  cc_rejected_blacklist: "No pudimos procesar el pago con esa tarjeta.",
};

const METODOS: Record<string, string> = {
  account_money: "saldo de Mercado Pago",
  visa: "Visa",
  master: "Mastercard",
  amex: "American Express",
  debvisa: "Visa débito",
  debmaster: "Mastercard débito",
  mercadopagocard: "tarjeta Mercado Pago",
  apple_pay: "Apple Pay",
};

const PASOS: { id: Pedido["estado"][]; texto: string }[] = [
  { id: ["pendiente", "pagado", "enviado", "entregado"], texto: "Pedido" },
  { id: ["pagado", "enviado", "entregado"], texto: "Pagado" },
  { id: ["enviado", "entregado"], texto: "Enviado" },
  { id: ["entregado"], texto: "Entregado" },
];

export default async function PaginaPedido({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ pago?: string }>;
}) {
  const [{ token }, { pago }] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) notFound();
  const [p, cfg] = await Promise.all([llamar<Pedido | null>("pedido", { token, verificar: true }).catch(() => undefined), config()]);

  if (p === undefined)
    return (
      <div className="contenedor pagina" style={{ maxWidth: 720 }}>
        <h1>Tu pedido</h1>
        <div className="aviso alerta">No pudimos cargar tu pedido en este momento. Recarga la página en unos segundos.</div>
        <Refrescar cada={8000} veces={3} />
      </div>
    );
  if (!p) notFound();

  const pagado = ["pagado", "enviado", "entregado"].includes(p.estado);
  const pendiente = p.estado === "pendiente";
  const expirado = pendiente && new Date(p.expira).getTime() < Date.now();
  const enRevision = pendiente && (p.mp_estado === "in_process" || p.mp_estado === "pending" || p.mp_estado === "authorized");
  const rechazado = pendiente && p.mp_estado === "rejected";
  const esperando = pendiente && !rechazado && !expirado && (pago === "ok" || enRevision);
  const recien = p.pagado_at && Date.now() - new Date(p.pagado_at).getTime() < 3 * 3600_000;
  const wa = whatsappUrl(cfg.negocio?.whatsapp, `Hola, tengo una pregunta sobre mi pedido ${p.folio}`);
  const metodo = p.mp_metodo ? METODOS[p.mp_metodo] ?? p.mp_metodo : null;

  return (
    <div className="contenedor pagina" style={{ maxWidth: 980 }}>
      {pagado && recien && <VaciarCarrito piezas={p.items.map((i) => ({ item_id: i.item_id, vid: i.variation_id }))} />}
      {esperando && <Refrescar />}

      <p className="rotulo">Pedido {p.folio}</p>
      <h1>{pagado ? "¡Gracias por tu compra!" : p.estado === "cancelado" ? "Pedido cancelado" : p.estado === "reembolsado" ? "Pedido reembolsado" : "Tu pedido"}</h1>
      <p className="suave">Hecho el {fecha(p.fecha, true)}</p>

      {p.estado !== "cancelado" && p.estado !== "reembolsado" && (
        <div className="pasos" aria-label="Estado del pedido">
          {PASOS.map((s, i) => {
            const hecho = s.id.includes(p.estado);
            return (
              <div key={s.texto} className={`paso${hecho ? " hecho" : ""}`}>
                <div className="punto">{hecho ? <IconoCheck width={16} height={16} /> : i + 1}</div>
                {s.texto}
              </div>
            );
          })}
        </div>
      )}

      <div style={{ margin: "18px 0 22px", display: "grid", gap: 12 }}>
        {pagado && (
          <div className="aviso ok">
            <p>
              Tu pago quedó confirmado{metodo ? ` (${metodo}${p.mp_cuotas && p.mp_cuotas > 1 ? `, ${p.mp_cuotas} meses` : ""})` : ""}. Te mandamos
              la confirmación a <strong>{p.email}</strong>{p.estado === "pagado" ? " y te avisaremos por correo cuando salga tu paquete." : "."}
            </p>
          </div>
        )}
        {esperando && (
          <div className="aviso alerta">
            <p>
              {enRevision
                ? "Mercado Pago está revisando tu pago. En cuanto lo apruebe te avisamos por correo; no tienes que hacer nada más."
                : "Estamos confirmando tu pago con Mercado Pago. Esto tarda unos segundos…"}
            </p>
          </div>
        )}
        {rechazado && !expirado && (
          <div className="aviso error">
            <p>
              Tu pago no se completó. {(p.mp_detalle && RECHAZOS[p.mp_detalle]) || "El banco rechazó el pago."} Puedes intentarlo de nuevo con otra
              tarjeta.
            </p>
          </div>
        )}
        {pago === "error" && pendiente && !rechazado && !expirado && (
          <div className="aviso error">
            <p>El pago no se completó. Puedes intentarlo de nuevo.</p>
          </div>
        )}
        {pendiente && !expirado && !esperando && (
          <div className="aviso info">
            <p>
              Apartamos tus piezas hasta el {fecha(p.expira, true)}. Paga antes para confirmar tu pedido.
            </p>
          </div>
        )}
        {pendiente && !expirado && !enRevision && <BotonPagar token={p.token} url={p.pagar_url} texto={`Pagar ${pesos(p.total)}`} />}
        {(expirado || p.estado === "cancelado") && (
          <div className="aviso error">
            <p>
              Este pedido se canceló porque no se pagó a tiempo. Si todavía quieres tus piezas,{" "}
              <Link href="/carrito" className="enlace">
                vuelve a tu carrito
              </Link>{" "}
              o escríbenos.
            </p>
          </div>
        )}
        {p.estado === "reembolsado" && (
          <div className="aviso info">
            <p>Te devolvimos el pago de este pedido. El reembolso puede tardar unos días en verse en tu estado de cuenta.</p>
          </div>
        )}
      </div>

      <div className="dos-columnas">
        <div>
          {p.guia && (
            <section className="caja">
              <h3>Envío</h3>
              <p className="chico">
                Tu paquete va por <strong>{p.paqueteria ? p.paqueteria.toUpperCase() : "paquetería"}</strong> con la guía <strong>{p.guia}</strong>.
              </p>
              {p.rastreo && /^https:\/\//.test(p.rastreo) && (
                <a href={p.rastreo} target="_blank" rel="noopener noreferrer" className="boton claro chico">
                  Rastrear mi paquete
                </a>
              )}
            </section>
          )}
          <section className="caja">
            <h3>Piezas</h3>
            <div className="lineas">
              {p.items.map((i, n) => (
                <div className="linea mini" key={`${i.item_id}-${i.variation_id}-${n}`}>
                  <div className="img">
                    {i.imagen && <img src={i.imagen} alt="" width={56} height={56} loading="lazy" referrerPolicy="no-referrer" />}
                    {i.cantidad > 1 && <span className="num">{i.cantidad}</span>}
                  </div>
                  <div>
                    <div className="nombre" style={{ fontSize: 14 }}>
                      {i.titulo}
                    </div>
                    <div className="detalle">{[i.color, i.talla && `Talla ${i.talla}`].filter(Boolean).join(" · ")}</div>
                  </div>
                  <div className="chico">{pesos(i.precio * i.cantidad)}</div>
                </div>
              ))}
            </div>
            <div className="totales">
              <div className="fila">
                <span>Subtotal</span>
                <span>{pesos(p.subtotal)}</span>
              </div>
              <div className="fila">
                <span>Envío</span>
                <span>{p.envio ? pesos(p.envio) : "Gratis"}</span>
              </div>
              <div className="fila total">
                <span>Total</span>
                <span>{pesos(p.total)}</span>
              </div>
              {p.ahorro > 0 && (
                <div className="fila ahorro">
                  <span>Te ahorraste contra Mercado Libre</span>
                  <span>{pesos(p.ahorro)}</span>
                </div>
              )}
            </div>
          </section>
        </div>
        <aside className="caja">
          <h3>Se envía a</h3>
          <p className="chico">
            <strong>{p.direccion?.nombre}</strong>
            <br />
            {p.direccion ? textoDireccion(p.direccion) : ""}
            {p.direccion?.referencias && (
              <>
                <br />
                <span className="suave">{p.direccion.referencias}</span>
              </>
            )}
            <br />
            Tel. {p.direccion?.telefono}
          </p>
          <h3 style={{ marginTop: 18 }}>Contacto</h3>
          <p className="chico">
            {p.nombre}
            <br />
            {p.email}
          </p>
          {p.notas && (
            <>
              <h3 style={{ marginTop: 18 }}>Notas</h3>
              <p className="chico">{p.notas}</p>
            </>
          )}
          {wa && (
            <p className="chico" style={{ marginTop: 18 }}>
              ¿Dudas con tu pedido?{" "}
              <a href={wa} className="enlace" target="_blank" rel="noopener noreferrer">
                Escríbenos por WhatsApp
              </a>
            </p>
          )}
          <p className="mini suave">Guarda esta página: con ella puedes ver tu pedido cuando quieras.</p>
        </aside>
      </div>
    </div>
  );
}
