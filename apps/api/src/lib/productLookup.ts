export type ProductCodeCandidate = {
  sku?: string | null;
  barcode?: string | null;
  quickCode?: string | null;
  active?: boolean;
  productType?: string | null;
};

export function normalizeLookupCode(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

export function matchesExactProductCode(product: ProductCodeCandidate, rawCode: string): boolean {
  const code = normalizeLookupCode(rawCode);
  if (!code) return false;
  return (
    normalizeLookupCode(product.sku) === code ||
    normalizeLookupCode(product.barcode) === code ||
    normalizeLookupCode(product.quickCode) === code
  );
}

export function filterExactPosProductMatches<T extends ProductCodeCandidate>(
  products: T[],
  rawCode: string,
): T[] {
  return products.filter(
    (product) =>
      product.active !== false &&
      product.productType !== "INSUMO" &&
      matchesExactProductCode(product, rawCode),
  );
}

type CodeOwner = { sku: string; name: string };

/**
 * Códigos (SKU, código de barras, código rápido) ya usados por productos activos.
 * Las importaciones de Excel no revisaban: un código de barras repetido hacía que
 * el escáner agregara cualquiera de los dos productos.
 */
export function createProductCodeRegistry(
  products: { sku: string; name: string; barcode?: string | null; quickCode?: string | null; active?: boolean }[],
) {
  const owners = new Map<string, CodeOwner>();
  for (const p of products) {
    if (p.active === false) continue;
    for (const value of [p.sku, p.barcode, p.quickCode]) {
      const key = normalizeLookupCode(value);
      if (key && !owners.has(key)) owners.set(key, { sku: p.sku, name: p.name });
    }
  }
  return {
    /** Si otro producto ya usa el código devuelve su nombre; si no, lo reserva para este SKU y devuelve null. */
    claim(code: string | null | undefined, sku: string, name: string): string | null {
      const key = normalizeLookupCode(code);
      if (!key) return null;
      const owner = owners.get(key);
      if (owner && owner.sku !== sku) return owner.name;
      owners.set(key, { sku, name });
      return null;
    },
  };
}
