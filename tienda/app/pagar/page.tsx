import type { Metadata } from "next";
import Pagar from "@/components/Pagar";
import { llamar } from "@/lib/api";
import { sesion } from "@/lib/sesion";
import { config } from "@/lib/sitio";
import type { Cuenta } from "@/lib/tipos";

export const metadata: Metadata = { title: "Pagar", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function PaginaPagar() {
  const [cfg, s] = await Promise.all([config(), sesion()]);
  const cuenta = s ? await llamar<Cuenta | null>("cuenta", { sesion: s }).catch(() => null) : null;
  return (
    <div className="contenedor pagina">
      <h1>Pagar</h1>
      <Pagar
        cfg={{
          envio_gratis_desde: cfg.envio_gratis_desde,
          envio_costo: cfg.envio_costo,
          cuotas_max: cfg.cuotas_max,
          pagos: cfg.pagos,
          cuentas: cfg.cuentas,
          whatsapp: cfg.negocio?.whatsapp ?? null,
        }}
        cuenta={
          cuenta?.cliente
            ? {
                email: cuenta.cliente.email,
                nombre: cuenta.cliente.nombre,
                telefono: cuenta.cliente.telefono,
                direcciones: Array.isArray(cuenta.direcciones) ? cuenta.direcciones : [],
              }
            : null
        }
      />
    </div>
  );
}
