import Link from "next/link";
import { Confirmar } from "@/components/Confirmar";
import { createClient } from "@/lib/supabase/server";
import { Logo } from "@/components/Logo";
import type { Negocio } from "@/lib/directas";
import { borrarMovPrestamo, borrarPrestamo, crearPrestamo, guardarNegocio, movimientoPrestamo } from "./actions";
import { fechaCorta, fechaHora, mxn, todayCdmx } from "@/lib/format";
import { meliDesconectado, urlRegreso, type EstadoMeli } from "@/lib/meli-conexion";
import { leer } from "@/lib/cache";

export const dynamic = "force-dynamic";

type Prestamo = { id: number; acreedor: string; nota: string | null; activo: boolean };
type MovPrestamo = { id: number; prestamo_id: number; fecha: string; tipo: "prestamo" | "abono"; monto: number; nota: string | null };

export default async function ConfigPage({ searchParams }: { searchParams: Promise<{ ok?: string; error?: string; meli?: string }> }) {
  const { ok, error, meli } = await searchParams;
  const supabase = await createClient();
  const hoy = todayCdmx();
  const [prestRes, movPrestRes, erroresRes] = await Promise.all([
    supabase.from("prestamos").select("id,acreedor,nota,activo").order("id"),
    supabase.from("prestamo_movimientos").select("id,prestamo_id,fecha,tipo,monto,nota").order("fecha").order("id"),
    supabase.from("app_errores").select("id,created_at,origen,pagina,mensaje,digest,dispositivo").order("created_at", { ascending: false }).limit(30),
  ]);
  const errores = (erroresRes.data ?? []) as { id: number; created_at: string; origen: string; pagina: string | null; mensaje: string | null; digest: string | null; dispositivo: string | null }[];
  const prestamos = (prestRes.data ?? []) as Prestamo[];
  const { data: meliData, error: meliErr } = await leer(supabase.rpc("meli_conexion_estado"));
  const estadoMeli = meliErr ? null : (meliData as EstadoMeli);
  const regreso = await urlRegreso();
  const movsPrest = (movPrestRes.data ?? []) as MovPrestamo[];
  const saldoPrest = (id: number) => movsPrest.filter((m) => m.prestamo_id === id).reduce((a, m) => a + (m.tipo === "prestamo" ? 1 : -1) * Number(m.monto), 0);
  const { data } = await supabase.from("settings").select("key,value").in("key", ["negocio", "gastos_fijos", "presupuesto", "lead_time_days", "buffer_days", "margen_objetivo", "margen_liquidacion", "utilidad_minima_pz", "margen_reducido", "liquidacion_dias", "liquidacion_pct", "publicidad_iva"]);
  const get = (k: string) => (data ?? []).find((r) => r.key === k)?.value;
  const negocio = (get("negocio") ?? {}) as Partial<Negocio>;
  const fijos = (get("gastos_fijos") ?? {}) as Record<string, number>;
  const presu = (get("presupuesto") ?? {}) as { pct_recibido?: number; fijo?: number };
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Configuración</h1>
          <div className="muted">Datos del negocio para los PDF, gastos fijos del mes y reglas para el pedido sugerido. El precio del oro se captura cada mes en <Link href="/reporte">Reporte mensual</Link>.</div>
        </div>
      </div>
      {ok && <p className="notice" style={{ background: "var(--calm-bg)", color: "var(--calm)" }}>Guardado.</p>}
      {error === "prestamo" && <p className="error">Escribe a quién le debes y un monto mayor a cero.</p>}
      <div id="mercado-libre" className="card" style={{ marginBottom: 14, ...(meliDesconectado(estadoMeli) ? { borderColor: "var(--alarm)" } : {}) }}>
        <h2 style={{ marginTop: 0 }}>Conexión con Mercado Libre</h2>
        {meli === "ok" && <p className="notice" style={{ background: "var(--calm-bg)", color: "var(--calm)" }}>Listo: Mercado Libre quedó reconectado.</p>}
        {meli === "proceso" && <p className="notice">ML ya respondió; la reconexión se está terminando. Recarga en un minuto.</p>}
        {(meli === "error" || meli === "invalido") && <p className="error">No se pudo reconectar. Vuelve a intentarlo; si sigue fallando, revisa que la dirección de regreso de abajo esté registrada en la app de ML.</p>}
        {!estadoMeli ? (
          <p className="muted">Falta el cambio de base de la tanda 3 para ver el estado de la conexión.</p>
        ) : meliDesconectado(estadoMeli) ? (
          <p className="error">Mercado Libre dejó de dar acceso{estadoMeli.claims_estado === "sin_permiso" ? " (falta el permiso de reclamos)" : ""}. Reconecta con la cuenta de la tienda.</p>
        ) : (
          <p className="muted">Conectado. Última sincronización buena: {estadoMeli.ultima_ok ? fechaHora(estadoMeli.ultima_ok) : "—"}.</p>
        )}
        <a className="btn" href="/meli/conectar">Reconectar Mercado Libre</a>
        <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
          Te lleva a Mercado Libre para autorizar otra vez con la cuenta de la tienda (debe ser la misma cuenta). En la app de ML (developers.mercadolibre.com.mx → tu aplicación) la dirección de regreso debe ser exactamente: <b>{regreso}</b>
        </p>
      </div>
      <form action={guardarNegocio}>
        <div className="grid grid-2">
          <div className="card">
            <h2>Negocio</h2>
            <div className="form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0,1fr))" }}>
              <label>Nombre<input name="nombre" defaultValue={negocio.nombre ?? "Zahav Joyas"} required /></label>
              <label>Ciudad<input name="ciudad" defaultValue={negocio.ciudad ?? "Ciudad de México"} /></label>
              <label>Teléfono<input name="telefono" defaultValue={negocio.telefono ?? ""} /></label>
              <label>WhatsApp<input name="whatsapp" defaultValue={negocio.whatsapp ?? ""} /></label>
              <label>Instagram<input name="instagram" defaultValue={negocio.instagram ?? ""} /></label>
              <label>Correo<input name="correo" defaultValue={negocio.correo ?? ""} /></label>
              <label className="wide">Leyenda al pie de los documentos<textarea name="leyenda" rows={3} defaultValue={negocio.leyenda ?? ""} /></label>
            </div>
          </div>
          <div className="card">
            <h2>Gastos fijos del mes <span className="muted">· se restan de la utilidad neta en el reporte</span></h2>
            <div className="form-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0,1fr))" }}>
              <p className="muted wide" style={{ margin: 0 }}>Contabilidad e intereses ahora son gastos de cada mes: se cambian en <Link href="/gastos#recurrentes">Gastos → Lo que pago cada mes</Link> (así cambiarlos ya no modifica meses pasados).</p>
              <label>Publicidad (solo meses sin datos de Product Ads)<input name="publicidad" type="number" step="1" defaultValue={fijos.publicidad ?? 0} /></label>
              <label className="wide">Publicidad en la utilidad<select name="publicidad_iva" defaultValue={((get("publicidad_iva") as { valor?: string } | undefined)?.valor) ?? "con"}>
                <option value="con">Con IVA: lo que cobra Mercado Libre (recomendado)</option>
                <option value="sin">Sin IVA (solo si tu contador confirma que se acredita)</option>
              </select>
                <span className="muted" style={{ fontSize: 11 }}>Solo cambia la publicidad: las comisiones y los cargos de Mercado Libre siguen con IVA. Usa “sin IVA” solo si tu contador confirma que ese IVA se acredita.</span></label>
            </div>
            <h2 style={{ marginTop: 18 }}>Pedido sugerido</h2>
            <div className="form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0,1fr))" }}>
              <label>% de lo depositado que reinviertes<input name="pct_recibido" type="number" step="1" min="0" max="100" defaultValue={presu.pct_recibido ?? 60} /></label>
              <label>O un presupuesto fijo mensual (0 = usar el %)<input name="presupuesto_fijo" type="number" step="1000" min="0" defaultValue={presu.fijo ?? 0} /></label>
              <label>Días que tarda el proveedor en entregar<input name="lead_time_days" type="number" step="1" min="1" defaultValue={Number(get("lead_time_days") ?? 30)} /></label>
              <label>Días de colchón de stock<input name="buffer_days" type="number" step="1" min="0" defaultValue={Number(get("buffer_days") ?? 30)} /></label>
            </div>
            <h2 style={{ marginTop: 18 }}>Margen objetivo</h2>
            <div className="form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0,1fr))" }}>
              <label>Lo que te debe quedar de ML por cada peso de costo<input name="margen_objetivo" type="number" step="0.05" min="1" defaultValue={Number(((get("margen_objetivo") ?? {}) as { valor?: number }).valor ?? 1.8)} /></label>
              <label>Margen para productos en liquidación<input name="margen_liquidacion" type="number" step="0.05" min="1" defaultValue={Number(((get("margen_liquidacion") ?? {}) as { valor?: number }).valor ?? 1.15)} /></label>
              <label>Utilidad por pieza a partir de la cual basta el margen reducido (pesos)<input name="utilidad_minima_pz" type="number" step="50" min="0" defaultValue={Number(((get("utilidad_minima_pz") ?? {}) as { valor?: number }).valor ?? 1100)} /></label>
              <label>Margen reducido para esas piezas<input name="margen_reducido" type="number" step="0.05" min="1" defaultValue={Number(((get("margen_reducido") ?? {}) as { valor?: number }).valor ?? 1.4)} /></label>
            </div>
            <h2 style={{ marginTop: 18 }}>Aviso de liquidación</h2>
            <div className="form-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0,1fr))" }}>
              <label>Días a revisar<input name="liquidacion_dias" type="number" step="1" min="15" defaultValue={Number(((get("liquidacion_dias") ?? {}) as { valor?: number }).valor ?? 60)} /></label>
              <label>Avisar si vendió menos de este % de su stock<input name="liquidacion_pct" type="number" step="1" min="1" max="100" defaultValue={Number(((get("liquidacion_pct") ?? {}) as { valor?: number }).valor ?? 10)} /></label>
            </div>
            <p className="muted">1.8 quiere decir: si la pieza te cuesta 1,000, Mercado Libre te debe dejar al menos 1,800 ya sin comisiones ni retenciones. Se usa en la pantalla Precios y margen; ahí mismo marcas qué productos o colores están en liquidación. Si una pieza ya deja más de la utilidad indicada (por ejemplo 1,100), basta con que llegue al margen reducido (por ejemplo 1.4).</p>
            <p className="muted">Ejemplo: si te depositan $600,000 al mes y reinviertes 60%, el pedido sugerido no pasará de $360,000.</p>
            <button className="btn" type="submit">Guardar</button>
          </div>
        </div>
      </form>
      <div id="prestamos" className="card" style={{ marginTop: 14 }}>
        <h2>Préstamos <span className="muted">· lo que debes fuera de proveedores. Se resta del capital en el Cierre de mes junto con el saldo con proveedores.</span></h2>
        {prestamos.length === 0 && <p className="muted">Sin préstamos registrados.</p>}
        {prestamos.map((pr) => {
          const movs = movsPrest.filter((m) => m.prestamo_id === pr.id);
          const saldo = saldoPrest(pr.id);
          return (
            <details key={pr.id} className="acc" style={{ borderTop: "1px solid var(--line)" }} open={prestamos.length === 1}>
              <summary><span className="acc-title"><b>{pr.acreedor}</b><span className="muted">{pr.nota ?? ""}</span></span><span className="acc-nums"><span><b>{mxn(saldo)}</b><small>debes hoy</small></span></span></summary>
              <div style={{ padding: "0 4px 12px" }}>
                {movs.map((m) => (
                  <div key={m.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "4px 0" }}>
                    <span className="muted" style={{ minWidth: 70 }}>{fechaCorta(m.fecha)}</span>
                    <span className={`tag ${m.tipo === "prestamo" ? "warn" : "ok"}`}>{m.tipo === "prestamo" ? "Préstamo" : "Abono"}</span>
                    <b>{m.tipo === "prestamo" ? "+" : "−"}{mxn(m.monto)}</b>
                    <span className="muted" style={{ flex: "1 1 120px" }}>{m.nota ?? ""}</span>
                    <form action={borrarMovPrestamo}><input type="hidden" name="id" value={m.id} /><Confirmar mensaje={`¿Quitar este ${m.tipo === "prestamo" ? "préstamo" : "abono"} de ${mxn(m.monto)}?`}>Quitar</Confirmar></form>
                  </div>
                ))}
                <form action={movimientoPrestamo} className="form-grid" style={{ marginTop: 8 }}>
                  <input type="hidden" name="prestamo_id" value={pr.id} />
                  <label>Movimiento<select name="tipo" defaultValue="abono"><option value="abono">Abono (pagué)</option><option value="prestamo">Me prestaron más</option></select></label>
                  <label>Fecha<input type="date" name="fecha" defaultValue={hoy} max={hoy} /></label>
                  <label>Monto<input name="monto" type="number" inputMode="decimal" step="0.01" min="0.01" required /></label>
                  <label>Nota<input name="nota" placeholder="Opcional" /></label>
                  <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, flexWrap: "wrap" }}>
                    <button className="btn small" type="submit">Registrar</button>
                  </div>
                </form>
                {movs.length === 0 && <form action={borrarPrestamo} style={{ marginTop: 8 }}><input type="hidden" name="id" value={pr.id} /><Confirmar mensaje={`¿Eliminar el préstamo "${pr.acreedor}"?`}>Eliminar préstamo</Confirmar></form>}
              </div>
            </details>
          );
        })}
        <details className="acc" style={{ borderTop: "1px solid var(--line)" }}>
          <summary><span className="acc-title"><b>Nuevo préstamo</b><span className="muted">familia, banco, tarjeta…</span></span></summary>
          <form action={crearPrestamo} className="form-grid" style={{ padding: "0 4px 12px" }}>
            <label>¿A quién le debes?<input name="acreedor" required placeholder="Ej. Préstamo familiar" /></label>
            <label>Fecha<input type="date" name="fecha" defaultValue={hoy} max={hoy} /></label>
            <label>Monto<input name="monto" type="number" inputMode="decimal" step="0.01" min="0.01" required /></label>
            <label>Nota<input name="nota" placeholder="Tasa, plazo…" /></label>
            <div style={{ gridColumn: "1 / -1" }}><button className="btn small" type="submit">Agregar préstamo</button></div>
          </form>
        </details>
      </div>
      <details id="errores" className="card acc" style={{ marginTop: 14 }}>
        <summary><span className="acc-title"><b>Errores de la app</b><span className="muted">lo que vio quien usaba la app cuando algo falló · se guardan 90 días · {errores.length ? `último: ${fechaHora(errores[0].created_at)}` : "ninguno"}</span></span></summary>
        <div style={{ padding: "0 4px 12px" }}>
          {errores.length === 0 && <p className="muted">Sin errores registrados.</p>}
          {errores.map((e) => (
            <div key={e.id} style={{ padding: "6px 0", borderTop: "1px solid var(--line)" }}>
              <div><b>{fechaHora(e.created_at)}</b> <span className="muted">· {e.origen === "accion" ? "al guardar" : "pantalla de error"} · {e.pagina ?? ""}{e.dispositivo ? ` · ${e.dispositivo}` : ""}</span></div>
              <div className="muted" style={{ fontSize: 13, wordBreak: "break-word" }}>{e.mensaje ?? ""}{e.digest ? ` (código ${e.digest})` : ""}</div>
            </div>
          ))}
        </div>
      </details>
      <div className="card" style={{ marginTop: 14 }}>
        <h2>Logo en los documentos</h2>
        <div style={{ background: "#fff", padding: 20, border: "1px solid var(--line)", borderRadius: 10, display: "inline-block" }}>
          <Logo width={320} />
        </div>
        <p className="muted">Logotipo oficial tomado de tu Drive (logo.jpeg). Para cambiarlo, sube una nueva imagen con &quot;logo&quot; en el nombre y avísame.</p>
      </div>
    </>
  );
}
