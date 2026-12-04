import type { SupabaseClient } from "@supabase/supabase-js";
import type { Atajo } from "@/components/FormGasto";

/** Datos para el "+ Gasto": atajos (frecuentes de 120 días + los de cada mes), última categoría y último método. */
export async function datosFormGasto(supabase: SupabaseClient, hoy: string) {
  const desde = new Date(hoy + "T12:00:00");
  desde.setDate(desde.getDate() - 120);
  const [recientes, recurrentes] = await Promise.all([
    supabase.from("gastos_mensuales").select("concepto,categoria,metodo,created_at").gte("fecha", desde.toISOString().slice(0, 10)).order("created_at", { ascending: false }).limit(300),
    supabase.from("gastos_recurrentes").select("concepto,categoria,monto").eq("activo", true),
  ]);
  const filas = (recientes.data ?? []) as { concepto: string; categoria: string; metodo: string | null }[];
  const cuenta = new Map<string, { n: number; categoria: string }>();
  for (const g of filas) {
    if (["intereses", "contabilidad"].includes(g.categoria)) continue;
    const c = cuenta.get(g.concepto) ?? { n: 0, categoria: g.categoria };
    c.n += 1;
    cuenta.set(g.concepto, c);
  }
  const atajos: Atajo[] = [
    ...((recurrentes.data ?? []) as Atajo[]).filter((r) => !["intereses", "contabilidad"].includes(r.categoria)),
    ...[...cuenta.entries()].sort((a, b) => b[1].n - a[1].n).map(([concepto, c]) => ({ concepto, categoria: c.categoria })),
  ].filter((a, i, arr) => arr.findIndex((x) => x.concepto === a.concepto) === i);
  const ultima = filas.find((g) => !["intereses", "contabilidad", "empaque"].includes(g.categoria));
  return { atajos, ultimaCategoria: ultima?.categoria ?? "otro", ultimoMetodo: filas.find((g) => g.metodo)?.metodo ?? "transferencia" };
}
