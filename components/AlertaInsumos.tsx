import Link from "next/link";
import { num } from "@/lib/format";
import { leer } from "@/lib/cache";
import { createClient } from "@/lib/supabase/server";
import { panelResumen, parte } from "@/lib/panel-inicio";

type Fila = { nombre: string; existencia: number; minimo: number };

/** Aviso en el Resumen cuando una caja o estuche llegó a su mínimo. */
export async function AlertaInsumos() {
  let { data, error } = await parte(panelResumen(), "insumos", (sb) => sb.rpc("insumos_resumen_v2"));
  if (error) ({ data } = await leer((await createClient()).rpc("insumos_resumen")));
  const bajos = ((data ?? []) as Fila[]).filter((i) => Number(i.existencia) <= Number(i.minimo));
  if (!bajos.length) return null;
  return (
    <p className="notice" style={{ background: "var(--alarm-bg)", color: "var(--alarm)", marginBottom: 14 }}>
      📦 Pedir más empaque: {bajos.map((i) => `${i.nombre} (quedan ${num(i.existencia)})`).join(", ")}. <Link href="/insumos">Ver insumos</Link>
    </p>
  );
}
