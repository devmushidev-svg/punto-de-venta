/** Convierte una fecha de calendario de la API sin desplazarla por zona horaria. */
export function calendarDateLocal(value: string): Date | null {
  const day = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const parsed = new Date(`${day}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

/** Valor YYYY-MM-DD usando el calendario local, no la fecha UTC. */
export function localDateInputValue(value = new Date()): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}

/** Formats a stored YYYY-MM-DD without parsing it as UTC or shifting its day. */
export function formatCalendarDate(value: string): string {
  const day = value.slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, date));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== date) return "";
  return `${match[3]}/${match[2]}/${match[1]}`;
}
