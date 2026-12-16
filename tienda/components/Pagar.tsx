"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { crearPedido, revisarCarrito } from "@/app/acciones";
import { carrito, leerCarrito, subtotal, useCarrito, useMontado, vendibles } from "@/lib/carrito";
import { pesos, textoDireccion, whatsappUrl } from "@/lib/formato";
import type { Direccion } from "@/lib/tipos";
import CamposDireccion, { DIR_VACIA, type Dir, faltaEnDireccion } from "./CamposDireccion";
import { ahorroDe, envioDe, textoEntrega, useRevision } from "./Carrito";
import { IconoCandado, IconoWhatsApp } from "./Iconos";

type Props = {
  cfg: { envio_gratis_desde: number; envio_costo: number; cuotas_max: number; pagos: boolean; cuentas: boolean; whatsapp: string | null };
  cuenta: { email: string; nombre: string | null; telefono: string | null; direcciones: (Direccion & { id: string })[] } | null;
};

const NUEVA = "nueva";
const correoOk = (s: string) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(s.trim()) && s.trim().length <= 200;
const digitos = (s: string) => s.replace(/\D/g, "");

export default function Pagar({ cfg, cuenta }: Props) {
  const router = useRouter();
  const lineas = useCarrito();
  const montado = useMontado();
  const { revisando, cambios } = useRevision();
  const guardadas = cuenta?.direcciones ?? [];

  const [dirId, setDirId] = useState<string>(guardadas[0]?.id ?? NUEVA);
  const [email, setEmail] = useState("");
  const [nombre, setNombre] = useState(cuenta?.nombre ?? guardadas[0]?.nombre ?? "");
  const [telefono, setTelefono] = useState(cuenta?.telefono ?? guardadas[0]?.telefono ?? "");
  const [otraPersona, setOtraPersona] = useState(false);
  const [recibe, setRecibe] = useState({ nombre: "", telefono: "" });
  const [dir, setDir] = useState<Dir>(DIR_VACIA);
  const [guardar, setGuardar] = useState(true);
  const [notas, setNotas] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  if (!montado) return <p className="suave">Cargando…</p>;

  const items = vendibles(lineas);
  if (!items.length)
    return (
      <div className="vacio">
        <p>{lineas.length ? "Las piezas de tu carrito ya no están disponibles." : "Tu carrito está vacío."}</p>
        <Link href={lineas.length ? "/carrito" : "/joyas"} className="boton">
          {lineas.length ? "Ver mi carrito" : "Ver joyas"}
        </Link>
      </div>
    );

  const sub = subtotal(lineas);
  const envio = envioDe(sub, cfg);
  const total = sub + envio;
  const ahorro = ahorroDe(lineas);
  const nueva = dirId === NUEVA;

  function validar(): string | null {
    if (!cuenta && !correoOk(email)) return "Revisa tu correo electrónico.";
    if (nombre.trim().length < 3) return "Escribe tu nombre completo.";
    if (digitos(telefono).length < 10) return "Escribe un teléfono de 10 dígitos.";
    if (nueva) {
      if (otraPersona && recibe.nombre.trim().length < 3) return "Escribe el nombre de quien recibe.";
      if (otraPersona && digitos(recibe.telefono).length < 10) return "Escribe el teléfono de quien recibe (10 dígitos).";
      return faltaEnDireccion(dir);
    }
    return null;
  }

  async function pagar(e: FormEvent) {
    e.preventDefault();
    if (enviando || revisando) return;
    const falta = validar();
    if (falta) {
      setError(falta);
      return;
    }
    setError(null);
    setEnviando(true);
    const quien = otraPersona ? recibe : { nombre, telefono };
    const r = await crearPedido({
      email: cuenta ? undefined : email.trim(),
      nombre: nombre.trim(),
      telefono: digitos(telefono),
      ...(nueva
        ? {
            direccion: {
              nombre: quien.nombre.trim(),
              telefono: digitos(quien.telefono),
              calle: dir.calle,
              numero_ext: dir.numero_ext,
              numero_int: dir.numero_int || null,
              colonia: dir.colonia,
              municipio: dir.municipio,
              estado: dir.estado,
              cp: dir.cp,
              referencias: dir.referencias || null,
            },
          }
        : { direccion_id: dirId }),
      guardar_direccion: guardar,
      notas: notas.trim() || undefined,
      items: items.map((x) => ({ item_id: x.item_id, vid: x.vid, cantidad: x.cantidad, talla: x.talla })),
    }).catch(() => ({ ok: false as const, error: "No pudimos conectar con la tienda. Intenta de nuevo." }));

    if (!r.ok || !("token" in r) || !r.token) {
      setEnviando(false);
      setError(r.error || "No pudimos crear tu pedido. Intenta de nuevo.");
      if ("items" in r && r.items) {
        // Algo cambió (precio, existencias o talla): se vuelve a revisar el carrito.
        const l = leerCarrito();
        revisarCarrito(l.map((x) => ({ key: x.key, item_id: x.item_id, vid: x.vid })))
          .then((rev) => carrito.actualizar(rev))
          .catch(() => {});
      }
      return;
    }
    // El carrito se vacía cuando el pago queda confirmado (en la página del pedido).
    if (r.pagar_url && Math.abs(Number(r.total) - total) < 0.01) {
      window.location.assign(r.pagar_url);
      return;
    }
    router.push(`/pedido/${r.token}`);
  }

  const waTexto = `Hola, quiero comprar en la tienda en línea:\n${items
    .map((x) => `• ${x.nombre}${x.etiqueta ? ` (${x.etiqueta})` : ""} x${x.cantidad}: ${pesos(x.precio * x.cantidad)}`)
    .join("\n")}\nTotal con envío: ${pesos(total)}`;
  const wa = whatsappUrl(cfg.whatsapp, waTexto);

  const resumen = (
    <aside className="caja resumen">
      <h2>Tu pedido</h2>
      <div className="lineas">
        {items.map((x) => (
          <div className="linea mini" key={x.key}>
            <div className="img">
              {x.foto && <img src={x.foto} alt="" width={56} height={56} loading="lazy" referrerPolicy="no-referrer" />}
              {x.cantidad > 1 && <span className="num">{x.cantidad}</span>}
            </div>
            <div>
              <div className="nombre" style={{ fontSize: 14 }}>
                {x.nombre}
              </div>
              <div className="detalle">{[x.etiqueta, textoEntrega(x)].filter(Boolean).join(" · ")}</div>
            </div>
            <div className="chico">{pesos(x.precio * x.cantidad)}</div>
          </div>
        ))}
      </div>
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
          <span>{pesos(total)}</span>
        </div>
        {ahorro > 0 && (
          <div className="fila ahorro">
            <span>Te ahorras contra Mercado Libre</span>
            <span>{pesos(ahorro)}</span>
          </div>
        )}
      </div>
      {error && (
        <div className="aviso error aparece" role="alert" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}
      {cfg.pagos ? (
        <>
          <button type="submit" className={`boton ancho${enviando ? " cargando" : ""}`} disabled={enviando || revisando}>
            <IconoCandado width={18} height={18} />
            {enviando ? "Abriendo Mercado Pago…" : revisando ? "Revisando precios…" : `Pagar ${pesos(total)}`}
          </button>
          <p className="mini suave centro" style={{ marginTop: 12 }}>
            Te llevamos a Mercado Pago para pagar con tarjeta de crédito o débito, o con tu saldo
            {cfg.cuotas_max > 1 ? `, hasta en ${cfg.cuotas_max} meses` : ""}. Nosotros nunca vemos los datos de tu tarjeta.
          </p>
        </>
      ) : (
        <>
          <div className="aviso info" style={{ marginBottom: 12 }}>
            Por el momento no podemos recibir pagos en línea. Escríbenos por WhatsApp y apartamos tu pieza con el mismo precio.
          </div>
          {wa && (
            <a className="boton verde ancho" href={wa} target="_blank" rel="noopener noreferrer">
              <IconoWhatsApp width={20} height={20} /> Comprar por WhatsApp
            </a>
          )}
        </>
      )}
    </aside>
  );

  if (!cfg.pagos)
    return (
      <div className="dos-columnas">
        <div className="caja">
          <h2>Casi listo</h2>
          <p>
            Ya tienes tus piezas en el carrito. Mientras activamos el pago en línea, mándanos tu pedido por WhatsApp y te ayudamos a terminar tu
            compra con el mismo precio.
          </p>
          <Link href="/carrito" className="enlace">
            Volver al carrito
          </Link>
        </div>
        {resumen}
      </div>
    );

  return (
    <form className="dos-columnas formulario-pago" onSubmit={pagar} onChange={() => error && setError(null)} noValidate>
      <div>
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

        <section className="caja">
          <h3>Tus datos</h3>
          {cuenta ? (
            <p className="chico suave">
              Compras con tu cuenta <strong>{cuenta.email}</strong>.
            </p>
          ) : (
            cfg.cuentas && (
              <p className="chico suave">
                ¿Ya compraste antes?{" "}
                <Link href="/entrar?volver=/pagar" className="enlace">
                  Entra con tu correo
                </Link>{" "}
                para usar tus direcciones guardadas.
              </p>
            )
          )}
          <div className="campos">
            {!cuenta && (
              <div className="campo">
                <label htmlFor="email">Correo electrónico</label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  inputMode="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                <span className="ayuda">Aquí te mandamos la confirmación y la guía de envío.</span>
              </div>
            )}
            <div className="campo m3">
              <label htmlFor="nombre">Nombre completo</label>
              <input id="nombre" autoComplete="name" value={nombre} onChange={(e) => setNombre(e.target.value)} required />
            </div>
            <div className="campo m3">
              <label htmlFor="telefono">Teléfono (10 dígitos)</label>
              <input id="telefono" type="tel" autoComplete="tel-national" inputMode="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} required />
            </div>
          </div>
        </section>

        <section className="caja">
          <h3>¿A dónde lo enviamos?</h3>
          {guardadas.length > 0 && (
            <div style={{ marginBottom: nueva ? 16 : 0 }}>
              {guardadas.map((d) => (
                <label className="radio-caja" key={d.id}>
                  <input type="radio" name="dir" value={d.id} checked={dirId === d.id} onChange={() => setDirId(d.id)} />
                  <span className="txt">
                    <strong>{d.nombre}</strong>
                    <br />
                    {textoDireccion(d)}
                    <br />
                    Tel. {d.telefono}
                  </span>
                </label>
              ))}
              <label className="radio-caja">
                <input type="radio" name="dir" value={NUEVA} checked={nueva} onChange={() => setDirId(NUEVA)} />
                <span className="txt">
                  <strong>Enviar a otra dirección</strong>
                </span>
              </label>
            </div>
          )}
          {nueva && (
            <>
              <CamposDireccion dir={dir} cambiar={(d) => setDir((x) => ({ ...x, ...d }))} />
              <label className="casilla" style={{ marginTop: 14 }}>
                <input type="checkbox" checked={otraPersona} onChange={(e) => setOtraPersona(e.target.checked)} />
                <span>Otra persona recibe el paquete</span>
              </label>
              {otraPersona && (
                <div className="campos" style={{ marginTop: 12 }}>
                  <div className="campo m3">
                    <label htmlFor="recibe-nombre">Nombre de quien recibe</label>
                    <input id="recibe-nombre" value={recibe.nombre} onChange={(e) => setRecibe({ ...recibe, nombre: e.target.value })} />
                  </div>
                  <div className="campo m3">
                    <label htmlFor="recibe-tel">Su teléfono</label>
                    <input
                      id="recibe-tel"
                      type="tel"
                      inputMode="tel"
                      value={recibe.telefono}
                      onChange={(e) => setRecibe({ ...recibe, telefono: e.target.value })}
                    />
                  </div>
                </div>
              )}
              <label className="casilla" style={{ marginTop: 12 }}>
                <input type="checkbox" checked={guardar} onChange={(e) => setGuardar(e.target.checked)} />
                <span>
                  {cuenta
                    ? "Guardar esta dirección en mi cuenta"
                    : "Guardar mis datos para mi próxima compra (entras solo con tu correo, sin contraseña)"}
                </span>
              </label>
            </>
          )}
        </section>

        <section className="caja">
          <div className="campo">
            <label htmlFor="notas">Notas para tu pedido (opcional)</label>
            <textarea id="notas" maxLength={500} value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="¿Es un regalo? ¿Algo que debamos saber?" />
          </div>
        </section>
      </div>
      {resumen}
    </form>
  );
}
