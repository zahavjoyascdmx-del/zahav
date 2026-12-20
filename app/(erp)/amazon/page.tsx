import { createClient } from "@/lib/supabase/server";
import { BotonEnviar } from "@/components/BotonEnviar";
import { fechaHora, mxn, num } from "@/lib/format";
import { correr, guardarAjustes, guardarLlaves, omitir, rearmar } from "./actions";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Fila = {
  sku: string; parent_sku: string | null; es_padre: boolean; familia: string; orden: number; tipo: string | null;
  titulo: string; color: string | null; talla: string | null; precio_ml: number | null; precio_ml_promo: number | null;
  precio_amazon: number | null; stock_ml: number | null; stock_casa: number | null; amazon_sku: string | null; asin: string | null;
  estado: string; problemas: { nivel?: string; mensaje?: string; campo?: string }[] | null; item_id: string | null;
};
type Estado = { conectado: boolean; seller_id: string | null; guardado: string | null; ultima: { accion: string; status: string; fin: string | null; error: string | null } | null } | null;
type Ajustes = { precio_base?: "lista" | "promo" | null; aumento_pct?: number; canal?: string; igualar?: "alto" | "bajo" | null };

const ESTADOS: Record<string, { label: string; tag: string }> = {
  pendiente: { label: "Falta subir", tag: "neutral" },
  ya_existe: { label: "Ya está en Amazon", tag: "ok" },
  omitido: { label: "No se sube", tag: "neutral" },
  validado: { label: "Lista para publicar", tag: "ok" },
  con_errores: { label: "Amazon pide datos", tag: "warn" },
  enviado: { label: "Enviada", tag: "ok" },
  publicado: { label: "Publicada", tag: "ok" },
  rechazado: { label: "Rechazada", tag: "bad" },
};
const TIPOS: Record<string, string> = { argolla: "Argollas", anillo: "Anillos", pulsera: "Pulseras", collar: "Collares", aretes: "Aretes", otro: "Otros" };
const PASOS: { accion: string; label: string; ayuda: string; confirmar?: string }[] = [
  { accion: "probar", label: "1 · Probar conexión", ayuda: "Revisa que las llaves sirvan y que la cuenta esté activa en Amazon México." },
  { accion: "traer", label: "2 · Traer lo que ya tengo en Amazon", ayuda: "Baja tus publicaciones de Amazon y marca las que ya existen para no repetirlas." },
  { accion: "esquemas", label: "3 · Leer requisitos de Amazon", ayuda: "Qué datos pide Amazon para anillos, collares, pulseras y aretes." },
  { accion: "validar", label: "4 · Revisar con Amazon (sin publicar)", ayuda: "Amazon revisa cada pieza en modo de prueba y dice qué falta. No publica nada." },
  { accion: "publicar", label: "5 · Publicar en Amazon", ayuda: "Publica de verdad las piezas «Lista para publicar».", confirmar: "¿Publicar en Amazon México todas las piezas que están listas?" },
];

export default async function AmazonPage({ searchParams }: { searchParams: Promise<{ ok?: string; corrida?: string; accion?: string; ver?: string }> }) {
  const { ok, corrida, accion, ver } = await searchParams;
  const supabase = await createClient();
  const [estadoRes, ajRes, catRes, enAmazon, corridas] = await Promise.all([
    supabase.rpc("amazon_conexion_estado"),
    supabase.from("settings").select("value").eq("key", "amazon").maybeSingle(),
    supabase.from("amazon_catalogo").select("sku,parent_sku,es_padre,familia,orden,tipo,titulo,color,talla,precio_ml,precio_ml_promo,precio_amazon,stock_ml,stock_casa,amazon_sku,asin,estado,problemas,item_id")
      .order("orden").order("sku").range(0, 2999),
    supabase.from("amazon_items").select("sku", { count: "exact", head: true }),
    supabase.from("amazon_corridas").select("id,accion,started_at,finished_at,status,stats,error").order("id", { ascending: false }).limit(8),
  ]);
  const estado = (estadoRes.data ?? null) as Estado;
  const aj = (ajRes.data?.value ?? {}) as Ajustes;
  const filas = (catRes.data ?? []) as Fila[];
  const piezas = filas.filter((f) => !f.es_padre);
  const cuenta = (e: string) => piezas.filter((f) => f.estado === e).length;

  // Familias: el padre y sus tallas/colores, o la pieza suelta.
  const familias = new Map<string, { padre: Fila | null; hijos: Fila[] }>();
  for (const f of filas) {
    const k = f.es_padre ? f.sku : f.parent_sku ?? f.sku;
    const g = familias.get(k) ?? { padre: null, hijos: [] };
    if (f.es_padre) g.padre = f; else g.hijos.push(f);
    familias.set(k, g);
  }
  const filtro = ver ?? "todas";
  const grupos = [...familias.entries()].filter(([, g]) => g.hijos.length && (filtro === "todas" || g.hijos.some((h) => h.estado === filtro)));
  const porTipo = new Map<string, typeof grupos>();
  for (const g of grupos) {
    const t = (g[1].padre ?? g[1].hijos[0]).tipo ?? "otro";
    porTipo.set(t, [...(porTipo.get(t) ?? []), g]);
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Amazon México</h1>
          <div className="muted">Tus publicaciones activas de Mercado Libre, listas para Amazon: mismas fotos, descripción y tallas, con el precio ajustado. Lo que ya está en Amazon no se repite.</div>
        </div>
      </div>
      {ok === "llaves" && <p className="notice ok">Llaves guardadas. Ahora toca «1 · Probar conexión».</p>}
      {ok === "ajustes" && <p className="notice ok">Ajustes guardados y precios recalculados.</p>}
      {ok === "armado" && <p className="notice ok">Catálogo rearmado con las publicaciones activas de ML.</p>}
      {corrida && (
        <p className={corrida === "ok" ? "notice ok" : corrida === "error" ? "error" : "notice"}>
          {corrida === "ok" ? "Listo." : corrida === "partial" ? "Terminó con avisos: revisa el detalle abajo." : corrida === "error" ? "Falló: revisa el detalle abajo." : "Sigue en proceso; recarga en un minuto."}
          {accion ? ` (${PASOS.find((p) => p.accion === accion)?.label ?? accion})` : ""}
        </p>
      )}

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="kpi-row">
          <div className="kpi"><div className="label">Piezas (SKU) para Amazon</div><div className="value">{num(piezas.length)}</div><div className="sub">{num(familias.size)} publicaciones</div></div>
          <div className="kpi"><div className="label">Ya en Amazon</div><div className="value">{num(cuenta("ya_existe") + cuenta("publicado") + cuenta("enviado"))}</div><div className="sub">{num(enAmazon.count ?? 0)} SKU leídos de Amazon</div></div>
          <div className="kpi"><div className="label">Faltan por subir</div><div className="value">{num(cuenta("pendiente") + cuenta("validado") + cuenta("con_errores"))}</div><div className="sub">{num(cuenta("validado"))} listas · {num(cuenta("con_errores"))} con pendientes</div></div>
          <div className="kpi"><div className="label">No se suben</div><div className="value">{num(cuenta("omitido"))}</div></div>
        </div>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 14 }}>
        <div id="conexion" className="card" style={estado?.conectado ? undefined : { borderColor: "var(--warn)" }}>
          <h2 style={{ marginTop: 0 }}>Conexión</h2>
          {estado?.conectado
            ? <p className="muted">Llaves guardadas{estado.guardado ? ` el ${fechaHora(estado.guardado)}` : ""} · Seller ID {estado.seller_id}. Para cambiarlas, escribe solo las que cambian.</p>
            : <p className="notice">Falta conectar tu cuenta de Amazon. Sigue los pasos de abajo y pega aquí las 4 llaves.</p>}
          <form action={guardarLlaves} className="form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0,1fr))" }}>
            <label>Seller ID (Merchant Token)<input name="seller_id" autoComplete="off" placeholder={estado?.seller_id ?? "A1B2C3…"} /></label>
            <label>Client ID (LWA)<input name="client_id" autoComplete="off" placeholder={estado?.conectado ? "•••• guardado" : "amzn1.application-oa2-client…"} /></label>
            <label>Client Secret<input name="client_secret" type="password" autoComplete="new-password" placeholder={estado?.conectado ? "•••• guardado" : ""} /></label>
            <label>Refresh Token<input name="refresh_token" type="password" autoComplete="new-password" placeholder={estado?.conectado ? "•••• guardado" : "Atzr|…"} /></label>
            <div style={{ gridColumn: "1 / -1" }}><BotonEnviar>Guardar llaves</BotonEnviar></div>
          </form>
          <details className="acc" style={{ marginTop: 10 }}>
            <summary><span className="acc-title"><b>¿De dónde saco las llaves?</b><span className="muted">una sola vez, en Seller Central</span></span></summary>
            <ol style={{ fontSize: 13.5, lineHeight: 1.55, paddingLeft: 18 }}>
              <li>Entra a <b>sellercentral.amazon.com.mx</b> con la cuenta de la tienda → menú <b>Aplicaciones y servicios → Desarrollar aplicaciones</b>.</li>
              <li>Si te lo pide, llena el <b>perfil de desarrollador</b>: tipo <b>«Desarrollador privado: creo aplicaciones solo para mi empresa»</b>. Marca los permisos <b>Listado de productos</b>, <b>Precios</b> e <b>Inventario y pedidos</b>. Amazon lo aprueba (puede tardar unos días).</li>
              <li>Toca <b>Agregar nueva app cliente</b> → nombre «Zahav ERP», tipo <b>SP API</b>, los mismos permisos.</li>
              <li>En la lista de apps, en «Credenciales LWA», toca <b>Ver</b>: ahí están el <b>Client ID</b> y el <b>Client Secret</b>.</li>
              <li>En la flecha junto a «Editar app» toca <b>Autorizar</b> → <b>Autorizar app</b>: te da el <b>Refresh Token</b> (empieza con «Atzr|»). Cópialo completo.</li>
              <li>El <b>Seller ID</b> está en <b>Configuración → Información de la cuenta → Token de comerciante</b>.</li>
            </ol>
            <p className="muted" style={{ fontSize: 12.5 }}>Las llaves se guardan en la parte privada de la base: nadie las puede volver a ver desde la ERP. No las mandes por chat.</p>
          </details>
        </div>

        <div id="ajustes" className="card">
          <h2 style={{ marginTop: 0 }}>Precio y envío</h2>
          <form action={guardarAjustes} className="form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0,1fr))" }}>
            <label className="wide">Precio de ML que se toma de base
              <select name="precio_base" defaultValue={aj.precio_base ?? ""}>
                <option value="">— Elige —</option>
                <option value="lista">Precio normal de ML (sin promoción)</option>
                <option value="promo">Precio con la promoción de hoy</option>
              </select>
            </label>
            <label>Aumento para Amazon (%)<input name="aumento_pct" type="number" step="0.5" min="0" max="100" defaultValue={aj.aumento_pct ?? 10} /></label>
            <label>Quién envía
              <select name="canal" defaultValue={aj.canal ?? "DEFAULT"}>
                <option value="DEFAULT">Yo envío (stock de Bodega)</option>
                <option value="AMAZON_NA">Logística de Amazon (FBA)</option>
              </select>
            </label>
            <label className="wide">Tallas de una misma publicación con precio distinto
              <select name="igualar" defaultValue={aj.igualar ?? "no"}>
                <option value="alto">Todas al precio más alto</option>
                <option value="bajo">Todas al precio más bajo</option>
                <option value="no">Cada talla con su precio</option>
              </select>
            </label>
            <div style={{ gridColumn: "1 / -1" }}><BotonEnviar>Guardar y recalcular precios</BotonEnviar></div>
          </form>
          {!aj.precio_base && <p className="notice" style={{ marginTop: 10 }}>Elige el precio base: sin eso no se manda nada a Amazon.</p>}
          <p className="muted" style={{ fontSize: 12.5 }}>
            Ejemplo con {aj.aumento_pct ?? 10}%: una pieza de {mxn(2289)} en ML queda en {mxn(Math.round(2289 * (1 + (aj.aumento_pct ?? 10) / 100)))} en Amazon.
            Para que la retención de 10.5% te deje lo mismo que en ML, el aumento tendría que ser 11.7%.
            «Yo envío» publica con la cantidad que tienes en Bodega (lo que está en Full de ML no se puede mandar desde Amazon).
          </p>
        </div>
      </div>

      <div id="pasos" className="card" style={{ marginBottom: 14 }}>
        <h2 style={{ marginTop: 0 }}>Pasos</h2>
        <div style={{ display: "grid", gap: 8 }}>
          {PASOS.map((p) => (
            <form key={p.accion} action={correr} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <input type="hidden" name="accion" value={p.accion} />
              <BotonEnviar className={p.accion === "publicar" ? "btn" : "btn secondary"} pendiente="Trabajando… (hasta 1 min)" disabled={!estado?.conectado} confirmar={p.confirmar}>{p.label}</BotonEnviar>
              <span className="muted" style={{ fontSize: 13 }}>{p.ayuda}</span>
            </form>
          ))}
        </div>
        {corridas.data?.length ? (
          <div className="tbl-wrap" style={{ marginTop: 12 }}>
            <table>
              <thead><tr><th>Paso</th><th>Inicio</th><th>Estado</th><th>Resultado</th></tr></thead>
              <tbody>
                {corridas.data.map((c) => (
                  <tr key={c.id}>
                    <td>{PASOS.find((p) => p.accion === c.accion)?.label ?? c.accion}</td>
                    <td>{fechaHora(c.started_at)}</td>
                    <td><span className={`tag ${c.status === "ok" ? "ok" : c.status === "running" ? "neutral" : c.status === "partial" ? "warn" : "bad"}`}>{c.status === "ok" ? "listo" : c.status === "running" ? "en proceso" : c.status === "partial" ? "con avisos" : "falló"}</span></td>
                    <td style={{ whiteSpace: "normal", maxWidth: 520, fontSize: 12.5 }}>{c.stats ? JSON.stringify(c.stats) : ""}{c.error ? ` · ${String(c.error).slice(0, 300)}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      <div id="catalogo" className="card tight">
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", padding: "4px 4px 10px" }}>
          <h2 style={{ margin: 0, flex: 1 }}>Catálogo para Amazon</h2>
          <div className="chips">
            {[["todas", "Todas"], ["pendiente", "Faltan"], ["con_errores", "Con pendientes"], ["validado", "Listas"], ["ya_existe", "Ya en Amazon"], ["omitido", "No se suben"]].map(([k, l]) => (
              <a key={k} href={`/amazon?ver=${k}#catalogo`} className={`btn small ${filtro === k ? "" : "secondary"}`}>{l}</a>
            ))}
          </div>
          <form action={rearmar}><BotonEnviar className="btn small secondary" pendiente="Armando…">Rearmar desde ML</BotonEnviar></form>
        </div>
        {grupos.length === 0 && <p className="muted" style={{ padding: 8 }}>Nada en esta vista.</p>}
        {[...porTipo.entries()].map(([tipo, gs]) => (
          <div key={tipo}>
            <h3 style={{ margin: "14px 4px 4px" }}>{TIPOS[tipo] ?? tipo} <span className="muted" style={{ fontWeight: 400 }}>· {gs.length}</span></h3>
            {gs.map(([k, g]) => {
              const cab = g.padre ?? g.hijos[0];
              const precios = g.hijos.map((h) => Number(h.precio_amazon ?? 0)).filter((x) => x > 0);
              const estados = [...new Set(g.hijos.map((h) => h.estado))];
              const omitida = g.hijos.every((h) => h.estado === "omitido");
              return (
                <details key={k} className="acc" style={{ borderTop: "1px solid var(--line)" }}>
                  <summary>
                    <span className="acc-title">
                      <b>{cab.titulo}</b>
                      <span className="muted">
                        {g.padre ? `${g.hijos.length} variantes` : cab.sku} · {estados.map((e) => ESTADOS[e]?.label ?? e).join(" / ")}
                        {cab.item_id ? <> · <a href={`https://articulo.mercadolibre.com.mx/${cab.item_id.replace("MLM", "MLM-")}`} target="_blank" rel="noreferrer">ver en ML</a></> : null}
                      </span>
                    </span>
                    <span className="acc-nums">
                      <span><b>{precios.length ? mxn(Math.min(...precios)) : "—"}</b><small>en Amazon</small></span>
                      <span><b>{num(g.hijos.reduce((a, h) => a + Number(h.stock_casa ?? 0), 0))}</b><small>en bodega</small></span>
                    </span>
                  </summary>
                  <div style={{ padding: "0 4px 12px" }}>
                    <form action={omitir} style={{ marginBottom: 8 }}>
                      <input type="hidden" name="sku" value={g.padre?.sku ?? cab.sku} />
                      <input type="hidden" name="quitar" value={omitida ? "0" : "1"} />
                      <button className="btn small secondary" type="submit">{omitida ? "Sí subir esta publicación" : "No subir esta publicación"}</button>
                    </form>
                    <div className="tbl-wrap">
                      <table>
                        <thead><tr><th>SKU</th><th>Color / talla</th><th className="num">ML</th><th className="num">ML promo</th><th className="num">Amazon</th><th className="num">Bodega</th><th>Estado</th></tr></thead>
                        <tbody>
                          {g.hijos.map((h) => (
                            <tr key={h.sku}>
                              <td style={{ fontSize: 12.5 }}>{h.sku}{h.asin ? <div className="muted">ASIN {h.asin}</div> : null}</td>
                              <td>{[h.color, h.talla].filter(Boolean).join(" · ") || "—"}</td>
                              <td className="num">{mxn(h.precio_ml)}</td>
                              <td className="num">{mxn(h.precio_ml_promo)}</td>
                              <td className="num"><b>{h.precio_amazon ? mxn(h.precio_amazon) : "—"}</b></td>
                              <td className="num">{num(h.stock_casa)}</td>
                              <td style={{ whiteSpace: "normal", maxWidth: 360 }}>
                                <span className={`tag ${ESTADOS[h.estado]?.tag ?? "neutral"}`}>{ESTADOS[h.estado]?.label ?? h.estado}</span>
                                {h.problemas?.filter((p) => p.nivel !== "WARNING").slice(0, 4).map((p, i) => (
                                  <div key={i} className="muted" style={{ fontSize: 12 }}>{p.campo ? <b>{p.campo}: </b> : null}{p.mensaje}</div>
                                ))}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </details>
              );
            })}
          </div>
        ))}
      </div>
    </>
  );
}
