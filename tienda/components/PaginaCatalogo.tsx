import Link from "next/link";
import { resumen, tienda } from "@/lib/catalogo";
import { CATEGORIAS, type CategoriaId } from "@/lib/categorias";
import Catalogo from "./Catalogo";

const ORDEN_FILTROS = ["Oro 10k", "Oro 14k", "Oro 18k", "Diamante natural", "Moissanita", "Plata", "Zirconia"];

export default async function PaginaCatalogo({ cat }: { cat: CategoriaId | null }) {
  const t = await tienda();
  const productos = t.productos.filter((p) => !cat || p.categoria === cat);
  const presentes = new Set(t.productos.map((p) => p.categoria));
  const etiquetas = new Set(productos.flatMap((p) => p.etiquetas));
  const filtros = ORDEN_FILTROS.filter((f) => etiquetas.has(f));
  const info = cat ? CATEGORIAS.find((c) => c.id === cat) : null;
  return (
    <div className="contenedor">
      <div className="cabeza-catalogo">
        <nav className="migas" aria-label="Ruta">
          <Link href="/">Inicio</Link>
          <span aria-hidden>/</span>
          {info ? (
            <>
              <Link href="/joyas">Joyas</Link>
              <span aria-hidden>/</span>
              <span>{info.nombre}</span>
            </>
          ) : (
            <span>Joyas</span>
          )}
        </nav>
        <h1>{info ? info.nombre : "Todas las joyas"}</h1>
        <p>
          {info
            ? info.texto
            : "Anillos de compromiso, argollas de matrimonio, aretes, collares y pulseras. Todas con el mismo precio de Mercado Libre menos tu descuento."}{" "}
          <span className="suave">
            {productos.length} pieza{productos.length === 1 ? "" : "s"}.
          </span>
        </p>
        <div className="chips" role="navigation" aria-label="Categorías">
          <Link href="/joyas" className="chip" aria-current={!cat ? "page" : undefined}>
            Todas
          </Link>
          {CATEGORIAS.filter((c) => presentes.has(c.id)).map((c) => (
            <Link key={c.id} href={`/joyas/${c.id}`} className="chip" aria-current={cat === c.id ? "page" : undefined}>
              {c.corto}
            </Link>
          ))}
        </div>
      </div>
      <Catalogo productos={productos.map(resumen)} filtros={filtros} />
    </div>
  );
}
