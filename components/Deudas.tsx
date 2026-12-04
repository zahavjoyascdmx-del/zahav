import Link from "next/link";
import { mxn } from "@/lib/format";

export type DeudaDetalle = {
  fecha: string; total: number; prestamos: number; proveedores: number;
  detalle: { tipo: "prestamo" | "proveedor"; id: number; nombre: string; saldo: number }[];
};

/** Desglose de la deuda que se resta en el capital: préstamos (Configuración) + saldo con proveedores. */
export function Deudas({ d, titulo }: { d: DeudaDetalle | null | undefined; titulo: string }) {
  if (!d) return null;
  return (
    <div className="card tight">
      <h2 style={{ padding: "12px 16px 0" }}>{titulo} <span className="muted">· {mxn(d.total)}</span></h2>
      <div className="tbl-wrap">
        <table className="compact">
          <tbody>
            {d.detalle.map((x) => (
              <tr key={`${x.tipo}${x.id}`}>
                <td>{x.tipo === "prestamo" ? <Link href="/config#prestamos">{x.nombre}</Link> : <Link href={`/gastos/proveedor/${x.id}`}>{x.nombre}</Link>}<div className="muted">{x.tipo === "prestamo" ? "préstamo" : "proveedor (compras − pagos)"}</div></td>
                <td className="num">{mxn(x.saldo)}</td>
              </tr>
            ))}
            {d.detalle.length === 0 && <tr><td className="muted" colSpan={2}>Sin deudas.</td></tr>}
            <tr className="total"><td>Préstamos {mxn(d.prestamos)} · Proveedores {mxn(d.proveedores)}</td><td className="num">{mxn(d.total)}</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
