"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { IconoMenu } from "./Iconos";

export default function MenuMovil({ enlaces }: { enlaces: { href: string; texto: string }[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const ruta = usePathname();
  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [ruta]);
  return (
    <details className="movil" ref={ref}>
      <summary className="icono hamburguesa" aria-label="Menú">
        <IconoMenu />
      </summary>
      <nav aria-label="Categorías">
        {enlaces.map((e) => (
          <Link key={e.href} href={e.href}>
            {e.texto}
          </Link>
        ))}
        <Link href="/cuenta">Mi cuenta</Link>
      </nav>
    </details>
  );
}
