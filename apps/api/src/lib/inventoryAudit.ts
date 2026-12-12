export type AuditLineLike = {
  systemStock: number;
  countedStock: number | null;
  unitCost: number;
};

export type InventoryAuditSummary = {
  totalLines: number;
  countedLines: number;
  uncountedLines: number;
  exactLines: number;
  missingCount: number;
  surplusCount: number;
  missingUnits: number;
  surplusUnits: number;
  missingValue: number;
  surplusValue: number;
  netDiffValue: number;
};

function round2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100;
}

/** Resume conteo físico: líneas contadas, sin contar, faltantes, sobrantes y valorización a costo. */
export function summarizeInventoryAudit(lines: AuditLineLike[]): InventoryAuditSummary {
  let countedLines = 0;
  let uncountedLines = 0;
  let exactLines = 0;
  let missingCount = 0;
  let surplusCount = 0;
  let missingUnits = 0;
  let surplusUnits = 0;
  let missingValue = 0;
  let surplusValue = 0;

  for (const line of lines) {
    if (line.countedStock === null || line.countedStock === undefined) {
      uncountedLines += 1;
      continue;
    }
    countedLines += 1;
    const diff = Math.round((line.countedStock - line.systemStock) * 10000) / 10000;
    const cost = Math.max(0, Number(line.unitCost) || 0);
    if (Math.abs(diff) <= 1e-6) {
      exactLines += 1;
    } else if (diff < 0) {
      missingCount += 1;
      missingUnits += Math.abs(diff);
      missingValue += Math.abs(diff) * cost;
    } else {
      surplusCount += 1;
      surplusUnits += diff;
      surplusValue += diff * cost;
    }
  }

  return {
    totalLines: lines.length,
    countedLines,
    uncountedLines,
    exactLines,
    missingCount,
    surplusCount,
    missingUnits: round2(missingUnits),
    surplusUnits: round2(surplusUnits),
    missingValue: round2(missingValue),
    surplusValue: round2(surplusValue),
    netDiffValue: round2(surplusValue - missingValue),
  };
}

/**
 * ¿Hay que tomar de nuevo la existencia del sistema al guardar este conteo?
 * «Poner» (escribir la cantidad) toma la foto en ese momento; al sumar con el lector solo se toma
 * en el primer escaneo, para que lo vendido entre un escaneo y otro no se cuente dos veces.
 */
export function shouldSnapshotSystemStock(
  mode: "set" | "increment",
  previousCount: number | null,
  nextCount: number | null,
): boolean {
  if (nextCount === null) return false;
  return mode === "set" || previousCount === null;
}

/**
 * Ajuste al finalizar: lo contado menos lo que decía el sistema cuando se contó, aplicado a la
 * existencia de ahora. Así lo vendido o comprado con el conteo abierto se respeta en vez de
 * volverse a contar. Nunca deja la existencia en negativo.
 */
export function auditFinalizeDelta(countedStock: number, stockAtCount: number, currentStock: number): number {
  const raw = countedStock - stockAtCount;
  const floor = -Math.max(0, currentStock);
  return Math.round(Math.max(raw, floor) * 10000) / 10000;
}
