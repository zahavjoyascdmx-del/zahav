import { createClient } from "@/lib/supabase/server";
import type { TCliente, TResumen } from "@/lib/tienda";
import Tienda, { VISTAS, type Vista } from "./Vista";

export const dynamic = "force-dynamic";

export default async function TiendaPage({ searchParams }: { searchParams: Promise<{ ver?: string; filtro?: string }> }) {
  const sp = await searchParams;
  const ver: Vista = VISTAS.some(([v]) => v === sp.ver) ? (sp.ver as Vista) : "pedidos";
  const supabase = await createClient();
  const [{ data, error }, clientes] = await Promise.all([
    supabase.rpc("tienda_admin_resumen"),
    ver === "clientes" ? supabase.rpc("tienda_admin_clientes") : Promise.resolve(null),
  ]);
  if (error || !data) {
    return (
      <>
        <div className="page-head">
          <div>
            <h1>Tienda en línea</h1>
          </div>
        </div>
        <p className="error">No se pudo leer la tienda: {error?.message ?? "sin datos"}</p>
      </>
    );
  }
  return (
    <Tienda
      r={data as TResumen}
      ver={ver}
      filtro={sp.filtro}
      clientes={clientes ? { lista: (clientes.data ?? []) as TCliente[], error: clientes.error?.message ?? null } : null}
    />
  );
}

