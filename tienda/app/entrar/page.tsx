import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Entrar from "@/components/Entrar";
import { llamar } from "@/lib/api";
import { sesion } from "@/lib/sesion";
import { config } from "@/lib/sitio";

export const metadata: Metadata = { title: "Entrar", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Solo rutas internas (evita redirecciones a otros sitios). */
const destino = (v: string | undefined) => (v && /^\/(?!\/)[\w\-/?=&.%]*$/.test(v) ? v : "/cuenta");

export default async function PaginaEntrar({ searchParams }: { searchParams: Promise<{ volver?: string }> }) {
  const volver = destino((await searchParams).volver);
  const s = await sesion();
  // Si ya tiene una sesión válida, directo a donde iba (una cookie vencida no cuenta).
  if (s && (await llamar("cuenta", { sesion: s }).catch(() => null))) redirect(volver);
  const cfg = await config();
  return (
    <div className="contenedor pagina" style={{ maxWidth: 520 }}>
      <h1>Entra a tu cuenta</h1>
      {cfg.cuentas ? (
        <>
          <p className="suave">Sin contraseñas: te mandamos un código a tu correo. Con tu cuenta guardas tus direcciones y ves todos tus pedidos.</p>
          <Entrar volver={volver} />
        </>
      ) : (
        <div className="aviso info">
          <p>Muy pronto podrás entrar a tu cuenta. Mientras tanto puedes comprar como invitado: te mandamos todo a tu correo.</p>
        </div>
      )}
    </div>
  );
}
