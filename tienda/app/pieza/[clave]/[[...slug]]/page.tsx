import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import Ficha from "@/components/Ficha";
import Tarjeta from "@/components/Tarjeta";
import { descripcion, resumen, tienda, type Disp, type Producto } from "@/lib/catalogo";
import { categoria } from "@/lib/categorias";
import { pesos, vendidas, whatsappUrl } from "@/lib/formato";
import { NOMBRE, urlSitio } from "@/lib/sitio";

export const revalidate = 300;

type Params = { params: Promise<{ clave: string; slug?: string[] }> };

/** Todas las piezas se generan al publicar; las nuevas, la primera vez que alguien las abre. */
export async function generateStaticParams() {
  try {
    return (await tienda()).productos.map((p) => ({ clave: p.clave, slug: [p.slug] }));
  } catch {
    return [];
  }
}

async function buscar(clave: string): Promise<Producto | null> {
  return (await tienda()).porClave.get(clave) ?? null;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { clave } = await params;
  const [p, t] = await Promise.all([buscar(clave).catch(() => null), tienda().catch(() => null)]);
  if (!p || !t) return { title: "Pieza no encontrada", robots: { index: false } };
  const desc = `${p.nombre}. ${p.variosPrecios ? "Desde " : ""}${pesos(p.desde)} MXN, ${t.config.descuento_pct}% menos que en Mercado Libre. Paga con tarjeta, Apple Pay o Mercado Pago y recíbela en todo México.`;
  return {
    title: p.nombre,
    description: desc,
    alternates: { canonical: p.url },
    openGraph: {
      type: "website",
      title: p.nombre,
      description: desc,
      url: p.url,
      images: p.fotos[0] ? [{ url: p.fotos[0].grande, width: 1200, height: 1200, alt: p.nombre }] : undefined,
    },
    twitter: { card: "summary_large_image" },
  };
}

// Tallas de anillo en México (iguales a las de EE. UU.): diámetro interior en milímetros.
const TALLAS: [number, number][] = [
  [4, 14.9], [4.5, 15.3], [5, 15.7], [5.5, 16.1], [6, 16.5], [6.5, 16.9], [7, 17.3], [7.5, 17.7], [8, 18.1],
  [8.5, 18.5], [9, 18.9], [9.5, 19.4], [10, 19.8], [10.5, 20.2], [11, 20.6], [11.5, 21.0], [12, 21.4], [12.5, 21.8],
];

const DISPONIBILIDAD: Record<Disp, string> = {
  inmediata: "https://schema.org/InStock",
  fabricacion: "https://schema.org/MadeToOrder",
  sobre_pedido: "https://schema.org/MadeToOrder",
  agotado: "https://schema.org/OutOfStock",
};
const ORDEN: Disp[] = ["inmediata", "fabricacion", "sobre_pedido", "agotado"];

function datosEstructurados(p: Producto, desc: string | null, cat: string | undefined) {
  const base = urlSitio();
  const pool = p.opciones.filter((o) => o.disp !== "agotado");
  const precios = (pool.length ? pool : p.opciones).map((o) => o.precio);
  const mejor = ORDEN.find((d) => p.opciones.some((o) => o.disp === d)) ?? "agotado";
  const comun = {
    priceCurrency: "MXN",
    availability: DISPONIBILIDAD[mejor],
    itemCondition: "https://schema.org/NewCondition",
    url: `${base}${p.url}`,
    seller: { "@type": "Organization", name: NOMBRE },
  };
  return [
    {
      "@context": "https://schema.org",
      "@type": "Product",
      name: p.nombre,
      image: p.fotos.slice(0, 6).map((f) => f.grande),
      description: (desc || p.nombre).slice(0, 4000),
      sku: p.clave,
      brand: { "@type": "Brand", name: "ZAHAV" },
      category: cat,
      offers:
        new Set(precios).size > 1
          ? { "@type": "AggregateOffer", lowPrice: Math.min(...precios), highPrice: Math.max(...precios), offerCount: precios.length, ...comun }
          : { "@type": "Offer", price: precios[0], ...comun },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Inicio", item: `${base}/` },
        { "@type": "ListItem", position: 2, name: "Joyas", item: `${base}/joyas` },
        ...(cat ? [{ "@type": "ListItem", position: 3, name: cat, item: `${base}/joyas/${p.categoria}` }] : []),
        { "@type": "ListItem", position: cat ? 4 : 3, name: p.nombre, item: `${base}${p.url}` },
      ],
    },
  ];
}

export default async function Pieza({ params }: Params) {
  const { clave, slug } = await params;
  const t = await tienda();
  const p = t.porClave.get(clave);
  if (!p) notFound();
  if (slug?.length !== 1 || slug[0] !== p.slug) permanentRedirect(p.url);

  const cfg = t.config;
  const desc = await descripcion(p);
  const cat = categoria(p.categoria);
  const anillo = p.categoria === "anillos" || p.categoria === "argollas";
  const relacionadas = t.productos.filter((x) => x.categoria === p.categoria && x.clave !== p.clave && x.disponible && x.fotos.length).slice(0, 4);
  const vend = vendidas(p.vendidos);
  const wa = whatsappUrl(cfg.negocio?.whatsapp, `Hola, tengo una pregunta sobre: ${p.nombre}`);
  const ld = datosEstructurados(p, desc, cat?.nombre);

  return (
    <div className="contenedor">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <nav className="migas" aria-label="Ruta">
        <Link href="/">Inicio</Link>
        <span aria-hidden>/</span>
        <Link href="/joyas">Joyas</Link>
        {cat && (
          <>
            <span aria-hidden>/</span>
            <Link href={`/joyas/${cat.id}`}>{cat.nombre}</Link>
          </>
        )}
      </nav>

      <Ficha
        p={{
          nombre: p.nombre,
          url: p.url,
          fotos: p.fotos,
          opciones: p.opciones,
          modo: p.modo,
          ejes: p.ejes,
          desde: p.desde,
          desdeML: p.desdeML,
          variosPrecios: p.variosPrecios,
        }}
        cfg={{
          inmediata_dias: cfg.inmediata_dias,
          sobre_pedido_dias: cfg.sobre_pedido_dias,
          cuotas_max: cfg.cuotas_max,
          descuento_pct: cfg.descuento_pct,
          whatsapp: cfg.negocio?.whatsapp ?? null,
        }}
        guia={anillo}
        arriba={
          <>
            <h1>{p.nombre}</h1>
            {(vend || p.etiquetas.length > 0) && (
              <div className="vendidas">
                {[...p.etiquetas, vend && `${vend} en Mercado Libre`].filter(Boolean).join(" · ")}
              </div>
            )}
          </>
        }
      >
        <div className="detalles" style={{ marginTop: 28 }}>
          {desc && (
            <details open>
              <summary>Descripción</summary>
              <div className="cuerpo descripcion">{desc}</div>
            </details>
          )}
          {(p.atributos.length > 0 || p.garantia) && (
            <details open={!desc}>
              <summary>Características</summary>
              <div className="cuerpo">
                <table className="tabla-specs">
                  <tbody>
                    {p.atributos.map((a) => (
                      <tr key={a.n}>
                        <th scope="row">{a.n}</th>
                        <td>{a.v}</td>
                      </tr>
                    ))}
                    {p.garantia && (
                      <tr>
                        <th scope="row">Garantía</th>
                        <td>{p.garantia}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          {anillo && (
            <details id="tallas">
              <summary>Guía de tallas</summary>
              <div className="cuerpo">
                <p>
                  Mide por dentro un anillo que te quede bien (de lado a lado, sin contar el metal) y busca la medida más cercana. Si quedas
                  entre dos tallas, elige la mayor. {wa ? "¿Dudas? Escríbenos y te ayudamos a encontrar tu talla." : ""}
                </p>
                <table className="tabla-tallas">
                  <thead>
                    <tr>
                      <th scope="col">Talla</th>
                      <th scope="col">Diámetro interior</th>
                      <th scope="col">Contorno del dedo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {TALLAS.map(([talla, mm]) => (
                      <tr key={talla}>
                        <td>{talla}</td>
                        <td>{mm.toFixed(1)} mm</td>
                        <td>{(mm * Math.PI).toFixed(1)} mm</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          <details>
            <summary>Envío y entrega</summary>
            <div className="cuerpo">
              <p>
                Envío gratis en compras desde {pesos(cfg.envio_gratis_desde)}; en compras menores cuesta {pesos(cfg.envio_costo)} a cualquier
                parte de México. Las piezas con envío inmediato salen en {cfg.inmediata_dias}; las que son sobre pedido tardan{" "}
                {cfg.sobre_pedido_dias}.
              </p>
              <p>En cuanto sale tu pedido te mandamos por correo el número de guía para que lo sigas.</p>
            </div>
          </details>
          <details>
            <summary>Pago seguro</summary>
            <div className="cuerpo">
              <p>
                Pagas en Mercado Pago con tarjeta de crédito o débito, Apple Pay o tu saldo de Mercado Pago
                {cfg.cuotas_max > 1 ? `, y puedes pagar hasta en ${cfg.cuotas_max} meses con tarjeta de crédito` : ""}. Nosotros nunca vemos
                los datos de tu tarjeta.
              </p>
            </div>
          </details>
          <details>
            <summary>Cambios y garantía</summary>
            <div className="cuerpo">
              <p>
                {p.garantia ? `Esta pieza tiene ${p.garantia} de garantía del vendedor. ` : ""}Si algo no está bien con tu pedido, escríbenos y
                lo resolvemos. Lee nuestra{" "}
                <Link href="/terminos#cambios" className="enlace">
                  política de cambios y devoluciones
                </Link>
                .
              </p>
            </div>
          </details>
        </div>
        {wa && (
          <p className="chico suave" style={{ marginTop: 16 }}>
            ¿Tienes alguna duda?{" "}
            <a className="enlace" href={wa} target="_blank" rel="noopener noreferrer">
              Pregúntanos por WhatsApp
            </a>
          </p>
        )}
      </Ficha>

      {relacionadas.length > 0 && (
        <section className="seccion" style={{ marginTop: 32 }}>
          <div className="titulo">
            <div>
              <p className="rotulo">{cat?.nombre ?? "Más joyas"}</p>
              <h2>También te puede gustar</h2>
            </div>
            {cat && (
              <Link href={`/joyas/${cat.id}`} className="enlace">
                Ver todas
              </Link>
            )}
          </div>
          <div className="rejilla-productos">
            {relacionadas.map((x) => (
              <Tarjeta key={x.clave} p={resumen(x)} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
