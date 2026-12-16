"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { PAQUETERIAS, type TConfig } from "@/lib/tienda";
import { guardarConfig, origenML } from "./actions";

type Msg = { ok: boolean; texto: string } | null;

export default function Ajustes({ cfg }: { cfg: TConfig }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [guardando, startGuardar] = useTransition();
  const [buscando, startBuscar] = useTransition();
  const [msg, setMsg] = useState<Msg>(null);
  const [msgOrigen, setMsgOrigen] = useState<Msg>(null);
  const o = cfg.origen ?? {};
  const pq = cfg.paquete ?? { largo: 15, ancho: 12, alto: 8, peso: 0.5 };

  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setMsg(null);
    startGuardar(async () => {
      const r = await guardarConfig(fd);
      setMsg(r?.ok ? { ok: true, texto: r.mensaje ?? "Guardado." } : { ok: false, texto: r?.error ?? "No se pudo guardar." });
      if (r?.ok) router.refresh();
    });
  }

  function usarML() {
    setMsgOrigen(null);
    startBuscar(async () => {
      const r = await origenML();
      const f = form.current;
      if (!r.ok || !r.origen || !f) {
        setMsgOrigen({ ok: false, texto: r.error ?? "No encontré la dirección." });
        return;
      }
      for (const [k, v] of Object.entries(r.origen)) {
        const el = f.elements.namedItem(`o_${k}`);
        if (v && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) el.value = v;
      }
      setMsgOrigen({ ok: true, texto: "Copié la dirección de tus envíos de Mercado Libre. Revísala, completa nombre y teléfono, y guarda." });
    });
  }

  return (
    <form ref={form} onSubmit={guardar} onChange={() => msg && !msg.ok && setMsg(null)}>
      <div className="grid grid-2">
        <div className="card">
          <h2>Precios y pagos</h2>
          <label className="check">
            <input type="checkbox" name="activa" defaultChecked={cfg.activa} />
            <span>
              Recibir pedidos en la tienda
              <span className="muted"> · si lo apagas, el catálogo sigue visible pero nadie puede pagar.</span>
            </span>
          </label>
          <div className="form-grid dos">
            <label>
              Descuento contra Mercado Libre (%)
              <input name="descuento_pct" type="number" step="0.5" min="0" max="50" defaultValue={cfg.descuento_pct} required />
            </label>
            <label>
              Meses máximos con tarjeta de crédito
              <input name="cuotas_max" type="number" step="1" min="1" max="24" defaultValue={cfg.cuotas_max} required />
            </label>
            <label>
              Envío gratis desde ($)
              <input name="envio_gratis_desde" type="number" step="1" min="0" defaultValue={cfg.envio_gratis_desde} required />
            </label>
            <label>
              Costo del envío si no llega ($)
              <input name="envio_costo" type="number" step="1" min="0" defaultValue={cfg.envio_costo} required />
            </label>
            <label>
              Horas para pagar antes de liberar las piezas
              <input name="pago_horas" type="number" step="1" min="1" max="48" defaultValue={cfg.pago_horas} required />
            </label>
          </div>
          <p className="muted">
            Precio en la tienda = el precio que hoy tiene la publicación en Mercado Libre (con promoción, si hay) menos este descuento,
            redondeado hacia abajo. Los precios se actualizan solos cada 30 minutos. Los meses sin intereses dependen de lo que tengas
            activado en Mercado Pago.
          </p>
        </div>

        <div className="card">
          <h2>Disponibilidad y entrega</h2>
          <label className="check">
            <input type="checkbox" name="sobre_pedido" defaultChecked={cfg.sobre_pedido} />
            <span>
              Vender sobre pedido lo que solo hay en Full
              <span className="muted"> · si la pieza no está en casa pero sí en Full, se ofrece con el tiempo de entrega sobre pedido.</span>
            </span>
          </label>
          <div className="form-grid dos">
            <label>
              Entrega de lo que hay en casa
              <input name="inmediata_dias" defaultValue={cfg.inmediata_dias} placeholder="1 a 2 días hábiles" />
            </label>
            <label>
              Entrega sobre pedido
              <input name="sobre_pedido_dias" defaultValue={cfg.sobre_pedido_dias} placeholder="5 a 8 días hábiles" />
            </label>
            <label className="wide">
              Publicaciones que no quieres en la tienda (clave MLM…, una por línea)
              <textarea name="excluir_items" rows={3} defaultValue={(cfg.excluir_items ?? []).join("\n")} placeholder="MLM1234567890" />
            </label>
          </div>
        </div>

        <div className="card">
          <h2>Guías de envío (Envia)</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Cuando entra un pago cotizamos con estas paqueterías y compramos la guía más barata con el saldo de tu cuenta de Envia. La guía en
            PDF te llega por correo y aparece en el pedido.
          </p>
          <div className="chips" role="group" aria-label="Paqueterías" style={{ marginBottom: 12 }}>
            {PAQUETERIAS.map(([id, nombre]) => (
              <label key={id} className="chip chip-check">
                <input type="checkbox" name="paqueterias" value={id} defaultChecked={(cfg.paqueterias ?? []).includes(id)} /> {nombre}
              </label>
            ))}
          </div>
          <div className="form-grid">
            <label>
              Largo (cm)
              <input name="largo" type="number" step="0.5" min="1" max="200" defaultValue={pq.largo} required />
            </label>
            <label>
              Ancho (cm)
              <input name="ancho" type="number" step="0.5" min="1" max="200" defaultValue={pq.ancho} required />
            </label>
            <label>
              Alto (cm)
              <input name="alto" type="number" step="0.5" min="1" max="200" defaultValue={pq.alto} required />
            </label>
            <label>
              Peso (kg)
              <input name="peso" type="number" step="0.1" min="0.1" max="70" defaultValue={pq.peso} required />
            </label>
            <label className="wide">
              Contenido que se declara
              <input name="contenido" defaultValue={cfg.contenido} placeholder="Joyería" />
            </label>
          </div>
          <label className="check" style={{ marginTop: 10 }}>
            <input type="checkbox" name="asegurar" defaultChecked={cfg.asegurar} />
            <span>
              Asegurar cada envío por el valor de la compra
              <span className="muted"> · Envia cobra un extra por el seguro; conviene en piezas caras.</span>
            </span>
          </label>
        </div>

        <div className="card">
          <div className="cabeza-card">
            <h2>Dirección de donde salen los paquetes</h2>
            <button type="button" className="btn small secondary" onClick={usarML} disabled={buscando}>
              {buscando ? "Buscando…" : "Usar la de mis envíos de Mercado Libre"}
            </button>
          </div>
          {msgOrigen && <p className={msgOrigen.ok ? "notice ok" : "error"}>{msgOrigen.texto}</p>}
          <div className="form-grid dos">
            <label>
              Nombre de quien envía
              <input name="o_nombre" defaultValue={o.nombre ?? ""} autoComplete="name" />
            </label>
            <label>
              Empresa
              <input name="o_empresa" defaultValue={o.empresa ?? "ZAHAV Joyas"} />
            </label>
            <label>
              Teléfono (10 dígitos)
              <input name="o_telefono" defaultValue={o.telefono ?? ""} inputMode="tel" autoComplete="tel" />
            </label>
            <label>
              Correo
              <input name="o_email" type="email" defaultValue={o.email ?? ""} autoComplete="email" />
            </label>
            <label className="wide">
              Calle
              <input name="o_calle" defaultValue={o.calle ?? ""} />
            </label>
            <label>
              Número (exterior e interior)
              <input name="o_numero" defaultValue={o.numero ?? ""} />
            </label>
            <label>
              Colonia
              <input name="o_colonia" defaultValue={o.colonia ?? ""} />
            </label>
            <label>
              Alcaldía o municipio
              <input name="o_ciudad" defaultValue={o.ciudad ?? ""} />
            </label>
            <label>
              Estado
              <input name="o_estado" defaultValue={o.estado ?? ""} />
            </label>
            <label>
              Código postal
              <input name="o_cp" defaultValue={o.cp ?? ""} inputMode="numeric" maxLength={5} />
            </label>
            <label className="wide">
              Referencias para la paquetería
              <input name="o_referencias" defaultValue={o.referencias ?? ""} placeholder="Entre calles, color de fachada…" />
            </label>
          </div>
        </div>

        <div className="card">
          <h2>Correos y dirección de la tienda</h2>
          <div className="form-grid dos">
            <label className="wide">
              Correo(s) donde te avisamos de cada venta
              <input name="correo_avisos" defaultValue={cfg.correo_avisos} placeholder="tucorreo@gmail.com, otro@gmail.com" />
            </label>
            <label className="wide">
              Remitente de los correos a clientes
              <input name="remitente" defaultValue={cfg.remitente} placeholder="ZAHAV Joyas <pedidos@zahavjoyas.com>" required />
            </label>
            <label className="wide">
              Dirección de la tienda
              <input name="url" type="url" defaultValue={cfg.url} placeholder="https://zahavjoyas.com" required />
            </label>
          </div>
          <p className="muted">
            El dominio del remitente tiene que estar verificado en Resend (en Llaves y conexiones). Si dejas vacío el correo de avisos, se usa el
            correo de la dirección de origen.
          </p>
        </div>
      </div>

      <div className="barra-guardar">
        <button className="btn" type="submit" disabled={guardando}>
          {guardando ? "Guardando…" : "Guardar configuración"}
        </button>
        {msg && <span className={msg.ok ? "notice ok" : "error"}>{msg.texto}</span>}
      </div>
    </form>
  );
}
