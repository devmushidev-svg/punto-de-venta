import { describe, expect, it } from "vitest";
import { calendarDateLocal, formatCalendarDate, localDateInputValue } from "./dateOnly";

describe("calendarDateLocal", () => {
  it("mantiene el día de una fecha ISO aunque incluya hora UTC", () => {
    const value = calendarDateLocal("2026-11-25T00:00:00.000Z");
    expect(value?.getFullYear()).toBe(2026);
    expect(value?.getMonth()).toBe(10);
    expect(value?.getDate()).toBe(25);
  });

  it("rechaza valores que no contienen una fecha de calendario", () => {
    expect(calendarDateLocal("sin-fecha")).toBeNull();
  });
});

describe("localDateInputValue", () => {
  it("usa el día local aunque UTC ya esté en el día siguiente", () => {
    const local = new Date(2026, 10, 21, 19, 30);
    expect(localDateInputValue(local)).toBe("2026-11-21");
  });
});

describe("formatCalendarDate", () => {
  it("prints an authorization date exactly as stored", () => {
    expect(formatCalendarDate("2027-03-16")).toBe("16/03/2027");
  });

  it("rejects malformed calendar dates", () => {
    expect(formatCalendarDate("not-a-date")).toBe("");
    expect(formatCalendarDate("2027-02-30")).toBe("");
  });
});
