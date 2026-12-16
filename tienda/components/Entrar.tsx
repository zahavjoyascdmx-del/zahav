"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { entrar, pedirCodigo } from "@/app/acciones";

export default function Entrar({ volver }: { volver: string }) {
  const router = useRouter();
  const [paso, setPaso] = useState<"correo" | "codigo">("correo");
  const [email, setEmail] = useState("");
  const [codigo, setCodigo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  async function mandar(e?: FormEvent) {
    e?.preventDefault();
    if (cargando) return;
    setError(null);
    setAviso(null);
    setCargando(true);
    const r = await pedirCodigo(email).catch(() => ({ ok: false, error: "No pudimos conectar. Intenta de nuevo." }));
    setCargando(false);
    if (!r.ok) {
      setError(r.error || "No pudimos mandar el código.");
      return;
    }
    setPaso("codigo");
    setCodigo("");
    setAviso(`Te mandamos un código de 6 números a ${email.trim().toLowerCase()}. Revisa también tu carpeta de spam.`);
  }

  async function confirmar(e: FormEvent) {
    e.preventDefault();
    if (cargando) return;
    setError(null);
    setCargando(true);
    const r = await entrar(email, codigo).catch(() => ({ ok: false, error: "No pudimos conectar. Intenta de nuevo." }));
    if (!r.ok) {
      setCargando(false);
      setError(r.error || "El código no es correcto.");
      return;
    }
    router.replace(volver);
    router.refresh();
  }

  return paso === "correo" ? (
    <form className="caja" onSubmit={mandar} noValidate>
      <div className="campo">
        <label htmlFor="email">Correo electrónico</label>
        <input
          id="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoFocus
        />
      </div>
      {error && (
        <div className="aviso error chico" role="alert" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}
      <button type="submit" className={`boton ancho${cargando ? " cargando" : ""}`} style={{ marginTop: 16 }} disabled={cargando}>
        {cargando ? "Mandando…" : "Mandarme un código"}
      </button>
    </form>
  ) : (
    <form className="caja" onSubmit={confirmar} noValidate>
      {aviso && (
        <div className="aviso ok chico" style={{ marginBottom: 14 }}>
          {aviso}
        </div>
      )}
      <div className="campo">
        <label htmlFor="codigo">Código</label>
        <input
          id="codigo"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={codigo}
          onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6))}
          style={{ fontSize: 24, letterSpacing: "0.4em", textAlign: "center" }}
          required
          autoFocus
        />
      </div>
      {error && (
        <div className="aviso error chico" role="alert" style={{ marginTop: 12 }}>
          {error}
        </div>
      )}
      <button type="submit" className={`boton ancho${cargando ? " cargando" : ""}`} style={{ marginTop: 16 }} disabled={cargando || codigo.length !== 6}>
        {cargando ? "Entrando…" : "Entrar"}
      </button>
      <p className="chico suave centro" style={{ marginTop: 14 }}>
        ¿No te llegó?{" "}
        <button type="button" className="enlace" onClick={() => mandar()} disabled={cargando}>
          Mandar otro código
        </button>{" "}
        ·{" "}
        <button
          type="button"
          className="enlace"
          onClick={() => {
            setPaso("correo");
            setError(null);
          }}
        >
          Cambiar correo
        </button>
      </p>
    </form>
  );
}
