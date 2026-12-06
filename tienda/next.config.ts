import path from "node:path";
import type { NextConfig } from "next";

// Fotos: salen directo del CDN de Mercado Libre (IMG_CDN solo sirve para pruebas locales).
// En la CSP va solo el origen: una ruta sin "/" final solo permitiría esa ruta exacta.
const CDN = new URL(process.env.IMG_CDN || "https://http2.mlstatic.com").origin;
const dev = process.env.NODE_ENV === "development";

const csp = [
  "default-src 'self'",
  `img-src 'self' data: ${CDN}`,
  "style-src 'self' 'unsafe-inline'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // La tienda vive en una subcarpeta del repositorio del ERP: su raíz es esta carpeta.
  outputFileTracingRoot: path.join(__dirname),
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default nextConfig;
