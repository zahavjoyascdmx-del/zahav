"use client";

import { useEffect, useState } from "react";
import { buscarCP } from "@/app/acciones";
import { ESTADOS_MX } from "@/lib/tipos";

export type Dir = {
  calle: string;
  numero_ext: string;
  numero_int: string;
  cp: string;
  colonia: string;
  municipio: string;
  estado: string;
  referencias: string;
};
export const DIR_VACIA: Dir = { calle: "", numero_ext: "", numero_int: "", cp: "", colonia: "", municipio: "", estado: "", referencias: "" };

const OTRA = "__otra__";

/** Quita los campos sin valor (para no borrar lo que la clienta ya escribió). */
const sinVacios = (p: Partial<Dir>) => {
  const d: Partial<Dir> = {};
  for (const [k, v] of Object.entries(p)) if (v !== undefined) d[k as keyof Dir] = v;
  return d;
};

/** Lo que falta en la dirección (mismas reglas que el servidor), o null si está completa. */
export function faltaEnDireccion(d: Dir): string | null {
  if (!/^\d{5}$/.test(d.cp)) return "El código postal debe tener 5 dígitos.";
  if (d.calle.trim().length < 2) return "Escribe la calle.";
  if (!d.numero_ext.trim()) return "Escribe el número exterior.";
  if (d.colonia.trim().length < 2) return "Escribe la colonia.";
  if (d.municipio.trim().length < 2) return "Escribe el municipio o alcaldía.";
  if (!d.estado) return "Elige el estado.";
  return null;
}

/** Calle, número, CP (que llena estado, municipio y colonias), colonia y referencias. */
export default function CamposDireccion({ dir, cambiar, id = "dir" }: { dir: Dir; cambiar: (d: Partial<Dir>) => void; id?: string }) {
  const [colonias, setColonias] = useState<string[]>([]);
  const [otra, setOtra] = useState(false);
  const [estadoCP, setEstadoCP] = useState<{ cargando: boolean; error: string | null; aviso: string | null }>({
    cargando: false,
    error: null,
    aviso: null,
  });

  useEffect(() => {
    const cp = dir.cp;
    if (!/^\d{5}$/.test(cp)) {
      setEstadoCP({ cargando: false, error: null, aviso: null });
      return;
    }
    let vivo = true;
    setEstadoCP({ cargando: true, error: null, aviso: null });
    buscarCP(cp)
      .then((r) => {
        if (!vivo) return;
        if (r.ok) {
          const cols = Array.isArray(r.colonias) ? r.colonias.filter((c) => typeof c === "string" && c) : [];
          setColonias(cols);
          setOtra(cols.length === 0);
          cambiar(
            sinVacios({
              estado: r.estado && ESTADOS_MX.includes(r.estado) ? r.estado : undefined,
              municipio: r.municipio || r.ciudad || undefined,
              colonia: cols.length === 1 ? cols[0] : cols.includes(dir.colonia) ? dir.colonia : cols.length ? "" : undefined,
            })
          );
          setEstadoCP({ cargando: false, error: null, aviso: null });
        } else {
          setColonias([]);
          setOtra(true);
          setEstadoCP({ cargando: false, error: r.temporal ? null : r.error || "Revisa el código postal.", aviso: r.temporal ? r.error || null : null });
        }
      })
      .catch(() => {
        if (!vivo) return;
        setOtra(true);
        setEstadoCP({ cargando: false, error: null, aviso: "No pudimos revisar el código postal. Escribe los datos a mano." });
      });
    return () => {
      vivo = false;
    };
    // Solo cuando cambia el código postal.
  }, [dir.cp]); // eslint-disable-line react-hooks/exhaustive-deps

  const conLista = colonias.length > 0 && !otra;

  return (
    <div className="campos">
      <div className="campo m2 par">
        <label htmlFor={`${id}-cp`}>Código postal</label>
        <input
          id={`${id}-cp`}
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={5}
          value={dir.cp}
          aria-invalid={!!estadoCP.error}
          onChange={(e) => cambiar({ cp: e.target.value.replace(/\D/g, "").slice(0, 5) })}
          required
        />
        {estadoCP.cargando && <span className="ayuda">Buscando…</span>}
        {estadoCP.error && <span className="ayuda" style={{ color: "var(--error)" }}>{estadoCP.error}</span>}
        {estadoCP.aviso && <span className="ayuda">{estadoCP.aviso}</span>}
      </div>
      <div className="campo m4">
        <label htmlFor={`${id}-colonia`}>Colonia</label>
        {conLista ? (
          <select
            id={`${id}-colonia`}
            value={dir.colonia}
            onChange={(e) => {
              if (e.target.value === OTRA) {
                setOtra(true);
                cambiar({ colonia: "" });
              } else cambiar({ colonia: e.target.value });
            }}
            required
          >
            <option value="">Elige tu colonia</option>
            {colonias.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value={OTRA}>Otra (escribirla)</option>
          </select>
        ) : (
          <input id={`${id}-colonia`} autoComplete="address-level3" value={dir.colonia} onChange={(e) => cambiar({ colonia: e.target.value })} required />
        )}
        {colonias.length > 0 && otra && (
          <button type="button" className="enlace mini" style={{ justifySelf: "start" }} onClick={() => setOtra(false)}>
            Elegir de la lista
          </button>
        )}
      </div>
      <div className="campo m4">
        <label htmlFor={`${id}-calle`}>Calle</label>
        <input id={`${id}-calle`} autoComplete="address-line1" value={dir.calle} onChange={(e) => cambiar({ calle: e.target.value })} required />
      </div>
      <div className="campo m2 par">
        <label htmlFor={`${id}-ext`}>Número exterior</label>
        <input id={`${id}-ext`} value={dir.numero_ext} onChange={(e) => cambiar({ numero_ext: e.target.value })} required />
      </div>
      <div className="campo m2 par">
        <label htmlFor={`${id}-int`}>Interior (opcional)</label>
        <input id={`${id}-int`} autoComplete="address-line2" value={dir.numero_int} onChange={(e) => cambiar({ numero_int: e.target.value })} />
      </div>
      <div className="campo m2">
        <label htmlFor={`${id}-mun`}>Municipio o alcaldía</label>
        <input id={`${id}-mun`} autoComplete="address-level2" value={dir.municipio} onChange={(e) => cambiar({ municipio: e.target.value })} required />
      </div>
      <div className="campo m2">
        <label htmlFor={`${id}-estado`}>Estado</label>
        <select id={`${id}-estado`} autoComplete="address-level1" value={dir.estado} onChange={(e) => cambiar({ estado: e.target.value })} required>
          <option value="">Elige</option>
          {ESTADOS_MX.map((e) => (
            <option key={e} value={e}>
              {e}
            </option>
          ))}
        </select>
      </div>
      <div className="campo">
        <label htmlFor={`${id}-ref`}>Referencias (opcional)</label>
        <input
          id={`${id}-ref`}
          placeholder="Entre qué calles, color de la casa, etc."
          value={dir.referencias}
          maxLength={300}
          onChange={(e) => cambiar({ referencias: e.target.value })}
        />
      </div>
    </div>
  );
}
