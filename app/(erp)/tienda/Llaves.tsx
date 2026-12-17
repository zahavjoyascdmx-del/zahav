"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { CopyLink } from "@/components/CopyLink";
import { fechaHora } from "@/lib/format";
import { estadoDominio, type LlaveId, type TEstado, type TPrueba, type TResumen } from "@/lib/tienda";
import { correrTienda, guardarLlave } from "./actions";

type Msg = { ok: boolean; texto: string } | null;

const LLAVES: { id: LlaveId; titulo: string; que: string; pasos: ReactNode }[] = [
  {
    id: "mp_access_token",
    titulo: "Mercado Pago",
    que: "Access Token de producción",
    pasos: (
      <>
        Entra a <b>mercadopago.com.mx/developers</b> con tu cuenta de Mercado Pago → <b>Tus integraciones</b> → <b>Crear aplicación</b> (pagos
        en línea con Checkout Pro). Dentro de la aplicación abre <b>Credenciales de producción</b>, actívalas y copia el <b>Access Token</b>{" "}
        (empieza con APP_USR-). El dinero de cada venta llega a esa cuenta de Mercado Pago.
      </>
    ),
  },
  {
    id: "envia_token",
    titulo: "Envia",
    que: "Token de API",
    pasos: (
      <>
        Crea tu cuenta en <b>envia.com</b> y recarga saldo (de ahí se pagan las guías). En el panel ve a <b>Desarrolladores → Acceso de API</b>{" "}
        y presiona <b>Agregar</b> para crear el token. Usa el de producción, no el de pruebas.
      </>
    ),
  },
  {
    id: "resend_key",
    titulo: "Resend (correos)",
    que: "API key",
    pasos: (
      <>
        Crea tu cuenta en <b>resend.com</b> → <b>API Keys</b> → <b>Create API Key</b> con permiso <b>Full access</b> (así se puede dar de alta
        tu dominio desde aquí). Empieza con re_. Se usa para los correos de confirmación, guía y códigos para entrar.
      </>
    ),
  },
];

/** Recarga la página hasta que cambie la marca (fecha del último resultado) o pasen ~30 segundos. */
function useEsperar(marca: string | undefined) {
  const router = useRouter();
  const actual = useRef(marca);
  const [esperando, setEsperando] = useState(false);
  useEffect(() => {
    actual.current = marca;
  }, [marca]);
  const esperar = useCallback(async () => {
    const antes = actual.current;
    setEsperando(true);
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      router.refresh();
      if (actual.current !== antes) break;
    }
    setEsperando(false);
  }, [router]);
  return { esperando, esperar };
}

export default function Llaves({ secretos, estado, remitente }: { secretos: TResumen["secretos"]; estado: TEstado; remitente: string }) {
  const prueba = useEsperar(estado.probado_at);
  const dominio = useEsperar(estado.correo_dominio?.revisado_at);
  const precios = useEsperar(estado.precios?.at);
  const [ocupado, start] = useTransition();
  const [msg, setMsg] = useState<Msg>(null);

  function correr(accion: string, despues?: () => Promise<void>, texto?: string) {
    setMsg(null);
    start(async () => {
      const r = await correrTienda(accion);
      if (!r?.ok) {
        setMsg({ ok: false, texto: r?.error ?? "No se pudo." });
        return;
      }
      if (texto) setMsg({ ok: true, texto });
      await despues?.();
    });
  }

  const pruebas: Record<LlaveId, TPrueba | undefined> = { mp_access_token: estado.mp, envia_token: estado.envia, resend_key: estado.correo };
  const dom = estado.correo_dominio;
  const dominioRemitente = (remitente.match(/@([^>\s]+)/)?.[1] ?? "").toLowerCase();

  return (
    <div className="grid grid-2" style={{ alignItems: "start" }}>
      <div className="card">
        <div className="cabeza-card">
          <h2>Llaves</h2>
          <button type="button" className="btn small secondary" disabled={ocupado || prueba.esperando} onClick={() => correr("probar", prueba.esperar)}>
            {prueba.esperando ? "Probando…" : "Probar conexiones"}
          </button>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Las llaves se guardan en una parte privada de tu base de datos que no se puede consultar desde internet, y nunca se muestran
          completas: aquí solo ves sus últimos 4 caracteres. La tienda pública no tiene acceso a ellas.
          {estado.probado_at ? ` Última prueba: ${fechaHora(estado.probado_at)}` : ""}
        </p>
        {LLAVES.map((l) => (
          <Llave key={l.id} info={l} guardada={secretos[l.id]} prueba={pruebas[l.id]} detalle={detallePrueba(l.id, estado)} alGuardar={prueba.esperar} />
        ))}
        {msg && <p className={msg.ok ? "notice ok" : "error"}>{msg.texto}</p>}
        <div className="nota-apple">
          <b>Apple Pay:</b> Mercado Pago lo ofrece como una integración aparte; no viene en este pago. Para tenerlo hay que pedirlo al equipo
          comercial de Mercado Pago y tener una cuenta de Apple Developer. Mientras tanto, en iPhone se paga con tarjeta o saldo de Mercado Pago.
        </div>
      </div>

      <div className="grid" style={{ gap: 14 }}>
        <div className="card">
          <div className="cabeza-card">
            <h2>Dominio de los correos</h2>
            <button
              type="button"
              className="btn small secondary"
              disabled={ocupado || dominio.esperando || !secretos.resend_key}
              onClick={() => correr("dominio_correo", dominio.esperar)}
              title={secretos.resend_key ? "" : "Primero guarda la API key de Resend"}
            >
              {dominio.esperando ? "Revisando…" : dom ? "Volver a revisar" : "Dar de alta en Resend"}
            </button>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            Los correos salen de <b>{remitente}</b>. Para que lleguen a la bandeja de entrada y no a spam, el dominio{" "}
            <b>{dominioRemitente || "del remitente"}</b> tiene que estar verificado en Resend: al darlo de alta aparecen aquí los registros DNS
            que hay que agregar en el administrador del dominio.
          </p>
          {dom && (
            <>
              <p>
                Estado de <b>{dom.dominio}</b>:{" "}
                <span className={`tag ${dom.estado === "verified" ? "ok" : "warn"}`}>{estadoDominio(dom.estado)}</span>
                <span className="muted"> · revisado {fechaHora(dom.revisado_at)}</span>
              </p>
              {dom.registros.length > 0 && (
                <div className="tbl-wrap">
                  <table className="compact dns">
                    <thead>
                      <tr>
                        <th>Tipo</th>
                        <th>Nombre</th>
                        <th>Valor</th>
                        <th>Estado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dom.registros.map((x, n) => (
                        <tr key={n}>
                          <td>
                            {x.tipo}
                            {x.prioridad != null ? ` · prioridad ${x.prioridad}` : ""}
                          </td>
                          <td>
                            <code>{x.nombre}</code>
                          </td>
                          <td>
                            <code>{x.valor.length > 70 ? `${x.valor.slice(0, 70)}…` : x.valor}</code> <CopyLink url={x.valor} label="Copiar" small />
                          </td>
                          <td>
                            <span className={`tag ${x.estado === "verified" ? "ok" : "neutral"}`}>{x.estado === "verified" ? "listo" : estadoDominio(x.estado)}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>

        <div className="card">
          <h2>Catálogo y tareas</h2>
          <p>
            {estado.precios ? (
              <>
                Precios de Mercado Libre revisados {fechaHora(estado.precios.at)}: {estado.precios.publicaciones} publicaciones,{" "}
                {estado.precios.promociones} con promoción
                {estado.precios.actualizadas != null ? `, ${estado.precios.actualizadas} con cambio de precio` : ""}.
                {estado.precios.errores?.length ? <span className="muted"> Errores: {estado.precios.errores.join(" · ")}</span> : null}
              </>
            ) : (
              "Los precios de Mercado Libre aún no se han revisado."
            )}
          </p>
          <div className="chips">
            <button type="button" className="btn small secondary" disabled={ocupado || precios.esperando} onClick={() => correr("precios", precios.esperar)}>
              {precios.esperando ? "Actualizando…" : "Actualizar precios ahora"}
            </button>
            <button
              type="button"
              className="btn small secondary"
              disabled={ocupado}
              onClick={() => correr("descripciones", undefined, "Actualizando descripciones; tarda un par de minutos.")}
            >
              Actualizar descripciones
            </button>
            <button
              type="button"
              className="btn small secondary"
              disabled={ocupado}
              onClick={() => correr("cron", undefined, "Revisando pagos, guías y correos pendientes.")}
            >
              Revisar pendientes ahora
            </button>
          </div>
          <p className="muted" style={{ marginBottom: 0 }}>
            Los precios y promociones se actualizan solos cada 30 minutos y las descripciones cada noche. Los pagos, guías y correos
            pendientes se revisan cada 10 minutos y al momento en que Mercado Pago avisa de un pago.
          </p>
        </div>
      </div>
    </div>
  );
}

function detallePrueba(id: LlaveId, e: TEstado): string | null {
  if (id === "mp_access_token" && e.mp) {
    if (!e.mp.ok) return e.mp.error ?? "No funcionó.";
    return `Conectada a la cuenta ${e.mp.cuenta ?? ""}${e.mp.pruebas ? ". Es una llave de PRUEBAS: los cobros no son reales" : ""}.`;
  }
  if (id === "envia_token" && e.envia) return e.envia.ok ? `Cotización de prueba: ${e.envia.ejemplo ?? "lista"}.` : e.envia.error ?? "No funcionó.";
  if (id === "resend_key" && e.correo) {
    if (e.correo.ok) return `Dominio ${e.correo.dominio} verificado.`;
    if (e.correo.ok === null) return e.correo.aviso ?? null;
    return e.correo.error ?? `El dominio ${e.correo.dominio} aún no está verificado en Resend (${estadoDominio(e.correo.estado)}).`;
  }
  return null;
}

function Llave({
  info, guardada, prueba, detalle, alGuardar,
}: {
  info: (typeof LLAVES)[number];
  guardada: { fin: string; actualizado: string } | undefined;
  prueba: TPrueba | undefined;
  detalle: string | null;
  alGuardar: () => Promise<void>;
}) {
  const router = useRouter();
  const [ocupado, start] = useTransition();
  const [msg, setMsg] = useState<Msg>(null);

  function enviar(fd: FormData, alTerminar?: () => void) {
    setMsg(null);
    start(async () => {
      const r = await guardarLlave(fd);
      setMsg(r?.ok ? { ok: true, texto: r.mensaje ?? "Listo." } : { ok: false, texto: r?.error ?? "No se pudo." });
      if (r?.ok) {
        alTerminar?.();
        router.refresh();
        await alGuardar();
        setMsg(null);
      }
    });
  }

  function guardar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = e.currentTarget;
    enviar(new FormData(f), () => f.reset());
  }

  function borrar() {
    if (!window.confirm(`¿Borrar la llave de ${info.titulo}? La tienda dejará de usarla.`)) return;
    const fd = new FormData();
    fd.set("nombre", info.id);
    fd.set("borrar", "1");
    enviar(fd);
  }

  // Rojo solo si la llave falló; si funciona pero falta algo (por ejemplo, verificar el dominio), amarillo.
  const cls = !guardada ? "warn" : prueba?.ok === false ? (prueba.error ? "bad" : "warn") : prueba?.ok ? "ok" : "neutral";
  return (
    <div className="llave">
      <div className="cabeza-card">
        <b>
          {info.titulo} <span className="muted">· {info.que}</span>
        </b>
        <span className={`tag ${cls}`}>{guardada ? `Guardada ····${guardada.fin}` : "Falta"}</span>
      </div>
      {guardada && (
        <p className="muted" style={{ margin: "2px 0 6px" }}>
          Guardada {fechaHora(guardada.actualizado)}
          {detalle ? ` · ${detalle}` : ""}
        </p>
      )}
      <p className="muted" style={{ margin: "0 0 8px" }}>
        {info.pasos}
      </p>
      <form onSubmit={guardar} className="inline">
        <input type="hidden" name="nombre" value={info.id} />
        <input
          type="password"
          name="valor"
          autoComplete="off"
          spellCheck={false}
          aria-label={`${info.titulo}: ${info.que}`}
          placeholder={guardada ? "Pega una llave nueva para reemplazarla" : "Pega aquí la llave"}
          className="campo-llave"
        />
        <button className="btn small" type="submit" disabled={ocupado}>
          Guardar
        </button>
        {guardada && (
          <button className="btn small secondary" type="button" onClick={borrar} disabled={ocupado}>
            Borrar
          </button>
        )}
      </form>
      {msg && <p className={msg.ok ? "notice ok" : "error"}>{msg.texto}</p>}
    </div>
  );
}
