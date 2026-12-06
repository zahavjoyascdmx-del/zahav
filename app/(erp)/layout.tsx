import { Suspense, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "@/app/login/actions";
import { Nav, NavCelular } from "@/components/Nav";
import { Logo } from "@/components/Logo";
import { AvisoError } from "@/components/AvisoError";
import { BotonEnviar } from "@/components/BotonEnviar";

export default async function ErpLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const email = (data?.claims?.email as string | undefined) ?? "";
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><Logo width={160} light /><small>ERP · JOYAS CDMX</small></div>
        <Nav />
        <div className="spacer" />
        <div className="user">{email}</div>
        <form action={signOut}><BotonEnviar className="" pendiente="Saliendo…" confirmar="¿Cerrar sesión en este teléfono?">Salir</BotonEnviar></form>
      </aside>
      <div className="content">
        <header className="topbar">
          <div className="topbar-row">
            <Logo width={110} />
            <form action={signOut}><BotonEnviar className="chip" pendiente="Saliendo…" confirmar="¿Cerrar sesión en este teléfono?">Salir</BotonEnviar></form>
          </div>
          <NavCelular />
        </header>
        <main className="main"><Suspense fallback={null}><AvisoError /></Suspense>{children}</main>
      </div>
    </div>
  );
}
