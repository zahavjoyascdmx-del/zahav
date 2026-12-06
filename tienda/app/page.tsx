import Link from "next/link";
import { IconoDiamante, IconoEnvio, IconoEscudo, IconoEtiqueta } from "@/components/Iconos";
import Preguntas, { preguntas } from "@/components/Preguntas";
import Tarjeta from "@/components/Tarjeta";
import { resumen, tienda } from "@/lib/catalogo";
import { CATEGORIAS } from "@/lib/categorias";
import { pesos } from "@/lib/formato";
import { NOMBRE, urlSitio } from "@/lib/sitio";

export const revalidate = 300;

export default async function Inicio() {
  const t = await tienda();
  const cfg = t.config;
  const disponibles = t.productos.filter((p) => p.disponible && p.fotos.length);
  const collage = disponibles.slice(0, 4);
  const masVendidas = disponibles.slice(0, 8);
  const anillos = disponibles.filter((p) => p.categoria === "anillos" && !masVendidas.includes(p)).slice(0, 4);
  const cats = CATEGORIAS.map((c) => ({ ...c, foto: disponibles.find((p) => p.categoria === c.id)?.fotos[0]?.chica })).filter((c) => c.foto);

  const ld = [
    {
      "@context": "https://schema.org",
      "@type": "JewelryStore",
      name: NOMBRE,
      url: urlSitio(),
      logo: `${urlSitio()}/logo.png`,
      address: cfg.negocio?.ciudad ? { "@type": "PostalAddress", addressLocality: cfg.negocio.ciudad, addressCountry: "MX" } : undefined,
      currenciesAccepted: "MXN",
      paymentAccepted: "Tarjeta de crédito, tarjeta de débito, Apple Pay, Mercado Pago",
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: preguntas(cfg).map((x) => ({ "@type": "Question", name: x.p, acceptedAnswer: { "@type": "Answer", text: x.r } })),
    },
  ];

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, "\\u003c") }} />
      <section className="portada">
        <div className="contenedor rejilla">
          <div>
            <p className="rotulo">Joyería fina · {cfg.negocio?.ciudad || "México"}</p>
            <h1>Oro, diamante natural y moissanita para tus momentos importantes</h1>
            <p className="bajada">
              Los mismos anillos, argollas y aretes de nuestra tienda en Mercado Libre, {cfg.descuento_pct}% más baratos. Pago seguro con Mercado
              Pago y envío a todo México.
            </p>
            <div className="botones">
              <Link href="/joyas" className="boton">
                Ver todas las joyas
              </Link>
              <Link href="/joyas/anillos" className="boton claro">
                Anillos de compromiso
              </Link>
            </div>
          </div>
          <div className="collage" aria-hidden="true">
            {collage.map((p, i) => (
              <Link key={p.clave} href={p.url} tabIndex={-1}>
                <img src={p.fotos[0].chica} alt="" width={400} height={400} loading={i < 2 ? "eager" : "lazy"} referrerPolicy="no-referrer" />
              </Link>
            ))}
          </div>
        </div>
      </section>

      <div className="contenedor">
        <div className="confianza">
          <div>
            <IconoEtiqueta />
            <span>
              <strong>{cfg.descuento_pct}% menos que en Mercado Libre</strong>Sobre el precio de hoy, con promociones incluidas.
            </span>
          </div>
          <div>
            <IconoEscudo />
            <span>
              <strong>Pago seguro</strong>Tarjeta de crédito o débito, Apple Pay o Mercado Pago.
            </span>
          </div>
          <div>
            <IconoEnvio />
            <span>
              <strong>Envío a todo México</strong>Gratis desde {pesos(cfg.envio_gratis_desde)}, con guía de rastreo.
            </span>
          </div>
          <div>
            <IconoDiamante />
            <span>
              <strong>Oro 10k y 14k</strong>Diamante natural y moissanita con certificado.
            </span>
          </div>
        </div>
      </div>

      {cats.length > 1 && (
        <section className="seccion">
          <div className="contenedor">
            <div className="titulo">
              <div>
                <p className="rotulo">Colecciones</p>
                <h2>Encuentra tu pieza</h2>
              </div>
            </div>
            <div className="categorias">
              {cats.map((c) => (
                <Link key={c.id} href={`/joyas/${c.id}`}>
                  <div className="img">
                    <img src={c.foto} alt="" width={300} height={300} loading="lazy" referrerPolicy="no-referrer" />
                  </div>
                  <span>{c.corto}</span>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="seccion">
        <div className="contenedor">
          <div className="titulo">
            <div>
              <p className="rotulo">Las favoritas</p>
              <h2>Más vendidas</h2>
            </div>
            <Link href="/joyas" className="enlace">
              Ver todo
            </Link>
          </div>
          <div className="rejilla-productos">
            {masVendidas.map((p) => (
              <Tarjeta key={p.clave} p={resumen(p)} />
            ))}
          </div>
        </div>
      </section>

      {anillos.length > 0 && (
        <section className="seccion">
          <div className="contenedor">
            <div className="titulo">
              <div>
                <p className="rotulo">Para pedir su mano</p>
                <h2>Anillos de compromiso</h2>
              </div>
              <Link href="/joyas/anillos" className="enlace">
                Ver anillos
              </Link>
            </div>
            <div className="rejilla-productos">
              {anillos.map((p) => (
                <Tarjeta key={p.clave} p={resumen(p)} />
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="seccion" id="preguntas">
        <div className="contenedor" style={{ maxWidth: 860 }}>
          <p className="rotulo centro">Dudas</p>
          <h2 className="centro">Preguntas frecuentes</h2>
          <Preguntas cfg={cfg} />
        </div>
      </section>
    </>
  );
}
