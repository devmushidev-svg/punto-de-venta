/**
 * Vendedores de la empresa: quién atendió cada venta en una caja compartida.
 * Se guardan en OrganizationSettings.generalJson.sellers para no cambiar el
 * esquema de la base. La venta sigue guardando el nombre (Sale.sellerName).
 */

export type Seller = { id: string; name: string; active: boolean };

export class SellerError extends Error {}

export const MAX_SELLER_NAME = 60;

export function normalizeSellerName(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().replace(/\s+/g, " ").slice(0, MAX_SELLER_NAME) : "";
}

const sameName = (a: string, b: string) => a.localeCompare(b, "es", { sensitivity: "base" }) === 0;

export function readSellers(generalJson: string | null | undefined): Seller[] {
  try {
    const raw = (JSON.parse(generalJson || "{}") as { sellers?: unknown }).sellers;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((s): s is Seller => !!s && typeof s.id === "string" && typeof s.name === "string")
      .map((s) => ({ id: s.id, name: normalizeSellerName(s.name), active: s.active !== false }))
      .filter((s) => s.name);
  } catch {
    return [];
  }
}

export function writeSellers(generalJson: string | null | undefined, sellers: Seller[]): string {
  let general: Record<string, unknown> = {};
  try {
    general = JSON.parse(generalJson || "{}") as Record<string, unknown>;
  } catch {
    general = {};
  }
  return JSON.stringify({ ...general, sellers });
}

export function activeSellers(list: Seller[]): Seller[] {
  return list.filter((s) => s.active).sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/** Agrega un vendedor; si ya existía uno quitado con el mismo nombre, lo vuelve a activar. */
export function addSeller(list: Seller[], rawName: unknown, newId: string): { list: Seller[]; seller: Seller } {
  const name = normalizeSellerName(rawName);
  if (!name) throw new SellerError("Escriba el nombre del vendedor");
  const existing = list.find((s) => sameName(s.name, name));
  if (existing?.active) throw new SellerError(`Ya existe el vendedor ${existing.name}`);
  if (existing) {
    const seller = { ...existing, name, active: true };
    return { list: list.map((s) => (s.id === existing.id ? seller : s)), seller };
  }
  const seller = { id: newId, name, active: true };
  return { list: [...list, seller], seller };
}

export function renameSeller(list: Seller[], id: string, rawName: unknown): { list: Seller[]; seller: Seller; oldName: string } {
  const name = normalizeSellerName(rawName);
  if (!name) throw new SellerError("Escriba el nombre del vendedor");
  const current = list.find((s) => s.id === id && s.active);
  if (!current) throw new SellerError("Vendedor no encontrado");
  if (list.some((s) => s.id !== id && s.active && sameName(s.name, name))) throw new SellerError(`Ya existe el vendedor ${name}`);
  const seller = { ...current, name };
  return { list: list.map((s) => (s.id === id ? seller : s)), seller, oldName: current.name };
}

/** Quitar no borra: las ventas pasadas conservan el nombre y el reporte lo sigue mostrando. */
export function removeSeller(list: Seller[], id: string): { list: Seller[]; seller: Seller } {
  const current = list.find((s) => s.id === id && s.active);
  if (!current) throw new SellerError("Vendedor no encontrado");
  const seller = { ...current, active: false };
  return { list: list.map((s) => (s.id === id ? seller : s)), seller };
}

/** Agrupa ventas por vendedor para el reporte; las sin vendedor van juntas al final. */
export function summarizeBySeller(
  rows: { sellerName: string | null; count: number; total: number }[],
): { seller: string; count: number; total: number }[] {
  const map = new Map<string, { seller: string; count: number; total: number }>();
  for (const r of rows) {
    const key = normalizeSellerName(r.sellerName ?? "") || "Sin vendedor";
    const found = [...map.values()].find((v) => sameName(v.seller, key));
    if (found) {
      found.count += r.count;
      found.total += r.total;
    } else map.set(key, { seller: key, count: r.count, total: r.total });
  }
  return [...map.values()]
    .map((v) => ({ ...v, total: Math.round(v.total * 100) / 100 }))
    .sort((a, b) => (a.seller === "Sin vendedor" ? 1 : b.seller === "Sin vendedor" ? -1 : b.total - a.total));
}
