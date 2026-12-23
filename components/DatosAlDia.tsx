import Link from "next/link";
import { panelResumen, parte } from "@/lib/panel-inicio";
import { fechaHora } from "@/lib/format";
import { RefrescarAlVolver } from "@/components/RefrescarAlVolver";

type Fila = { tipo: string; fecha: string | null; limiteHoras: number; nota?: string; forzarRojo?: boolean };

/** Hace cuánto (texto corto en español). */
function hace(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}

/**
 * Indicador por tipo de dato: la hora del último dato real traído de Mercado Libre de cada cosa,
 * en rojo si ya pasó más tiempo del normal (la corrida de cada hora puede fallar en una parte y no en otra).
 */
export async function DatosAlDia() {
  // Todo sale de la consulta del Resumen (ver lib/panel-inicio.ts); cada dato tiene su consulta de respaldo.
  const panel = panelResumen();
  type Fecha = { synced_at?: string; finished_at?: string } | null;
  const ultimo = (clave: string, tabla: string) => parte<Fecha>(panel, clave, (sb) => sb.from(tabla).select("synced_at").order("synced_at", { ascending: false }).limit(1).maybeSingle());
  const hoy = new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 10);
  const mesAnterior = new Date(Date.UTC(Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7)) - 2, 1)).toISOString().slice(0, 10);
  const [ordenes, stock, opsOk, opsUlt, pend, reclamos, ads, fact, factAnt, excl] = await Promise.all([
    ultimo("ult_ordenes", "meli_orders"),
    // La foto de stock no guarda hora: se toma la última corrida que sí la trajo.
    parte<Fecha>(panel, "ult_stock", (sb) => sb.from("sync_runs").select("finished_at").not("stats->stock", "is", null).neq("stats->>stock", "0").order("id", { ascending: false }).limit(1).maybeSingle()),
    // Operaciones: la última corrida que pudo consultar todos los inventarios (sin pendientes por el límite de ML).
    parte<Fecha>(panel, "ult_ops_ok", (sb) => sb.from("sync_runs").select("finished_at").eq("stats->>operations_pendientes", "0").order("id", { ascending: false }).limit(1).maybeSingle()),
    ultimo("ult_ops", "meli_stock_operations"),
    parte<{ value: unknown } | null>(panel, "ops_pend", (sb) => sb.from("settings").select("value").eq("key", "full_ops_pendientes").maybeSingle()),
    parte<Fecha>(panel, "ult_reclamos", (sb) => sb.from("sync_runs").select("finished_at").like("kind", "claims_%").not("stats->reclamos_sincronizados", "is", null).order("id", { ascending: false }).limit(1).maybeSingle()),
    ultimo("ult_ads", "meli_ads_daily"),
    ultimo("ult_fact", "meli_billing_periods"),
    // Mes que se está cerrando: los primeros 10 días del mes, el anterior todavía recibe cargos.
    parte<{ synced_at: string; unpaid_amount: number } | null>(panel, "fact_anterior", (sb) => sb.from("meli_billing_periods").select("synced_at,unpaid_amount").eq("period_key", mesAnterior).maybeSingle()),
    parte<{ value: unknown } | null>(panel, "ops_excluidos", (sb) => sb.from("settings").select("value").eq("key", "full_ops_excluidos").maybeSingle()),
  ]);
  const excluidos = ((excl.data?.value as { inventory_id?: string }[] | null) ?? []).map((x) => x.inventory_id ?? String(x));
  const nPend = Object.keys((pend.data?.value as Record<string, string>) ?? {}).filter((k) => !excluidos.includes(k)).length;
  const cerrando = Number(hoy.slice(8, 10)) <= 10;
  // El mes anterior se da por cerrado si su factura ya no tiene saldo y se sincronizó después del día 5.
  const antCerrado = !!factAnt.data && Number(factAnt.data.unpaid_amount) === 0 && String(factAnt.data.synced_at).slice(0, 10) > hoy.slice(0, 8) + "05";
  const factFecha = cerrando && !antCerrado ? (factAnt.data?.synced_at ?? null) : (fact.data?.synced_at ?? null);
  const opsFecha = [opsOk.data?.finished_at, opsUlt.data?.synced_at].filter(Boolean).sort().pop() ?? null;

  const filas: Fila[] = [
    // Cada hora se vuelven a traer las órdenes (y sus pagos nuevos) de los últimos 60 días.
    { tipo: "Órdenes y pagos", fecha: ordenes.data?.synced_at ?? null, limiteHoras: 2 },
    { tipo: "Stock en Full", fecha: stock.data?.finished_at ?? null, limiteHoras: 2 },
    {
      tipo: "Envíos a Full", fecha: opsFecha, limiteHoras: 6, forzarRojo: nPend > 0,
      nota: [nPend ? `${nPend} sin consultar todavía (ML limita las consultas)` : "", excluidos.length ? `apartado para reclamar a ML: ${excluidos.join(", ")}` : ""].filter(Boolean).join(" · ") || undefined,
    },
    { tipo: "Reclamos", fecha: reclamos.data?.finished_at ?? null, limiteHoras: 2 },
    { tipo: "Publicidad", fecha: ads.data?.synced_at ?? null, limiteHoras: 3 },
    {
      tipo: "Facturación ML", fecha: factFecha, limiteHoras: 50,
      nota: cerrando && !antCerrado ? `cerrando ${mesAnterior.slice(0, 7)}` : undefined,
    },
  ];
  const atrasado = (f: Fila) => !!f.forzarRojo || !f.fecha || Date.now() - new Date(f.fecha).getTime() > f.limiteHoras * 3600_000;
  const malos = filas.filter(atrasado);

  return (
    <details className="datos-al-dia" style={{ marginTop: 4 }}>
      <RefrescarAlVolver />
      <summary className="muted" style={{ cursor: "pointer" }}>
        {malos.length ? (
          <span style={{ color: "var(--alarm)", fontWeight: 600 }}>
            ⚠ Atrasado: {malos.map((m) => m.tipo).join(", ")}
          </span>
        ) : (
          <span>✓ Datos de Mercado Libre al día</span>
        )}{" "}
        · ver detalle
      </summary>
      <div className="chips" style={{ marginTop: 8 }}>
        {filas.map((f) => {
          const mal = atrasado(f);
          return (
            <span
              key={f.tipo}
              className="chip"
              title={f.fecha ? fechaHora(f.fecha) : "sin datos"}
              style={mal ? { borderColor: "var(--alarm)", color: "var(--alarm)", background: "var(--alarm-bg)" } : undefined}
            >
              <b>{f.tipo}</b> {f.fecha ? hace(f.fecha) : "sin datos"}
              {f.nota ? <span style={{ fontSize: 12 }}> · {f.nota}</span> : null}
            </span>
          );
        })}
      </div>
      <div className="muted" style={{ marginTop: 6, fontSize: 12 }}>
        En rojo: pasó más tiempo del normal desde el último dato. <Link href="/sync">Ver corridas</Link>
      </div>
    </details>
  );
}
