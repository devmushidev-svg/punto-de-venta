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
