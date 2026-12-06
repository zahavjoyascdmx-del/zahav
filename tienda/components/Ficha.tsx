"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { carrito } from "@/lib/carrito";
import { pesos, whatsappUrl } from "@/lib/formato";
import type { Disp } from "@/lib/tipos";
import { IconoCandado, IconoCheck, IconoFlecha, IconoReloj, IconoTarjeta, IconoX } from "./Iconos";

export type OpcionFicha = {
  key: string;
  item_id: string;
  vid: number | null;
  color: string | null;
  talla: string | null;
  etiqueta: string;
  precio: number;
  precio_ml: number;
  disp: Disp;
  dias: number | null;
  max: number;
  foto: number;
  rango: [number, number] | null;
};

type Props = {
  p: {
    nombre: string;
    url: string;
    fotos: { chica: string; grande: string }[];
    opciones: OpcionFicha[];
    modo: "ejes" | "lista";
    ejes: { color: { nombre: string; valores: string[] } | null; talla: { nombre: string; valores: string[] } | null };
    desde: number;
    desdeML: number;
    variosPrecios: boolean;
  };
  cfg: { inmediata_dias: string; sobre_pedido_dias: string; cuotas_max: number; descuento_pct: number; whatsapp: string | null };
  /** Hay guía de tallas (#tallas) en la página. */
  guia: boolean;
  arriba: ReactNode;
  children: ReactNode;
};

const RANGO = /^\s*\d+(?:\.\d+)?\s*-\s*\d+(?:\.\d+)?\s*$/;

const tallasDe = ([a, b]: [number, number]) => {
  const r: string[] = [];
  for (let t = a; t <= b + 1e-9; t += 0.5) r.push(String(Math.round(t * 10) / 10));
  return r;
};

function Disponibilidad({ o, cfg, wa }: { o: OpcionFicha | null; cfg: Props["cfg"]; wa: string | null }) {
  if (!o)
    return (
      <div className="disponibilidad">
        <IconoReloj />
        <span>Elige una opción para ver cuándo te llega.</span>
      </div>
    );
  if (o.disp === "inmediata")
    return (
      <div className="disponibilidad ok">
        <IconoCheck />
        <span>
          <strong>Lista para enviar.</strong> Sale en {cfg.inmediata_dias}.{o.max > 0 && o.max <= 3 ? ` ¡Quedan ${o.max}!` : ""}
        </span>
      </div>
    );
  if (o.disp === "fabricacion")
    return (
      <div className="disponibilidad espera">
        <IconoReloj />
        <span>
          <strong>Se hace para ti.</strong> {o.dias ? `${o.dias} días de fabricación` : "Lleva unos días de fabricación"} y luego te la enviamos.
        </span>
      </div>
    );
  if (o.disp === "sobre_pedido")
    return (
      <div className="disponibilidad espera">
        <IconoReloj />
        <span>
          <strong>Sobre pedido.</strong> Te llega en {cfg.sobre_pedido_dias}.
        </span>
      </div>
    );
  return (
    <div className="disponibilidad no">
      <IconoX />
      <span>
        <strong>Agotada por ahora.</strong>{" "}
        {wa && (
          <a className="enlace" href={wa} target="_blank" rel="noopener noreferrer">
            Pregúntanos cuándo vuelve
          </a>
        )}
      </span>
    </div>
  );
}

export default function Ficha({ p, cfg, guia, arriba, children }: Props) {
  const router = useRouter();
  const ops = p.opciones;
  const disponibles = ops.filter((o) => o.disp !== "agotado");
  const mejor = (disponibles.length ? disponibles : ops).reduce((a, b) => (b.precio < a.precio ? b : a));
  const ejeC = p.ejes.color;
  const ejeT = p.ejes.talla;
  // Anillos a medida: la única "talla" es un rango (4-9) y la clienta elige la suya en la lista de abajo.
  const soloRango = !!ejeT && ejeT.valores.length === 1 && RANGO.test(ejeT.valores[0]);
  const nombreLista = ops.every((o) => /\d.*(cm|pulgada|")/i.test(o.etiqueta)) ? "Largo" : "Opción";

  const [color, setColor] = useState<string | null>(() => (ejeC ? (ejeC.valores.length === 1 ? ejeC.valores[0] : mejor.color) : null));
  const [talla, setTalla] = useState<string | null>(() => (ejeT && ejeT.valores.length === 1 ? ejeT.valores[0] : null));
  const [key, setKey] = useState<string | null>(() => (p.modo === "lista" ? mejor.key : null));
  const [medida, setMedida] = useState("");
  const [cant, setCant] = useState(1);
  const [foto, setFoto] = useState(() => (p.modo === "lista" || ejeC ? mejor.foto : 0));
  const [falta, setFalta] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);

  const sel = useMemo<OpcionFicha | null>(() => {
    if (p.modo === "lista") return ops.find((o) => o.key === key) ?? null;
    return ops.find((o) => (!ejeC || o.color === color) && (!ejeT || o.talla === talla)) ?? null;
  }, [ops, p.modo, key, color, talla, ejeC, ejeT]);

  useEffect(() => {
    setCant(1);
    setMedida("");
    if (sel) setFoto(sel.foto);
  }, [sel?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 4000);
    return () => clearTimeout(t);
  }, [aviso]);

  const elegirColor = (c: string) => {
    setColor(c);
    setFalta(false);
    const o = ops.find((x) => x.color === c && (!talla || x.talla === talla)) ?? ops.find((x) => x.color === c);
    if (o) setFoto(o.foto);
  };

  const estadoColor = (c: string) => {
    const con = ops.filter((o) => o.color === c);
    return { existe: con.length > 0, agotado: con.every((o) => o.disp === "agotado") };
  };
  const estadoTalla = (t: string) => {
    const con = ops.filter((o) => o.talla === t && (!ejeC || !color || o.color === color));
    return { existe: con.length > 0, agotado: con.every((o) => o.disp === "agotado") };
  };

  const wa = whatsappUrl(cfg.whatsapp, `Hola, me interesa: ${p.nombre}${sel ? ` (${sel.etiqueta})` : ""}`);
  const precio = sel?.precio ?? p.desde;
  const precioML = sel?.precio_ml ?? p.desdeML;
  const ahorro = Math.max(0, precioML - precio);
  const faltaTalla = !sel ? (ejeT && !talla ? ejeT.nombre.toLowerCase() : "opción") : sel.rango && !medida ? "talla" : null;

  function agregar(irAPagar: boolean) {
    if (!sel || (sel.rango && !medida)) {
      setFalta(true);
      document.getElementById("elegir")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    if (sel.disp === "agotado" || sel.max < 1) return;
    const t = sel.rango ? medida : null;
    carrito.agregar({
      key: `${sel.key}:${t ?? ""}`,
      item_id: sel.item_id,
      vid: sel.vid,
      talla: t,
      cantidad: cant,
      nombre: p.nombre,
      etiqueta: sel.rango ? [sel.color, `talla ${medida}`].filter(Boolean).join(" · ") : sel.etiqueta,
      foto: p.fotos[sel.foto]?.chica ?? p.fotos[0]?.chica ?? null,
      precio: sel.precio,
      precio_ml: sel.precio_ml,
      max: sel.max,
      url: p.url,
      disp: sel.disp,
      dias: sel.dias,
    });
    if (irAPagar) router.push("/pagar");
    else setAviso("Agregado a tu carrito");
  }

  const verTallas = () => {
    const d = document.getElementById("tallas");
    if (d instanceof HTMLDetailsElement) d.open = true;
  };

  const total = p.fotos.length;
  const actual = p.fotos[Math.min(foto, Math.max(0, total - 1))];

  return (
    <div className="ficha">
      <div className={`galeria${total > 1 ? "" : " sola"}`}>
        <div className="principal">
          {actual && <img src={actual.grande} alt={p.nombre} width={800} height={800} referrerPolicy="no-referrer" fetchPriority="high" />}
          {total > 1 && (
            <>
              <button type="button" className="flecha izq" aria-label="Foto anterior" onClick={() => setFoto((foto - 1 + total) % total)}>
                <IconoFlecha dir="izq" width={20} height={20} />
              </button>
              <button type="button" className="flecha der" aria-label="Foto siguiente" onClick={() => setFoto((foto + 1) % total)}>
                <IconoFlecha width={20} height={20} />
              </button>
            </>
          )}
        </div>
        {total > 1 && (
          <div className="miniaturas">
            {p.fotos.map((f, i) => (
              <button key={f.chica} type="button" aria-label={`Foto ${i + 1}`} aria-current={i === foto} onClick={() => setFoto(i)}>
                <img src={f.chica} alt="" width={76} height={76} loading="lazy" referrerPolicy="no-referrer" />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="compra">
        {arriba}
        <div className="precios">
          <span className="ahora">
            {!sel && p.variosPrecios && <small className="suave chico">Desde </small>}
            {pesos(precio)}
          </span>
          {precioML > precio && <span className="tachado">{pesos(precioML)}</span>}
        </div>
        <div className="comparacion">
          <div className="fila">
            <span>Precio hoy en Mercado Libre</span>
            <span>{pesos(precioML)}</span>
          </div>
          <div className="fila">
            <span>Aquí, {cfg.descuento_pct}% menos</span>
            <strong>{pesos(precio)}</strong>
          </div>
          {ahorro > 0 && (
            <div className="fila ahorro">
              <span>Te ahorras</span>
              <span>{pesos(ahorro)}</span>
            </div>
          )}
        </div>

        <div id="elegir">
        {p.modo === "ejes" && ejeC && (
          <div className="selector">
            <div className="etiqueta">
              <span>
                {ejeC.nombre}: <strong>{color ?? "elige uno"}</strong>
              </span>
            </div>
            {ejeC.valores.length > 1 && (
              <div className="opciones" role="group" aria-label={ejeC.nombre}>
                {ejeC.valores.map((c) => {
                  const e = estadoColor(c);
                  return (
                    <button key={c} type="button" className={`opcion${e.agotado ? " sin" : ""}`} aria-pressed={color === c} disabled={!e.existe} onClick={() => elegirColor(c)}>
                      {c}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {p.modo === "ejes" && ejeT && !soloRango && (
          <div className="selector">
            <div className="etiqueta">
              <span>
                {ejeT.nombre}:{" "}
                <strong style={falta && !talla ? { color: "var(--error)" } : undefined}>
                  {talla ? (sel?.rango ? `a tu medida (${sel.rango[0]} a ${sel.rango[1]})` : talla) : `elige tu ${ejeT.nombre.toLowerCase()}`}
                </strong>
              </span>
              {guia && ejeT.nombre === "Talla" && (
                <a className="enlace mini" href="#tallas" onClick={verTallas}>
                  ¿Cuál es mi talla?
                </a>
              )}
            </div>
            {ejeT.valores.length > 1 && (
              <div className="opciones" role="group" aria-label={ejeT.nombre}>
                {ejeT.valores.map((t) => {
                  const e = estadoTalla(t);
                  return (
                    <button
                      key={t}
                      type="button"
                      className={`opcion${e.agotado ? " sin" : ""}`}
                      aria-pressed={talla === t}
                      disabled={!e.existe}
                      onClick={() => {
                        setTalla(t);
                        setFalta(false);
                      }}
                    >
                      {t}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {p.modo === "lista" && (
          <div className="selector">
            <div className="etiqueta">
              <span>
                {nombreLista}: <strong>{sel?.etiqueta ?? "elige una"}</strong>
              </span>
            </div>
            <div className="opciones" role="group" aria-label={nombreLista}>
              {ops.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  className={`opcion${o.disp === "agotado" ? " sin" : ""}`}
                  aria-pressed={key === o.key}
                  onClick={() => {
                    setKey(o.key);
                    setFalta(false);
                  }}
                >
                  {o.etiqueta}
                </button>
              ))}
            </div>
          </div>
        )}

        {sel?.rango && (
          <div className="selector talla-medida">
            <div className="etiqueta">
              <label htmlFor="medida">
                Tu talla:{" "}
                <strong style={falta && !medida ? { color: "var(--error)" } : undefined}>
                  {medida || `elige tu talla (de ${sel.rango[0]} a ${sel.rango[1]})`}
                </strong>
              </label>
              {guia && (
                <a className="enlace mini" href="#tallas" onClick={verTallas}>
                  ¿Cuál es mi talla?
                </a>
              )}
            </div>
            <select
              id="medida"
              value={medida}
              onChange={(e) => {
                setMedida(e.target.value);
                setFalta(false);
              }}
            >
              <option value="">Elige…</option>
              {tallasDe(sel.rango).map((t) => (
                <option key={t} value={t}>
                  Talla {t}
                </option>
              ))}
            </select>
          </div>
        )}

        {p.modo === "ejes" && ejeC && ejeT && color && talla && !sel && (
          <div className="aviso alerta chico">Esa combinación no existe. Elige otro {ejeC.nombre.toLowerCase()} o talla.</div>
        )}

        </div>

        <Disponibilidad o={sel} cfg={cfg} wa={wa} />

        {falta && faltaTalla && <div className="aviso error chico aparece">Elige tu {faltaTalla} para continuar.</div>}

        <div className="acciones-compra">
          {sel && sel.disp !== "agotado" && sel.max > 1 && (
            <div className="cantidad" aria-label="Cantidad">
              <button type="button" aria-label="Menos" disabled={cant <= 1} onClick={() => setCant(cant - 1)}>
                −
              </button>
              <output aria-live="polite">{cant}</output>
              <button type="button" aria-label="Más" disabled={cant >= sel.max} onClick={() => setCant(cant + 1)}>
                +
              </button>
            </div>
          )}
          <button type="button" className="boton" disabled={sel?.disp === "agotado"} onClick={() => agregar(false)}>
            {sel?.disp === "agotado" ? "Agotada" : "Agregar al carrito"}
          </button>
          <button type="button" className="boton claro" disabled={sel?.disp === "agotado"} onClick={() => agregar(true)}>
            Comprar ahora
          </button>
        </div>
        <div className="pagos">
          <span>
            <IconoTarjeta /> Tarjeta de crédito o débito
          </span>
          <span>
            <IconoCandado /> Pago seguro con Mercado Pago
          </span>
          {cfg.cuotas_max > 1 && <span>Hasta {cfg.cuotas_max} meses con tarjeta de crédito</span>}
        </div>

        {children}
      </div>

      <div className="barra-movil">
        <div>
          <div style={{ fontWeight: 700 }}>{pesos(precio)}</div>
          {precioML > precio && <div className="mini tachado">{pesos(precioML)}</div>}
        </div>
        <button type="button" className="boton" disabled={sel?.disp === "agotado"} onClick={() => agregar(false)}>
          {sel?.disp === "agotado" ? "Agotada" : "Agregar"}
        </button>
      </div>

      {aviso && (
        <div className="toast" role="status">
          {aviso} <Link href="/carrito">Ver carrito</Link>
        </div>
      )}
    </div>
  );
}
