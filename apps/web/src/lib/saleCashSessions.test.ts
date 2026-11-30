import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_KEY } from "../api/client";
import { loadSaleCashSessions, openCashSession } from "./saleCashSessions";

const admin = { role: "admin", displayName: "Administrador", username: "admin" };
const cashier = { ...admin, role: "user", username: "cajero" };
const session = { id: "own-session", closedAt: null };
const fetchMock = vi.fn<typeof fetch>();
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => key === SESSION_KEY ? JSON.stringify({ apiBase: "", token: "token" }) : null,
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("sale cash sessions", () => {
  it("recognizes an admin's existing box when the deployed list endpoint is absent", async () => {
    fetchMock.mockResolvedValueOnce(new Response("404 Not Found", { status: 404 }));
    fetchMock.mockResolvedValueOnce(reply(session));
    expect(await loadSaleCashSessions("token", admin)).toEqual([{ id: session.id, user: admin }]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/api/cash-sessions/open", "/api/cash-sessions/current",
    ]);
  });

  it("offers other boxes to an administrator with an open box of their own", async () => {
    const own = { id: session.id, user: admin };
    const other = { id: "other-session", user: cashier };
    fetchMock.mockResolvedValueOnce(reply([other, own]));
    expect(await loadSaleCashSessions("token", admin)).toEqual([own, other]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("requires the administrator to open their own box first", async () => {
    fetchMock.mockResolvedValueOnce(reply([{ id: "other-session", user: cashier }]));
    expect(await loadSaleCashSessions("token", admin)).toEqual([]);
  });

  it("only consults the cashier's own box", async () => {
    fetchMock.mockResolvedValueOnce(reply(session));
    expect(await loadSaleCashSessions("token", cashier)).toEqual([{ id: session.id, user: cashier }]);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/cash-sessions/current");
  });

  it("blocks sales when there is no current box", async () => {
    fetchMock.mockResolvedValueOnce(reply(null));
    expect(await loadSaleCashSessions("token", cashier)).toEqual([]);
  });

  it.each([401, 403, 500])("does not disguise HTTP %i as a missing box", async (status) => {
    fetchMock.mockResolvedValueOnce(reply({ error: "Server error" }, status));
    await expect(loadSaleCashSessions("token", admin)).rejects.toMatchObject({ status });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("opens with the supplied amount and records opt-in", async () => {
    const opened = { ...session, openingCash: 425.50 };
    fetchMock.mockResolvedValueOnce(reply(opened, 201));
    expect(await openCashSession("token", 425.50, true)).toEqual(opened);
    expect(fetchMock.mock.calls[0][1]?.method).toBe("POST");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ openingCash: 425.50, rememberOpeningCash: true });
  });

  it("leaves the stored preference untouched when it could not be loaded", async () => {
    fetchMock.mockResolvedValueOnce(reply({ ...session, openingCash: 500 }, 200));
    await openCashSession("token", 500);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ openingCash: 500 });
  });
});
