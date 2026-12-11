/**
 * Abre una ventana con HTML propio (ya escapado) y la imprime desde aquí.
 * Antes el HTML traía su propio <script>window.print()</script>: la política de seguridad
 * (CSP) de la web no deja correr scripts en línea, y esas ventanas heredan la política.
 */
export function openPrintWindow(html: string): boolean {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.opener = null;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  // Dar tiempo a que se dibujen tablas y estilos antes del diálogo de impresión.
  window.setTimeout(() => w.print(), 250);
  return true;
}
