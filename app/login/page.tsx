import { signIn } from "./actions";
import { BotonEnviar } from "@/components/BotonEnviar";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; next?: string; sesion?: string }> }) {
  const { error, next, sesion } = await searchParams;
  return (
    <main className="login">
      <div className="card">
        <h1>ZAHAV</h1>
        <p className="muted" style={{ marginTop: 0 }}>ERP · inventario y ventas</p>
        {sesion && !error && <p className="notice">Tu sesión se venció. Entra otra vez y te regreso a donde estabas; vuelve a guardar lo que estabas capturando.</p>}
        {error && <p className="error">Correo o contraseña incorrectos.</p>}
        <form action={signIn} className="form">
          <input type="hidden" name="next" value={next ?? "/"} />
          <input name="email" type="email" placeholder="Correo" autoComplete="email" required />
          <input name="password" type="password" placeholder="Contraseña" autoComplete="current-password" required />
          <BotonEnviar pendiente="Entrando…">Entrar</BotonEnviar>
        </form>
      </div>
    </main>
  );
}
