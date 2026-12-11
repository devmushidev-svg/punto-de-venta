export type ConnectionMode = "local" | "cloud";

// URL de la API en la nube fijada en build (Vercel: VITE_API_BASE). Fallback cuando no hay nada en localStorage.
const ENV_API_BASE = (import.meta.env.VITE_API_BASE || "").replace(/\/$/, "");

export function getConnectionMode(): ConnectionMode {
  return localStorage.getItem("pf_connection_mode") === "cloud" ? "cloud" : "local";
}

export function setConnectionMode(mode: ConnectionMode) {
  localStorage.setItem("pf_connection_mode", mode);
}

export function setCloudApiBase(url: string) {
  if (url.trim()) localStorage.setItem("pf_cloud_api_base", url.replace(/\/$/, ""));
  else localStorage.removeItem("pf_cloud_api_base");
}

export function getCloudApiBase(): string {
  return localStorage.getItem("pf_cloud_api_base") || "";
}

const base = () => {
  if (getConnectionMode() === "cloud") {
    return localStorage.getItem("pf_cloud_api_base") || localStorage.getItem("pf_api_base") || ENV_API_BASE;
  }
  return localStorage.getItem("pf_api_base") || ENV_API_BASE;
};

export function setApiBase(url: string) {
  if (url.trim()) localStorage.setItem("pf_api_base", url.replace(/\/$/, ""));
  else localStorage.removeItem("pf_api_base");
}

export function getApiBase(): string {
  return base();
}

export const SESSION_KEY = "pf_session";

export function getSessionToken(apiBase = getApiBase()): string | null {
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as { apiBase?: string; token?: string } | null;
    return session?.apiBase === apiBase && typeof session.token === "string" ? session.token : null;
  } catch {
    return null;
  }
}

export function saveSessionToken(token: string, apiBase: string) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({ apiBase, token }));
  localStorage.removeItem("pf_token");
}

/** Copia de /api/auth/me para no perder la sesión si al recargar no hay internet. */
export const ME_CACHE_KEY = "pf_me_cache";

export function clearSessionToken() {
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem("pf_token");
  localStorage.removeItem(ME_CACHE_KEY);
}

export function apiUrl(path: string): string {
  const b = base();
  if (b) return `${b}${path}`;
  return path;
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
    this.name = "ApiError";
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, headers: h, ...rest } = options;
  const headers = new Headers(h);
  if (!headers.has("Content-Type") && rest.body && typeof rest.body === "string") {
    headers.set("Content-Type", "application/json");
  }
  const apiBase = getApiBase();
  const activeToken = getSessionToken(apiBase);
  if (token && token !== activeToken) throw new ApiError("La conexión o la sesión cambió. Inicia sesión de nuevo.", 401);
  const t = token === null ? null : activeToken;
  if (t) headers.set("Authorization", `Bearer ${t}`);

  const res = await fetch(`${apiBase}${path}`, { ...rest, headers });
  if (!res.ok) {
    let err = res.statusText;
    let code: string | undefined;
    try {
      const j = (await res.json()) as { error?: string; code?: string };
      if (j?.error) err = j.error;
      if (j?.code) code = j.code;
    } catch {
      // Vercel corta antes de llegar a la API los envíos de más de 4.5 MB y responde en inglés
      // (o sin texto en HTTP/2): un respaldo o un Excel grande mostraba un error vacío.
      if (res.status === 413) err = "El archivo es demasiado grande para el servidor (máximo 4.5 MB). Divídalo en partes más pequeñas.";
    }
    if (((res.status === 401 && code === "PERM_STALE") || (res.status === 402 && code === "SUBSCRIPTION_EXPIRED")) && t && t === getSessionToken()) {
      if (code === "SUBSCRIPTION_EXPIRED") sessionStorage.setItem("pf_login_notice", err);
      clearSessionToken();
      window.dispatchEvent(new Event("pf-auth-stale"));
    }
    throw new ApiError(err, res.status, code);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export async function apiDownload(path: string, token?: string | null): Promise<Blob> {
  const headers = new Headers();
  const apiBase = getApiBase();
  const activeToken = getSessionToken(apiBase);
  if (token && token !== activeToken) throw new ApiError("La conexión o la sesión cambió. Inicia sesión de nuevo.", 401);
  const t = token === null ? null : activeToken;
  if (t) headers.set("Authorization", `Bearer ${t}`);
  const res = await fetch(`${apiBase}${path}`, { headers });
  if (!res.ok) {
    let err = res.statusText;
    let code: string | undefined;
    try {
      const j = (await res.json()) as { error?: string; code?: string };
      if (j?.error) err = j.error;
      if (j?.code) code = j.code;
    } catch {
      // Vercel corta antes de llegar a la API los envíos de más de 4.5 MB y responde en inglés
      // (o sin texto en HTTP/2): un respaldo o un Excel grande mostraba un error vacío.
      if (res.status === 413) err = "El archivo es demasiado grande para el servidor (máximo 4.5 MB). Divídalo en partes más pequeñas.";
    }
    if (((res.status === 401 && code === "PERM_STALE") || (res.status === 402 && code === "SUBSCRIPTION_EXPIRED")) && t && t === getSessionToken()) {
      if (code === "SUBSCRIPTION_EXPIRED") sessionStorage.setItem("pf_login_notice", err);
      clearSessionToken();
      window.dispatchEvent(new Event("pf-auth-stale"));
    }
    throw new Error(err);
  }
  return res.blob();
}
