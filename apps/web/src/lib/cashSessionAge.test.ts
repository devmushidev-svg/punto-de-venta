import { describe, expect, it } from "vitest";
import { cashSessionSince } from "./cashSessionAge";

describe("caja abierta después de medianoche", () => {
  const now = new Date(2026, 11, 11, 1, 30);
  it("una caja de hoy muestra solo la hora, sin recordatorio", () => {
    const r = cashSessionSince(new Date(2026, 11, 11, 0, 15), now);
    expect(r.label).toMatch(/^Desde \d/);
    expect(r.warning).toBeNull();
  });
  it("una caja abierta anoche dice «ayer» y no molesta si el turno es normal", () => {
    const r = cashSessionSince(new Date(2026, 11, 10, 18, 0), now);
    expect(r.label).toMatch(/^Desde ayer /);
    expect(r.warning).toBeNull();
  });
  it("una caja olvidada desde hace días muestra la fecha y recuerda cerrarla", () => {
    const r = cashSessionSince(new Date(2026, 11, 8, 8, 0), now);
    expect(r.label).not.toMatch(/ayer/);
    expect(r.warning).toMatch(/65 horas abierta/);
  });
});
