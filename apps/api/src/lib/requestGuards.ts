import { gunzipSync } from "node:zlib";

/**
 * Controles de cada solicitud que no dependen de la base ni del servidor: viven aparte de index.ts
 * para poder probarlos sin levantar la API (index.ts abre el puerto al cargarse).
 */

/** Importaciones están controladas en el borde para no entregar cuerpos arbitrarios a parsers. */
export const MAX_EXCEL_IMPORT_BYTES = 10 * 1024 * 1024;
// Medido sin comprimir. Comprimido ocupa unas 10 veces menos y cabe en los 4.5 MB de Vercel.
export const MAX_BACKUP_IMPORT_BYTES = 40 * 1024 * 1024;
export const MAX_TRANSFER_IMPORT_BYTES = 2 * 1024 * 1024;

/**
 * Tamaño máximo del cuerpo. Antes no había límite: un cliente con 30 MB en «notas» quedaba
 * guardado tal cual. Importaciones, respaldos y sincronización tienen su propio tope
 * (que además revisan dentro de la ruta); el resto de la API no necesita más de 1 MB.
 */
export function maxBodyBytesFor(path: string): number {
  if (path.startsWith("/api/backup/import")) return MAX_BACKUP_IMPORT_BYTES + 1024 * 1024;
  if (path.startsWith("/api/import/")) return MAX_EXCEL_IMPORT_BYTES + 1024 * 1024;
  if (path.startsWith("/api/sync/")) return 8 * 1024 * 1024;
  if (path.includes("/import")) return MAX_TRANSFER_IMPORT_BYTES + 256 * 1024;
  return 1024 * 1024;
}

export function isAllowedLogoUrl(value: string): boolean {
  return (
    /^data:image\/(?:png|jpe?g);base64,[A-Za-z0-9+/]+={0,2}$/i.test(value) ||
    /^\/uploads\/logos\/[a-zA-Z0-9_-][a-zA-Z0-9._-]*$/.test(value) ||
    /^https?:\/\/[^\s"'<>\\]+$/i.test(value)
  );
}

/**
 * Un id que llega como objeto ({"in": [...]}, {"not": ""}) se convierte en un filtro de Prisma
 * dentro de `where: { id: line.productId }`. Las consultas siguen limitadas a la empresa, pero
 * no hay razón para aceptarlo: los ids son texto. Devuelve la ruta del primer id inválido.
 */
export function findNonScalarId(value: unknown, path = "", depth = 0): string | null {
  if (depth > 8 || value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const found = findNonScalarId(value[i], `${path}[${i}]`, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const [key, child] of Object.entries(value)) {
    const childPath = path ? `${path}.${key}` : key;
    if ((key === "id" || /Id$/.test(key)) && child !== null && typeof child === "object") return childPath;
    if ((key === "ids" || /Ids$/.test(key)) && Array.isArray(child) && child.some((v) => v !== null && typeof v === "object")) return childPath;
    const found = findNonScalarId(child, childPath, depth + 1);
    if (found) return found;
  }
  return null;
}

export type GzipJsonResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; status: 400 | 413; error: string };

/**
 * Cuerpo JSON comprimido con gzip (Content-Type: application/gzip). Vercel corta los envíos de más
 * de 4.5 MB; comprimido, un respaldo ocupa unas diez veces menos. El tope se mide ya descomprimido,
 * para que un archivo pequeño que se infla a gigas no tumbe el servidor.
 */
export function parseGzipJsonBody(bytes: Uint8Array, maxBytes: number): GzipJsonResult {
  let text: string;
  try {
    text = gunzipSync(bytes, { maxOutputLength: maxBytes }).toString("utf8");
  } catch (e) {
    if (e instanceof RangeError) {
      return { ok: false, status: 413, error: `El respaldo descomprimido excede el límite de ${Math.round(maxBytes / 1024 / 1024)} MB.` };
    }
    return { ok: false, status: 400, error: "El archivo comprimido está dañado o no es un respaldo." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, status: 400, error: "El cuerpo de la solicitud no es JSON válido" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: "El cuerpo de la solicitud debe ser un objeto JSON" };
  }
  const badId = findNonScalarId(parsed);
  if (badId) return { ok: false, status: 400, error: `${badId} debe ser un identificador (texto)` };
  return { ok: true, value: parsed as Record<string, unknown> };
}

/** Correo con forma de correo: algo@dominio.tld, sin espacios ni caracteres que rompan un encabezado. */
export function isValidEmail(value: string): boolean {
  return value.length <= 200 && /^[^\s@<>"'(),;:\\]+@[^\s@<>"'(),;:\\]+\.[A-Za-z]{2,}$/.test(value);
}

/** RTN comparable: sin espacios ni guiones. «0801-1999-123456» y «08011999123456» son el mismo. */
export function taxIdKey(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\s-]/g, "").toUpperCase() : "";
}

/** RTN que varios negocios usan para «cualquier cliente» (solo ceros o nueves): no cuenta como duplicado. */
export function isGenericTaxId(key: string): boolean {
  return key.length === 0 || /^(\d)\1*$/.test(key);
}
