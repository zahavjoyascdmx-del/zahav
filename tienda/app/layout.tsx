import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import type { ReactNode } from "react";
import IconoCarrito from "@/components/IconoCarrito";
import { IconoInstagram, IconoPersona, IconoWhatsApp } from "@/components/Iconos";
import MenuMovil from "@/components/MenuMovil";
import { CATEGORIAS } from "@/lib/categorias";
import { instagramUrl, pesos, whatsappUrl } from "@/lib/formato";
import { config, NOMBRE, urlSitio } from "@/lib/sitio";
import "./globals.css";

const serif = localFont({
  src: [
    { path: "./fuentes/cormorant-garamond-latin-500-normal.woff2", weight: "500", style: "normal" },
    { path: "./fuentes/cormorant-garamond-latin-600-normal.woff2", weight: "600", style: "normal" },
    { path: "./fuentes/cormorant-garamond-latin-700-normal.woff2", weight: "700", style: "normal" },
    { path: "./fuentes/cormorant-garamond-latin-500-italic.woff2", weight: "500", style: "italic" },
  ],
  variable: "--serif",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(urlSitio()),
  title: { default: `${NOMBRE} · Joyería fina en oro, diamante y moissanita`, template: `%s · ${NOMBRE}` },
  description:
    "Anillos de compromiso, argollas de matrimonio, aretes y pulseras en oro 10k y 14k, diamante natural y moissanita. 5% más baratos que en Mercado Libre, con envío a todo México.",
  applicationName: NOMBRE,
  icons: {
    icon: [{ url: "/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: { type: "website", locale: "es_MX", siteName: NOMBRE, images: [{ url: "/logo.png", width: 1051, height: 516, alt: NOMBRE }] },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { themeColor: "#faf7f1", width: "device-width", initialScale: 1 };

const MENU = [
  ...CATEGORIAS.filter((c) => c.id !== "otros").map((c) => ({ href: `/joyas/${c.id}`, texto: c.corto })),
  { href: "/joyas", texto: "Todo" },
];

export default async function RootLayout({ children }: { children: ReactNode }) {
  const cfg = await config();
  const wa = whatsappUrl(cfg.negocio?.whatsapp, "Hola, vi la tienda en línea de ZAHAV y tengo una pregunta.");
  const ig = instagramUrl(cfg.negocio?.instagram);
  return (
    <html lang="es-MX" className={serif.variable}>
      <body>
        <div className="anuncio" role="note">
          <span>{cfg.descuento_pct}% menos que en Mercado Libre</span>
          <span>Envío gratis desde {pesos(cfg.envio_gratis_desde)}</span>
          <span>Paga con tarjeta, Apple Pay o Mercado Pago</span>
        </div>
        <header className="cabecera">
          <div className="contenedor fila">
            <MenuMovil enlaces={MENU} />
            <Link href="/" className="marca" aria-label={`${NOMBRE}, inicio`}>
              <img src="/logo.png" alt={NOMBRE} width={82} height={40} />
            </Link>
            <nav className="menu" aria-label="Categorías">
              {MENU.map((e) => (
                <Link key={e.href} href={e.href}>
                  {e.texto}
                </Link>
              ))}
            </nav>
            <div className="iconos">
              <Link href="/cuenta" className="icono" aria-label="Mi cuenta">
                <IconoPersona />
              </Link>
              <IconoCarrito />
            </div>
          </div>
        </header>

        <main id="contenido">{children}</main>

        <footer className="pie">
          <div className="contenedor">
            <div className="columnas">
              <div>
                <div className="marca-pie">
                  <img src="/logo.png" alt={NOMBRE} width={90} height={44} />
                </div>
                <p>
                  Joyería fina en oro, diamante natural y moissanita{cfg.negocio?.ciudad ? ` desde ${cfg.negocio.ciudad}` : ""}. Los mismos
                  modelos de nuestra tienda en Mercado Libre, {cfg.descuento_pct}% más baratos.
                </p>
              </div>
              <div>
                <h4>Joyas</h4>
                <ul>
                  {CATEGORIAS.filter((c) => c.id !== "otros").map((c) => (
                    <li key={c.id}>
                      <Link href={`/joyas/${c.id}`}>{c.nombre}</Link>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <h4>Ayuda</h4>
                <ul>
                  <li>
                    <Link href="/#preguntas">Preguntas frecuentes</Link>
                  </li>
                  <li>
                    <Link href="/terminos#envios">Envíos</Link>
                  </li>
                  <li>
                    <Link href="/terminos#cambios">Cambios y devoluciones</Link>
                  </li>
                  <li>
                    <Link href="/cuenta">Mis pedidos</Link>
                  </li>
                </ul>
              </div>
              <div>
                <h4>Contacto</h4>
                <ul>
                  {wa && (
                    <li>
                      <a href={wa} target="_blank" rel="noopener noreferrer">
                        WhatsApp {cfg.negocio?.whatsapp}
                      </a>
                    </li>
                  )}
                  {ig && (
                    <li>
                      <a href={ig} target="_blank" rel="noopener noreferrer">
                        Instagram {cfg.negocio?.instagram}
                      </a>
                    </li>
                  )}
                  {cfg.negocio?.ciudad && <li>{cfg.negocio.ciudad}</li>}
                </ul>
              </div>
            </div>
            <div className="legal">
              <span>
                © {new Date().getFullYear()} {NOMBRE}. Precios en pesos mexicanos.
              </span>
              <span>
                <Link href="/aviso-de-privacidad">Aviso de privacidad</Link> · <Link href="/terminos">Términos y condiciones</Link>
              </span>
            </div>
          </div>
        </footer>

        {wa && (
          <a className="flotante-wa" href={wa} target="_blank" rel="noopener noreferrer" aria-label="Escríbenos por WhatsApp">
            <IconoWhatsApp />
          </a>
        )}
        {!wa && ig && (
          <a className="flotante-wa" href={ig} target="_blank" rel="noopener noreferrer" aria-label="Escríbenos por Instagram">
            <IconoInstagram />
          </a>
        )}
      </body>
    </html>
  );
}
