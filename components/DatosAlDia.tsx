import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fechaHora } from "@/lib/format";
import { RefrescarAlVolver } from "@/components/RefrescarAlVolver";

type Fila = { tipo: string; fecha: string | null; limiteHoras: number; nota?: string };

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
  const sb = await createClient();
  const ultimo = (tabla: string) => sb.from(tabla).select("synced_at").order("synced_at", { ascending: false }).limit(1).maybeSingle();
  const [ordenes, stock, opsOk, opsUlt, pend, reclamos, ads, fact] = await Promise.all([
    ultimo("meli_orders"),
    // La foto de stock no guarda hora: se toma la última corrida que sí la trajo.
    sb.from("sync_runs").select("finished_at").not("stats->stock", "is", null).neq("stats->>stock", "0").order("id", { ascending: false }).limit(1).maybeSingle(),
    // Operaciones: la última corrida que pudo consultar todos los inventarios (sin pendientes por el límite de ML).
    sb.from("sync_runs").select("finished_at").eq("stats->>operations_pendientes", "0").order("id", { ascending: false }).limit(1).maybeSingle(),
    ultimo("meli_stock_operations"),
    sb.from("settings").select("value").eq("key", "full_ops_pendientes").maybeSingle(),
    sb.from("sync_runs").select("finished_at").like("kind", "claims_%").not("stats->reclamos_sincronizados", "is", null).order("id", { ascending: false }).limit(1).maybeSingle(),
    ultimo("meli_ads_daily"),
    ultimo("meli_billing_periods"),
  ]);
  const nPend = Object.keys((pend.data?.value as Record<string, string>) ?? {}).length;
  const opsFecha = [opsOk.data?.finished_at, opsUlt.data?.synced_at].filter(Boolean).sort().pop() ?? null;

  const filas: Fila[] = [
    // Cada hora se vuelven a traer las órdenes (y sus pagos nuevos) de los últimos 60 días.
    { tipo: "Órdenes y pagos", fecha: ordenes.data?.synced_at ?? null, limiteHoras: 2 },
    { tipo: "Stock en Full", fecha: stock.data?.finished_at ?? null, limiteHoras: 2 },
    { tipo: "Envíos a Full", fecha: opsFecha, limiteHoras: 6, nota: nPend ? `${nPend} por consultar (ML limita las consultas)` : undefined },
    { tipo: "Reclamos", fecha: reclamos.data?.finished_at ?? null, limiteHoras: 2 },
    { tipo: "Publicidad", fecha: ads.data?.synced_at ?? null, limiteHoras: 3 },
    { tipo: "Facturación ML", fecha: fact.data?.synced_at ?? null, limiteHoras: 50 },
  ];
  const atrasado = (f: Fila) => !f.fecha || Date.now() - new Date(f.fecha).getTime() > f.limiteHoras * 3600_000;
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
