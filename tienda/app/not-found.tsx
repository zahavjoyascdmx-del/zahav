import Link from "next/link";

export default function NoEncontrada() {
  return (
    <div className="contenedor pagina centro" style={{ maxWidth: 640, padding: "70px 20px" }}>
      <p className="rotulo">Error 404</p>
      <h1>No encontramos esta página</h1>
      <p className="suave">Puede que la pieza ya no esté a la venta o que el enlace tenga un error.</p>
      <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap", marginTop: 20 }}>
        <Link href="/joyas" className="boton">
          Ver todas las joyas
        </Link>
        <Link href="/" className="boton claro">
          Ir al inicio
        </Link>
      </div>
    </div>
  );
}
