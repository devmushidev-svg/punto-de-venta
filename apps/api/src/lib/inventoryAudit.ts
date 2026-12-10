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
