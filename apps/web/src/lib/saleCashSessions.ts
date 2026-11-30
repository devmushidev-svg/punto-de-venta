import { ApiError, apiFetch } from "../api/client";

type CashUser = { role: string; displayName: string; username: string };
type CashSession = { id: string; closedAt: string | null; openingCash: number };
export type CashSessionOption = {
  id: string;
  user: { displayName: string; username: string };
};

async function currentSession(token: string, user: CashUser): Promise<CashSessionOption[]> {
  const session = await apiFetch<CashSession | null>("/api/cash-sessions/current", { token });
  return session && !session.closedAt ? [{ id: session.id, user }] : [];
}

export async function loadSaleCashSessions(token: string, user: CashUser): Promise<CashSessionOption[]> {
  if (user.role === "admin") {
    try {
      const sessions = await apiFetch<CashSessionOption[]>("/api/cash-sessions/open", { token });
      const own = sessions.find((session) => session.user.username === user.username);
      return own ? [own, ...sessions.filter((session) => session.id !== own.id)] : [];
    } catch (error) {
      // La API anterior ofrece la caja propia, pero no el listado de cajas.
      if (!(error instanceof ApiError) || error.status !== 404) throw error;
    }
  }
  return currentSession(token, user);
}

export function openCashSession(token: string, openingCash: number, rememberOpeningCash?: boolean) {
  return apiFetch<CashSession>("/api/cash-sessions/open", {
    method: "POST",
    token,
    body: JSON.stringify({ openingCash, rememberOpeningCash }),
  });
}
