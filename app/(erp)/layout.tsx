import { Suspense, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "@/app/login/actions";
import { Nav } from "@/components/Nav";
import { MenuLateral } from "@/components/MenuLateral";
import { Logo } from "@/components/Logo";
import { AvisoError } from "@/components/AvisoError";
import { BotonEnviar } from "@/components/BotonEnviar";

export default async function ErpLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const email = (data?.claims?.email as string | undefined) ?? "";
  return (
    <MenuLateral
      marca={<Logo width={92} />}
      lateral={
        <>
          <div className="brand"><Logo width={160} /><small>ERP · JOYAS CDMX</small></div>
          <Nav />
          <div className="spacer" />
          <div className="user">{email}</div>
          <form action={signOut}><BotonEnviar className="" pendiente="Saliendo…" confirmar="¿Cerrar sesión en este teléfono?">Salir</BotonEnviar></form>
        </>
      }
    >
      <Suspense fallback={null}><AvisoError /></Suspense>
      {children}
    </MenuLateral>
  );
}
