/**
 * Respaldos comprimidos con gzip. Vercel no acepta ni entrega más de 4.5 MB por solicitud;
 * comprimido, un respaldo ocupa unas diez veces menos. Los respaldos .json de antes se siguen leyendo.
 */

function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/** Texto del respaldo, venga comprimido (.json.gz) o no (.json). */
export async function readBackupText(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!isGzip(bytes)) return new TextDecoder().decode(bytes);
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Este navegador no puede abrir respaldos comprimidos. Actualícelo e intente de nuevo.");
  }
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
}

/** Cuerpo de la solicitud: comprimido si el navegador puede; si no, JSON normal como antes. */
export async function backupRequestBody(value: unknown): Promise<{ body: BodyInit; headers: Record<string, string> }> {
  const json = JSON.stringify(value);
  if (typeof CompressionStream === "undefined") return { body: json, headers: { "Content-Type": "application/json" } };
  const body = await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
  return { body, headers: { "Content-Type": "application/gzip" } };
}
