export type RecentOperator = {
  orgId: string;
  orgSlug: string;
  orgName: string;
  username: string;
  displayName: string;
  role: string;
  lastUsedAt: string;
};

const STORAGE_KEY = "pf_recent_operators_v1";
const MAX_RECENT = 6;

function normalizeKey(orgSlugOrId: string, username: string): string {
  return `${orgSlugOrId.trim().toLowerCase()}::${username.trim().toLowerCase()}`;
}

export function readRecentOperators(): RecentOperator[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentOperator =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof (item as RecentOperator).orgId === "string" &&
          typeof (item as RecentOperator).username === "string" &&
          (item as RecentOperator).username.trim().length > 0 &&
          typeof (item as RecentOperator).displayName === "string",
      )
      .map((item) => ({
        ...item,
        orgSlug: typeof item.orgSlug === "string" ? item.orgSlug : "",
      }))
      .slice(0, MAX_RECENT);
  } catch {
    return [];
  }
}

export function saveRecentOperator(input: {
  orgId: string;
  orgSlug: string;
  orgName: string;
  username: string;
  displayName: string;
  role: string;
}): RecentOperator[] {
  const username = input.username.trim();
  const orgSlug = input.orgSlug.trim().toLowerCase();
  if (!input.orgId || !username) return readRecentOperators();
  const entry: RecentOperator = {
    orgId: input.orgId,
    orgSlug,
    orgName: input.orgName.trim() || orgSlug || "Empresa",
    username,
    displayName: input.displayName.trim() || username,
    role: input.role || "cajero",
    lastUsedAt: new Date().toISOString(),
  };
  const key = normalizeKey(entry.orgSlug || entry.orgId, entry.username);
  const existing = readRecentOperators().filter(
    (op) => normalizeKey(op.orgSlug || op.orgId, op.username) !== key && normalizeKey(op.orgId, op.username) !== normalizeKey(entry.orgId, entry.username),
  );
  const next = [entry, ...existing].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* almacenamiento local no disponible */
  }
  return next;
}

export function removeRecentOperator(orgId: string, username: string): RecentOperator[] {
  const target = normalizeKey(orgId, username);
  const next = readRecentOperators().filter((op) => normalizeKey(op.orgId, op.username) !== target);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* almacenamiento local no disponible */
  }
  return next;
}

export function operatorInitials(displayName: string, username: string): string {
  const parts = displayName.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  const source = parts[0] || username.trim() || "US";
  return source.slice(0, 2).toUpperCase();
}

export function roleDisplayLabel(role: string): string {
  if (role === "admin") return "Administrador";
  if (role === "vendedor") return "Vendedor";
  if (role === "cajero") return "Cajero";
  return role || "Operador";
}
