/** En celular, las tablas con clases mh-N esconden columnas secundarias; esta casilla las vuelve a mostrar. */
export function VerColumnas() {
  return (
    <label className="ver-cols"><input type="checkbox" /> Ver todas las columnas</label>
  );
}
