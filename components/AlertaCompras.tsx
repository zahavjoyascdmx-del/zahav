import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fechaCorta, mxn } from "@/lib/format";
import { leer } from "@/lib/cache";

type Fila = { id: number; proveedor: string; fecha: string; monto: number; gramos: number | null; kilates: string | null; forma_pago: string | null; dias: number; concepto: string | null };

/** Compras a proveedor (pagadas o a crédito) que llevan más de 2 días sin ninguna entrada a bodega. */
export async function AlertaCompras() {
  const supabase = await createClient();
  const { data } = await leer(supabase.rpc("compras_sin_recibir", { p_dias: 2 }));
  const filas = (data ?? []) as Fila[];
  if (!filas.length) return null;
  const total = filas.reduce((a, f) => a + Number(f.monto), 0);
  return (
    <div className="error" style={{ marginBottom: 14 }}>
      <b>⚠ {filas.length === 1 ? "1 compra" : `${filas.length} compras`} a proveedor sin entrada a bodega ({mxn(total)}).</b>{" "}
      Mientras no se registre su llegada, el stock, el pedido sugerido y el cierre salen mal.
      <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
        {filas.map((f) => (
          <li key={f.id}>
            Compra #{f.id} · {f.proveedor} · {fechaCorta(f.fecha)} · {mxn(f.monto)}{f.gramos ? ` · ${f.gramos} g` : ""}{f.kilates ? ` ${f.kilates}` : ""} · hace {f.dias} días{" "}
            <Link href={`/gastos/compra/${f.id}`} style={{ textDecoration: "underline", fontWeight: 600 }}>Registrar llegada</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
