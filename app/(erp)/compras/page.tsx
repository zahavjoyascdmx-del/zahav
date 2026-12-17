import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { dec1, fechaCorta, mxn, num } from "@/lib/format";
import { gramosEnTexto, RECEPCION, type EstadoRecepcion, type Renglon } from "@/lib/gastos";
import { Pestanas } from "@/components/Pestanas";
import { TablaPorPaginas } from "@/components/TablaPorPaginas";
import { leer } from "@/lib/cache";

export const dynamic = "force-dynamic";

/** Una fila de compras_mercancia(): la compra y las piezas que ya llegaron, según quién las registró. */
type Compra = {
  id: number; fecha: string; proveedor_id: number; proveedor: string; monto: number; gramos: number | null; kilates: string | null;
  piezas: number | null; concepto: string | null; forma_pago: string | null; estado: EstadoRecepcion | null; dias: number;
  pz_mano: number; pz_full: number; pz_conteo: number; g_registrados: number; ultima_llegada: string | null;
  renglones: Renglon[] | null; nota: string | null;
};

const abierta = (c: Compra) => c.estado === "pendiente" || c.estado === "parcial";
const gramosDe = (c: Compra) => (c.gramos != null ? Number(c.gramos) : gramosEnTexto(c.concepto));

/** "13 g 10k + 29.6 g 14k" cuando la compra trae varios kilatajes; si no, "42.6 g 10k". */
function oroTexto(c: Compra) {
  const oro = (c.renglones ?? []).filter((r) => r.tipo === "oro" && Number(r.gramos) > 0);
  if (oro.length > 1) return oro.map((r) => `${dec1(r.gramos)} g ${r.kilates ?? ""}`.trim()).join(" + ");
  const g = gramosDe(c);
  if (g == null) return "—";
  const k = oro[0]?.kilates ?? (c.kilates && c.kilates !== "mixto" ? c.kilates : null);
  return `${dec1(g)} g${k ? ` ${k}` : ""}`;
}

/** Cómo se registró lo que llegó: a mano en la compra, o lo encontró el supervisor (en Full o en un conteo). */
function ComoSeRegistro({ c }: { c: Compra }) {
  const partes: { k: string; texto: string; cls: string }[] = [];
  if (c.pz_mano > 0) partes.push({ k: "mano", texto: `A mano · ${num(c.pz_mano)}`, cls: "ok" });
  if (c.pz_full > 0) partes.push({ k: "full", texto: `Supervisor, por Full · ${num(c.pz_full)}`, cls: "warn" });
  if (c.pz_conteo > 0) partes.push({ k: "conteo", texto: `Supervisor, por conteo · ${num(c.pz_conteo)}`, cls: "warn" });
  if (partes.length) return <span className="chips">{partes.map((p) => <span key={p.k} className={`tag ${p.cls}`}>{p.texto}</span>)}</span>;
  if (c.estado === "recibida") return <span className="muted">Marcada como recibida, sin piezas por talla</span>;
  if (c.estado === "no_aplica") return <span className="muted">No lleva piezas a bodega</span>;
  if (!c.estado) return <span className="muted">Antes del control de llegadas (1-nov)</span>;
  return <span className="muted">Nada registrado todavía</span>;
}

/** Gramos de una compra abierta que todavía no salen ni en bodega, ni en Full, ni en un conteo (aproximado). */
function faltaPorAparecer(c: Compra): number | null {
  if (!abierta(c)) return null;
  const g = gramosDe(c);
  if (g == null) return null;
  const falta = g - Number(c.g_registrados);
  return falta > 0.5 ? falta : null;
}

function Tabla({ filas, vacio }: { filas: Compra[]; vacio: string }) {
  if (!filas.length) return <p className="muted" style={{ padding: "12px 16px 14px", margin: 0 }}>{vacio}</p>;
  return (
    <TablaPorPaginas><div className="tbl-wrap">
      <table className="compact">
        <thead>
          <tr><th>Nº</th><th>Fecha</th><th>Proveedor</th><th className="num">Monto</th><th>Oro</th><th>Llegada</th><th>Cómo se registró</th><th className="num">Falta por aparecer</th></tr>
        </thead>
        <tbody>
          {filas.map((c) => {
            const falta = faltaPorAparecer(c);
            return (
              <tr key={c.id}>
                <td><Link href={`/gastos/compra/${c.id}`} style={{ fontWeight: 700, textDecoration: "underline" }}>#{c.id}</Link></td>
                <td style={{ whiteSpace: "nowrap" }}>{fechaCorta(c.fecha)}</td>
                <td><Link href={`/gastos/proveedor/${c.proveedor_id}`}>{c.proveedor}</Link></td>
                <td className="num">{mxn(c.monto)}</td>
                <td style={{ whiteSpace: "nowrap" }}>{oroTexto(c)}</td>
                <td>{c.estado ? <span className={`tag ${RECEPCION[c.estado].cls}`}>{RECEPCION[c.estado].label}</span> : <span className="muted">—</span>}</td>
                <td><ComoSeRegistro c={c} /></td>
                <td className="num" style={{ whiteSpace: "nowrap" }}>
                  {falta != null ? <b style={{ color: c.dias >= 3 ? "var(--alarm)" : undefined }}>≈ {dec1(falta)} g</b> : <span className="muted">—</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div></TablaPorPaginas>
  );
}

export default async function ComprasMercanciaPage() {
  const supabase = await createClient();
  const { data, error } = await leer(supabase.rpc("compras_mercancia"));
  if (error) throw new Error(error.message);
  const compras = (data ?? []) as Compra[];
  const abiertas = compras.filter(abierta);
  const montoAbiertas = abiertas.reduce((a, c) => a + Number(c.monto), 0);
  const pzMano = compras.reduce((a, c) => a + c.pz_mano, 0);
  const pzFull = compras.reduce((a, c) => a + c.pz_full, 0);
  const pzConteo = compras.reduce((a, c) => a + c.pz_conteo, 0);
  const atrasadas = abiertas.filter((c) => c.dias >= 3);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Compras de mercancía</h1>
          <div className="muted">Cada compra a proveedor tiene un número (#). Aquí ves si ya llegó a bodega y cómo se registró. Toca el número para ver qué llegó, talla por talla.</div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="kpi-row">
          <div className="kpi">
            <div className="label">Por registrar</div>
            <div className="value" style={{ color: abiertas.length ? "var(--alarm)" : "var(--calm)" }}>{num(abiertas.length)}</div>
            <div className="sub">{abiertas.length ? `${mxn(montoAbiertas)} en compras${atrasadas.length ? ` · ${num(atrasadas.length)} con 3+ días` : ""}` : "todo registrado"}</div>
          </div>
          <div className="kpi">
            <div className="label">Piezas registradas a mano</div>
            <div className="value">{num(pzMano)}</div>
            <div className="sub">al llegar, en la página de la compra</div>
          </div>
          <div className="kpi">
            <div className="label">Piezas que encontró el supervisor</div>
            <div className="value">{num(pzFull + pzConteo)}</div>
            <div className="sub">{num(pzFull)} ya en Full · {num(pzConteo)} en conteos</div>
          </div>
        </div>
      </div>

      <Pestanas pestanas={[
        { clave: "por-registrar", titulo: "Por registrar", cuenta: abiertas.length, alerta: atrasadas.length > 0, contenido: (
          <div className="card tight">
            <Tabla filas={abiertas} vacio="Todas las compras ya tienen su llegada registrada." />
            {abiertas.some((c) => c.nota) && (
              <div style={{ padding: "4px 16px 14px" }}>
                {abiertas.filter((c) => c.nota).map((c) => (
                  <p key={c.id} className="muted" style={{ margin: "6px 0 0" }}><b>#{c.id}:</b> {c.nota}</p>
                ))}
              </div>
            )}
          </div>
        ) },
        { clave: "todas", titulo: "Todas", cuenta: compras.length, contenido: (
          <div className="card tight"><Tabla filas={compras} vacio="Todavía no hay compras registradas." /></div>
        ) },
      ]} />

      <div className="card" style={{ marginTop: 14 }}>
        <h2>Cómo leer “Cómo se registró”</h2>
        <ul style={{ margin: "6px 0 0", paddingLeft: 18, lineHeight: 1.7 }}>
          <li><span className="tag ok">A mano</span> alguien del equipo escribió las piezas por talla en la página de la compra cuando llegaron.</li>
          <li><span className="tag warn">Supervisor, por Full</span> las piezas se mandaron directo a Full sin registrarse en bodega. El supervisor las encontró en los envíos a Full y las anotó en la compra; tu stock no cambia.</li>
          <li><span className="tag warn">Supervisor, por conteo</span> las piezas salieron de más en el conteo de bodega sin registrarse como entrada. El supervisor las ligó a la compra; ya estaban en tu stock.</li>
          <li><b>Falta por aparecer</b>: gramos de la compra que todavía no salen ni en bodega, ni en Full, ni en un conteo (aproximado). Si la compra ya llegó, está en bodega sin registrar: regístrala en la página de la compra.</li>
        </ul>
      </div>
    </>
  );
}
