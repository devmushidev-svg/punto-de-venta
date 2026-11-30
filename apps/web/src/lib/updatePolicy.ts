/**
 * Pantallas donde recargar podría perder trabajo a medio hacer (la venta táctil no
 * guarda borrador). Ahí la versión nueva no se aplica sola: se avisa y se aplica al salir.
 */
export function isBusyPath(pathname: string): boolean {
  return (
    /^\/venta(\/|$)/.test(pathname) ||
    /\/(nueva|editar)$/.test(pathname) ||
    pathname === "/caja" ||
    pathname === "/compras"
  );
}
