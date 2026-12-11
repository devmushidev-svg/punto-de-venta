/**
 * Controles de cada solicitud que no dependen de la base ni del servidor: viven aparte de index.ts
 * para poder probarlos sin levantar la API (index.ts abre el puerto al cargarse).
 */

/** Importaciones están controladas en el borde para no entregar cuerpos arbitrarios a parsers. */
export const MAX_EXCEL_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_BACKUP_IMPORT_BYTES = 20 * 1024 * 1024;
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
