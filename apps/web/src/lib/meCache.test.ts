import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { cachedMeOnFailure } from "./meCache";

const me = { user: { id: "u1" }, organization: { id: "o1" } };
const cache = JSON.stringify({ token: "tok-1", me });

describe("cachedMeOnFailure", () => {
  it("sin internet usa la copia guardada del mismo token", () => {
    expect(cachedMeOnFailure(new TypeError("Failed to fetch"), "tok-1", cache)).toEqual(me);
  });
  it("con el servidor caído (500) también la usa", () => {
    expect(cachedMeOnFailure(new ApiError("Error interno", 500), "tok-1", cache)).toEqual(me);
  });
  it("si el servidor rechaza la sesión (401/403) no la usa", () => {
    expect(cachedMeOnFailure(new ApiError("Token inválido", 401), "tok-1", cache)).toBeNull();
    expect(cachedMeOnFailure(new ApiError("Sin permiso", 403), "tok-1", cache)).toBeNull();
  });
  it("no usa la copia de otro token ni una copia dañada", () => {
    expect(cachedMeOnFailure(new TypeError("x"), "tok-2", cache)).toBeNull();
    expect(cachedMeOnFailure(new TypeError("x"), "tok-1", "{no es json")).toBeNull();
    expect(cachedMeOnFailure(new TypeError("x"), "tok-1", null)).toBeNull();
  });
});
