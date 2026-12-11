import { formatDate, formatTimeOnly } from "./format";

/** Horas abierta a partir de las cuales se recuerda cerrar la caja (un turno largo dura menos). */
export const LONG_OPEN_HOURS = 14;

function dayKey(d: Date): string {
  return d.toLocaleDateString("en-CA");
}

/**
 * La caja ya no se cierra sola a medianoche: sigue abierta hasta que el cajero la cierra.
 * Si viene de otro día se muestra la fecha, y un turno muy largo trae un recordatorio.
 */
export function cashSessionSince(openedAt: string | Date, now: Date = new Date()): { label: string; warning: string | null } {
  const opened = typeof openedAt === "string" ? new Date(openedAt) : openedAt;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const label =
    dayKey(opened) === dayKey(now)
      ? `Desde ${formatTimeOnly(opened)}`
      : dayKey(opened) === dayKey(yesterday)
        ? `Desde ayer ${formatTimeOnly(opened)}`
        : `Desde ${formatDate(opened)}`;
  const hours = Math.floor((now.getTime() - opened.getTime()) / 3_600_000);
  const warning =
    hours >= LONG_OPEN_HOURS
      ? `La caja lleva ${hours} horas abierta. Ciérrela al terminar el turno para cuadrar el efectivo.`
      : null;
  return { label, warning };
}
