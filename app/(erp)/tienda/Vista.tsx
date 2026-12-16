import Link from "next/link";
import { CopyLink } from "@/components/CopyLink";
import { whatsappUrl } from "@/lib/directas";
import { fechaCorta, fechaHora, mxn, num, todayCdmx } from "@/lib/format";
import { estadoDominio, mesCdmx, type TCliente, type TPedido, type TResumen } from "@/lib/tienda";
import Ajustes from "./Ajustes";
import Llaves from "./Llaves";
import Pedidos from "./Pedidos";

export const VISTAS = [
  ["pedidos", "Pedidos"],
  ["clientes", "Clientes"],
  ["ajustes", "Configuración"],
  ["llaves", "Llaves y conexiones"],
] as const;
export type Vista = (typeof VISTAS)[number][0];

const FILTROS: [string, string, (p: TPedido) => boolean][] = [
  ["por_enviar", "Por enviar", (p) => p.estado === "pagado"],
  ["enviados", "Enviados", (p) => p.estado === "enviado"],
  ["entregados", "Entregados", (p) => p.estado === "entregado"],
  ["esperando", "Esperando pago", (p) => p.estado === "pendiente"],
  ["todos", "Todos", () => true],
];

/** Pedidos que necesitan que alguien los revise. */
function necesitaAtencion(p: TPedido): string | null {
  if (p.estado === "pendiente" && p.mp_estado === "approved") return "Mercado Pago aprobó un pago que no cuadra con el total. Revísalo en Mercado Pago.";
  if (p.estado === "pagado" && p.guia_estado === "error") return `No se pudo generar la guía: ${p.guia_error ?? "revisa el pedido"}`;
  if (p.pagado_at && p.correo_error && (!p.correo_cliente_at || !p.correo_dueno_at)) return `No salieron los correos: ${p.correo_error}`;
  return null;
}

/** La pantalla completa a partir de los datos (sin consultar nada). */
export default function Tienda({
  r, ver, filtro: filtroPedido, clientes,
}: {
  r: TResumen;
  ver: Vista;
  filtro?: string;
  clientes: { lista: TCliente[]; error: string | null } | null;
}) {
  const cfg = r.config;
  const est = r.estado ?? {};
  const o = cfg.origen ?? {};

  // Lo que falta para vender: cobro, guías, correos, dirección de origen y a dónde llegan los avisos.
  const pasos: { nombre: string; listo: boolean; nota: string; ver: Vista }[] = [
    {
      nombre: "Cobrar con Mercado Pago",
      listo: Boolean(r.secretos.mp_access_token) && est.mp?.ok === true && !est.mp?.pruebas,
      nota: !r.secretos.mp_access_token
        ? "Falta pegar el Access Token. Sin él, la tienda solo ofrece terminar la compra por WhatsApp."
        : est.mp?.ok === false
          ? est.mp.error ?? "La llave no funcionó."
          : est.mp?.pruebas
            ? "Es una llave de pruebas: los cobros no son reales."
            : est.mp?.ok
              ? `Conectado a la cuenta ${est.mp.cuenta ?? ""}`.trim()
              : "Falta probar la conexión.",
      ver: "llaves",
    },
    {
      nombre: "Guías automáticas con Envia",
      listo: Boolean(r.secretos.envia_token) && est.envia?.ok === true,
      nota: !r.secretos.envia_token ? "Falta el token de Envia." : est.envia?.ok ? est.envia.ejemplo ?? "Listo." : est.envia?.error ?? "Falta probar la conexión.",
      ver: "llaves",
    },
    {
      nombre: "Correos de confirmación (Resend)",
      listo: Boolean(r.secretos.resend_key) && est.correo?.ok !== false && est.correo != null,
      nota: !r.secretos.resend_key
        ? "Falta la API key de Resend. Sin ella no se pueden mandar correos ni crear cuentas de clientes."
        : est.correo?.ok
          ? `Dominio ${est.correo.dominio} verificado.`
          : est.correo?.ok === null
            ? est.correo.aviso ?? "Llave guardada."
            : est.correo?.error ?? (est.correo ? `El dominio ${est.correo.dominio} aún no está verificado en Resend (${estadoDominio(est.correo.estado)}).` : "Falta probar la conexión."),
      ver: "llaves",
    },
    {
      nombre: "Dirección de donde salen los paquetes",
      listo: Boolean(o.nombre && o.telefono && o.calle && o.numero && o.cp),
      nota:
        o.nombre && o.telefono && o.calle && o.numero && o.cp
          ? `${o.calle} ${o.numero}, ${o.colonia ? `${o.colonia}, ` : ""}CP ${o.cp}`
          : "Falta capturarla completa: nombre, teléfono, calle, número y código postal.",
      ver: "ajustes",
    },
    {
      nombre: "Correo donde te avisamos de cada venta",
      listo: Boolean(cfg.correo_avisos || o.email),
      nota: cfg.correo_avisos || o.email || "Falta capturarlo.",
      ver: "ajustes",
    },
  ];
  const faltan = pasos.filter((p) => !p.listo).length;
  const faltanEn = (v: Vista) => pasos.filter((p) => !p.listo && p.ver === v).length;

  const mes = todayCdmx().slice(0, 7);
  const pagados = r.pedidos.filter((p) => p.pagado_at && p.estado !== "reembolsado");
  const delMes = pagados.filter((p) => mesCdmx(p.pagado_at!) === mes);
  const porEnviar = r.pedidos.filter((p) => p.estado === "pagado");
  const ahora = Date.now();
  const esperando = r.pedidos.filter((p) => p.estado === "pendiente" && new Date(p.expira).getTime() > ahora);
  const atencion = r.pedidos.map((p) => ({ p, motivo: necesitaAtencion(p) })).filter((x) => x.motivo);

  const filtroId = FILTROS.some(([f]) => f === filtroPedido) ? filtroPedido! : porEnviar.length ? "por_enviar" : "todos";
  const filtro = FILTROS.find(([f]) => f === filtroId)!;
  const lista = r.pedidos.filter(filtro[2]);
  const cuenta = (f: string) => r.pedidos.filter(FILTROS.find(([x]) => x === f)![2]).length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Tienda en línea</h1>
          <div className="muted">
            {cfg.url ? (
              <a href={cfg.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--calm)", fontWeight: 600 }}>
                {cfg.url.replace(/^https:\/\//, "")}
              </a>
            ) : (
              "Sin dirección"
            )}
            {" · "}
            {cfg.activa ? `${cfg.descuento_pct}% menos que en Mercado Libre · envío gratis desde ${mxn(cfg.envio_gratis_desde)}` : "Pausada: no recibe pedidos"}
          </div>
        </div>
        <div className="chips">
          {VISTAS.map(([v, l]) => (
            <Link key={v} href={v === "pedidos" ? "/tienda" : `/tienda?ver=${v}`} className={`chip ${ver === v ? "active" : ""}`}>
              {l}
              {faltanEn(v) > 0 ? ` (${faltanEn(v)})` : ""}
            </Link>
          ))}
        </div>
      </div>

      {faltan > 0 && ver !== "llaves" && (
        <div className="card pendiente" style={{ marginBottom: 14 }}>
          <h2>Para empezar a vender {faltan === 1 ? "falta 1 paso" : `faltan ${faltan} pasos`}</h2>
          <ul className="pasos">
            {pasos.map((p) => (
              <li key={p.nombre}>
                <span className={`marca ${p.listo ? "si" : "no"}`} aria-hidden>
                  {p.listo ? "✓" : "!"}
                </span>
                <span>
                  <b>{p.nombre}</b>
                  <span className="muted"> · {p.nota}</span>
                  {!p.listo && (
                    <>
                      {" "}
                      <Link href={`/tienda?ver=${p.ver}`} className="enlace-erp">
                        Resolver
                      </Link>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {ver === "pedidos" && (
        <>
          <div className="card" style={{ marginBottom: 14 }}>
            <div className="kpi-row">
              <div className="kpi">
                <div className="label">Vendido este mes</div>
                <div className="value">{mxn(delMes.reduce((a, p) => a + Number(p.total), 0))}</div>
                <div className="sub">
                  {num(delMes.length)} pedido{delMes.length === 1 ? "" : "s"}
                  {delMes.some((p) => p.mp_neto) ? ` · te quedan ${mxn(delMes.reduce((a, p) => a + Number(p.mp_neto ?? 0), 0))}` : ""}
                </div>
              </div>
              <div className="kpi">
                <div className="label">Por enviar</div>
                <div className="value">{num(porEnviar.length)}</div>
              </div>
              <div className="kpi">
                <div className="label">Esperando pago</div>
                <div className="value">{num(esperando.length)}</div>
              </div>
              <div className="kpi">
                <div className="label">Clientes con cuenta</div>
                <div className="value">{num(r.clientes)}</div>
              </div>
            </div>
          </div>

          {atencion.length > 0 && (
            <div className="card" style={{ marginBottom: 14, borderColor: "#e8c3bf", background: "#fff8f7" }}>
              <h2 style={{ color: "var(--alarm)" }}>Necesitan tu atención</h2>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {atencion.map(({ p, motivo }) => (
                  <li key={p.id} style={{ marginBottom: 4 }}>
                    <b>{p.folio}</b> · {p.nombre}: <span className="muted">{motivo}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="chips" style={{ marginBottom: 12 }}>
            {FILTROS.map(([f, l]) => {
              const n = f === "por_enviar" || f === "esperando" ? cuenta(f) : 0;
              return (
                <Link key={f} href={`/tienda?filtro=${f}`} className={`chip ${filtroId === f ? "active" : ""}`}>
                  {l}
                  {n ? ` (${n})` : ""}
                </Link>
              );
            })}
          </div>
          <Pedidos pedidos={lista} url={cfg.url} />
          {filtroId === "todos" && (
            <p className="muted">Se muestran los pedidos pagados y los de los últimos 10 días (hasta 300).</p>
          )}
        </>
      )}

      {ver === "clientes" && clientes && <Clientes lista={clientes.lista} error={clientes.error} />}
      {ver === "ajustes" && <Ajustes cfg={cfg} />}
      {ver === "llaves" && <Llaves secretos={r.secretos} estado={est} remitente={cfg.remitente} />}
    </>
  );
}

function Clientes({ lista, error }: { lista: TCliente[]; error: string | null }) {
  if (error) return <p className="error">No se pudieron leer los clientes: {error}</p>;
  const promos = lista.filter((c) => c.promos).map((c) => c.email);
  return (
    <div className="card tight">
      <div className="cabeza-tabla">
        <div>
          <h2 style={{ padding: 0, margin: 0 }}>Clientes con cuenta</h2>
          <div className="muted">
            {num(lista.length)} cliente{lista.length === 1 ? "" : "s"} · {num(promos.length)} {promos.length === 1 ? "acepta" : "aceptan"} recibir
            promociones por correo
          </div>
        </div>
        {promos.length > 0 && <CopyLink url={promos.join(", ")} label="Copiar correos que aceptan promociones" small />}
      </div>
      {lista.length === 0 ? (
        <p className="muted" style={{ padding: "0 18px 16px" }}>
          Todavía no hay clientes. Se crean cuando alguien entra con su correo o compra y guarda sus datos.
        </p>
      ) : (
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Cliente</th>
                <th>Correo</th>
                <th>Teléfono</th>
                <th className="num">Compras</th>
                <th className="num">Total comprado</th>
                <th>Última compra</th>
                <th>Promociones</th>
                <th>Alta</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((c) => (
                <tr key={c.email}>
                  <td>{c.nombre || <span className="muted">Sin nombre</span>}</td>
                  <td>
                    <a href={`mailto:${c.email}`}>{c.email}</a>
                  </td>
                  <td>
                    {c.telefono ? (
                      <a href={whatsappUrl(c.telefono, `Hola ${c.nombre ?? ""}, te escribimos de ZAHAV Joyas.`)} target="_blank" rel="noopener noreferrer">
                        {c.telefono}
                      </a>
                    ) : (
                      ""
                    )}
                  </td>
                  <td className="num">{num(c.compras)}</td>
                  <td className="num">{c.gastado ? mxn(c.gastado) : ""}</td>
                  <td>{c.ultima ? fechaCorta(c.ultima) : ""}</td>
                  <td>{c.promos ? <span className="tag ok">Sí</span> : <span className="tag neutral">No</span>}</td>
                  <td>{fechaHora(c.creado)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
