import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { num } from "@/lib/format";
import { leer } from "@/lib/cache";

type Fila = { nombre: string; existencia: number; minimo: number };

/** Aviso en el Resumen cuando una caja o estuche llegó a su mínimo. */
export async function AlertaInsumos() {
  const supabase = await createClient();
  let { data, error } = await leer(supabase.rpc("insumos_resumen_v2"));
  if (error) ({ data } = await leer(supabase.rpc("insumos_resumen")));
  const bajos = ((data ?? []) as Fila[]).filter((i) => Number(i.existencia) <= Number(i.minimo));
  if (!bajos.length) return null;
  return (
    <p className="notice" style={{ background: "var(--alarm-bg)", color: "var(--alarm)", marginBottom: 14 }}>
      📦 Pedir más empaque: {bajos.map((i) => `${i.nombre} (quedan ${num(i.existencia)})`).join(", ")}. <Link href="/insumos">Ver insumos</Link>
    </p>
  );
}
