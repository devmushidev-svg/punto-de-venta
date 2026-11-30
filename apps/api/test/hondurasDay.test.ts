import { describe, expect, it } from "vitest";
import { dayBounds, hnDayEnd, hnDayStart } from "../src/index.js";

// 29/11 a las 11:48 p. m. en Honduras es 30/11 05:48 en UTC.
const nightSale = new Date("2026-11-30T05:48:00Z");

describe("día calendario de Honduras", () => {
  it("una venta de las 11:48 p. m. cae en su día local", () => {
    expect(nightSale >= hnDayStart("2026-11-29") && nightSale <= hnDayEnd("2026-11-29")).toBe(true);
    expect(nightSale >= hnDayStart("2026-11-30")).toBe(false);
  });

  it("dayBounds usa el día de Honduras aunque el servidor esté en UTC", () => {
    const { start, end } = dayBounds(nightSale);
    expect(start.toISOString()).toBe("2026-11-29T06:00:00.000Z");
    expect(end.toISOString()).toBe("2026-11-30T05:59:59.999Z");
  });
});
