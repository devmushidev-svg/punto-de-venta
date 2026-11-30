/**
 * Puente con la app de escritorio de Windows (carpeta `desktop/`, Electron).
 * En el navegador no existe y todo sigue igual (diálogo de impresión).
 * En la app, imprime sin diálogo en la impresora elegida para cada documento.
 */

export type PrintKind = "ticket" | "carta";
type PrintResult = { ok: boolean; error?: string };

type DesktopBridge = {
  isDesktop: true;
  printUrl: (url: string, kind: PrintKind) => Promise<PrintResult>;
  printHtml: (html: string, kind: PrintKind) => Promise<PrintResult>;
  openPrinterSettings: () => Promise<void>;
};

export function getDesktop(): DesktopBridge | null {
  const d = (window as unknown as { multiposDesktop?: DesktopBridge }).multiposDesktop;
  return d?.isDesktop ? d : null;
}

/** Marca la página como lista para imprimir: la app de escritorio espera esta señal. */
export function markPrintReady(ready: boolean): void {
  if (ready) document.documentElement.dataset.pfPrintReady = "1";
  else delete document.documentElement.dataset.pfPrintReady;
}

/**
 * Imprime una página de la app sin diálogo si hay app de escritorio.
 * Devuelve false si no se pudo, para que quien llama use el diálogo normal.
 */
export async function desktopPrintUrl(path: string, kind: PrintKind): Promise<boolean> {
  const d = getDesktop();
  if (!d) return false;
  const url = new URL(path, window.location.origin);
  url.searchParams.delete("print");
  url.searchParams.set("embed", "1");
  try {
    const res = await d.printUrl(url.toString(), kind);
    if (!res.ok) console.warn("[impresión] la app de escritorio no pudo imprimir:", res.error);
    return res.ok;
  } catch (e) {
    console.warn("[impresión] error de la app de escritorio:", e);
    return false;
  }
}
