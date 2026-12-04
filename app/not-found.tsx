import Link from "next/link";

export default function NoEncontrado() {
  return (
    <main style={{ maxWidth: 520, margin: "60px auto", padding: 24, textAlign: "center" }}>
      <h1>No encontré esta página</h1>
      <p className="muted">Puede que el enlace esté mal o que ese registro ya se haya borrado.</p>
      <Link className="btn" href="/">Ir al Resumen</Link>
    </main>
  );
}
