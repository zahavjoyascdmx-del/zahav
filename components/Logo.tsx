import { LOGO_ASPECT } from "@/lib/logo-data";

/** Logotipo oficial (PNG con fondo transparente): dorado y crema, se lee igual sobre fondo claro u oscuro. */
export function Logo({ width = 180 }: { width?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/logo.png" alt="Zahav" width={width} height={Math.round(width / LOGO_ASPECT)} style={{ display: "block", width, height: "auto" }} />
  );
}
