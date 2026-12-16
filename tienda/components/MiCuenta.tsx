"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { borrarDireccion, guardarDatos, guardarDireccion, salir } from "@/app/acciones";
import { fecha, pesos, textoDireccion } from "@/lib/formato";
import type { Cuenta, Direccion } from "@/lib/tipos";
import CamposDireccion, { DIR_VACIA, type Dir, faltaEnDireccion } from "./CamposDireccion";

const ESTADO: Record<string, string> = {
  pendiente: "Por pagar",
  pagado: "Pagado",
  enviado: "Enviado",
  entregado: "Entregado",
  cancelado: "Cancelado",
  reembolsado: "Reembolsado",
};
const digitos = (s: string) => s.replace(/\D/g, "");

type Edicion = { id?: string; nombre: string; telefono: string; principal: boolean; dir: Dir };

function FormDireccion({ inicial, listo, cancelar }: { inicial: Edicion; listo: () => void; cancelar: () => void }) {
  const [e, setE] = useState<Edicion>(inicial);
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  async function guardar(ev: FormEvent) {
    ev.preventDefault();
    const falta =
      e.nombre.trim().length < 3
        ? "Escribe el nombre de quien recibe."
        : digitos(e.telefono).length < 10
          ? "Escribe un teléfono de 10 dígitos."
          : faltaEnDireccion(e.dir);
    if (falta) {
      setError(falta);
      return;
    }
    setCargando(true);
    setError(null);
    const r = await guardarDireccion({
      id: e.id,
      principal: e.principal,
      nombre: e.nombre.trim(),
      telefono: digitos(e.telefono),
      ...e.dir,
      numero_int: e.dir.numero_int || null,
      referencias: e.dir.referencias || null,
    }).catch(() => ({ ok: false, error: "No pudimos conectar. Intenta de nuevo." }));
    setCargando(false);
    if (!r.ok) setError(r.error || "No pudimos guardar la dirección.");
    else listo();
  }
  return (
    <form className="caja" onSubmit={guardar} noValidate style={{ marginTop: 12 }}>
      <h3>{e.id ? "Editar dirección" : "Nueva dirección"}</h3>
      <div className="campos" style={{ marginBottom: 12 }}>
        <div className="campo m3">
          <label htmlFor="d-nombre">Nombre de quien recibe</label>
          <input id="d-nombre" autoComplete="name" value={e.nombre} onChange={(x) => setE({ ...e, nombre: x.target.value })} />
        </div>
        <div className="campo m3">
          <label htmlFor="d-tel">Teléfono</label>
          <input id="d-tel" type="tel" inputMode="tel" autoComplete="tel-national" value={e.telefono} onChange={(x) => setE({ ...e, telefono: x.target.value })} />
        </div>
      </div>
      <CamposDireccion id="d" dir={e.dir} cambiar={(d) => setE((x) => ({ ...x, dir: { ...x.dir, ...d } }))} />
      <label className="casilla" style={{ marginTop: 12 }}>
        <input type="checkbox" checked={e.principal} onChange={(x) => setE({ ...e, principal: x.target.checked })} />
        <span>Usar como dirección principal</span>
      </label>
      {error && (
        <div className="aviso error chico" role="alert" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}
      <div style={{ display: "flex", gap: 10, marginTop: 16, flexWrap: "wrap" }}>
        <button type="submit" className={`boton chico${cargando ? " cargando" : ""}`} disabled={cargando}>
          {cargando ? "Guardando…" : "Guardar dirección"}
        </button>
        <button type="button" className="boton claro chico" onClick={cancelar}>
          Cancelar
        </button>
      </div>
    </form>
  );
}

export default function MiCuenta({ cuenta }: { cuenta: Cuenta }) {
  const router = useRouter();
  const c = cuenta.cliente;
  const [datos, setDatos] = useState({ nombre: c.nombre ?? "", telefono: c.telefono ?? "", acepta_promos: c.acepta_promos });
  const [msgDatos, setMsgDatos] = useState<{ ok: boolean; texto: string } | null>(null);
  const [editando, setEditando] = useState<Edicion | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [errorDir, setErrorDir] = useState<string | null>(null);

  async function guardarMisDatos(e: FormEvent) {
    e.preventDefault();
    setMsgDatos(null);
    const r = await guardarDatos(datos).catch(() => ({ ok: false, error: "No pudimos conectar. Intenta de nuevo." }));
    setMsgDatos(r.ok ? { ok: true, texto: "Listo, guardamos tus datos." } : { ok: false, texto: r.error || "No pudimos guardar." });
    if (r.ok) router.refresh();
  }

  async function borrar(d: Direccion & { id: string }) {
    if (!window.confirm(`¿Borrar la dirección de ${d.calle} ${d.numero_ext}?`)) return;
    setOcupado(d.id);
    setErrorDir(null);
    const r = await borrarDireccion(d.id).catch(() => ({ ok: false, error: "No pudimos conectar." }));
    setOcupado(null);
    if (!r.ok) setErrorDir(r.error || "No pudimos borrar la dirección.");
    router.refresh();
  }

  async function principal(d: Direccion & { id: string }) {
    setOcupado(d.id);
    setErrorDir(null);
    const r = await guardarDireccion({ ...d, principal: true }).catch(() => ({ ok: false, error: "No pudimos conectar." }));
    setOcupado(null);
    if (!r.ok) setErrorDir(r.error || "No pudimos actualizar la dirección.");
    router.refresh();
  }

  const editar = (d?: Direccion & { id: string }) =>
    setEditando(
      d
        ? {
            id: d.id,
            nombre: d.nombre,
            telefono: d.telefono,
            principal: !!d.principal,
            dir: {
              calle: d.calle,
              numero_ext: d.numero_ext,
              numero_int: d.numero_int ?? "",
              cp: d.cp,
              colonia: d.colonia,
              municipio: d.municipio,
              estado: d.estado,
              referencias: d.referencias ?? "",
            },
          }
        : { nombre: datos.nombre, telefono: datos.telefono, principal: cuenta.direcciones.length === 0, dir: DIR_VACIA }
    );

  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 16, flexWrap: "wrap", marginBottom: 18 }}>
        <div>
          <p className="rotulo">Mi cuenta</p>
          <h1 style={{ marginBottom: 4 }}>Hola{c.nombre ? `, ${c.nombre.split(" ")[0]}` : ""}</h1>
          <p className="suave" style={{ margin: 0 }}>
            {c.email}
          </p>
        </div>
        <form action={salir}>
          <button type="submit" className="boton claro chico">
            Salir
          </button>
        </form>
      </div>

      <section className="caja">
        <h2>Mis pedidos</h2>
        {cuenta.pedidos.length === 0 ? (
          <p className="suave">
            Todavía no tienes pedidos.{" "}
            <Link href="/joyas" className="enlace">
              Ver joyas
            </Link>
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="tabla-pedidos">
              <thead>
                <tr>
                  <th scope="col">Pedido</th>
                  <th scope="col">Fecha</th>
                  <th scope="col">Piezas</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Total</th>
                  <th scope="col">
                    <span className="sr">Ver</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {cuenta.pedidos.map((p) => (
                  <tr key={p.folio}>
                    <td>
                      <strong>{p.folio}</strong>
                    </td>
                    <td className="chico">{fecha(p.fecha)}</td>
                    <td className="chico">
                      {(p.items ?? [])
                        .map((i) => `${i.titulo}${i.cantidad > 1 ? ` (x${i.cantidad})` : ""}`)
                        .join(", ")}
                      {p.guia && (
                        <div className="mini suave">
                          Guía {p.paqueteria ? `${p.paqueteria.toUpperCase()} ` : ""}
                          {p.guia}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`estado ${p.estado}`}>{ESTADO[p.estado] ?? p.estado}</span>
                    </td>
                    <td>{pesos(p.total)}</td>
                    <td>
                      <Link href={`/pedido/${p.token}`} className="enlace">
                        {p.estado === "pendiente" ? "Pagar" : "Ver"}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="caja">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>Mis direcciones</h2>
          {!editando && (
            <button type="button" className="boton claro chico" onClick={() => editar()}>
              Agregar dirección
            </button>
          )}
        </div>
        {errorDir && (
          <div className="aviso error chico" role="alert" style={{ marginTop: 12 }}>
            {errorDir}
          </div>
        )}
        {editando && (
          <FormDireccion
            key={editando.id ?? "nueva"}
            inicial={editando}
            cancelar={() => setEditando(null)}
            listo={() => {
              setEditando(null);
              router.refresh();
            }}
          />
        )}
        {cuenta.direcciones.length === 0 && !editando ? (
          <p className="suave" style={{ marginTop: 12 }}>
            Aún no tienes direcciones guardadas. Se guardan solas cuando compras.
          </p>
        ) : (
          <div className="direcciones" style={{ marginTop: 14 }}>
            {cuenta.direcciones.map((d) => (
              <div className={`tarjeta-dir${ocupado === d.id ? " cargando" : ""}`} key={d.id}>
                <strong>
                  {d.nombre}
                  {d.principal && <span className="estado pagado" style={{ marginLeft: 8 }}>Principal</span>}
                </strong>
                <span>{textoDireccion(d)}</span>
                <span>Tel. {d.telefono}</span>
                <div className="acciones">
                  <button type="button" className="enlace chico" onClick={() => editar(d)}>
                    Editar
                  </button>
                  {!d.principal && (
                    <button type="button" className="enlace chico" onClick={() => principal(d)}>
                      Hacer principal
                    </button>
                  )}
                  <button type="button" className="enlace chico" onClick={() => borrar(d)}>
                    Borrar
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="caja">
        <h2>Mis datos</h2>
        <form onSubmit={guardarMisDatos} noValidate>
          <div className="campos">
            <div className="campo m3">
              <label htmlFor="m-nombre">Nombre completo</label>
              <input id="m-nombre" autoComplete="name" value={datos.nombre} onChange={(e) => setDatos({ ...datos, nombre: e.target.value })} />
            </div>
            <div className="campo m3">
              <label htmlFor="m-tel">Teléfono</label>
              <input
                id="m-tel"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                value={datos.telefono}
                onChange={(e) => setDatos({ ...datos, telefono: e.target.value })}
              />
            </div>
          </div>
          <label className="casilla" style={{ marginTop: 12 }}>
            <input type="checkbox" checked={datos.acepta_promos} onChange={(e) => setDatos({ ...datos, acepta_promos: e.target.checked })} />
            <span>Quiero recibir promociones y novedades por correo</span>
          </label>
          {msgDatos && (
            <div className={`aviso ${msgDatos.ok ? "ok" : "error"} chico`} role="status" style={{ marginTop: 12 }}>
              {msgDatos.texto}
            </div>
          )}
          <button type="submit" className="boton chico" style={{ marginTop: 16 }}>
            Guardar mis datos
          </button>
        </form>
      </section>
    </>
  );
}
