import { ApiError } from "../api/client";

/**
 * Qué hacer cuando /api/auth/me falla al abrir la app.
 * Antes cualquier falla (sin internet, servidor caído) borraba la sesión: al recargar sin
 * conexión la cajera quedaba fuera aunque las ventas sin conexión funcionan.
 * Devuelve la copia guardada si la falla no es del servidor rechazando la sesión (401/403)
 * y la copia es de este mismo token; si no, null (hay que cerrar la sesión).
 */
export function cachedMeOnFailure<T extends { user?: unknown; organization?: unknown }>(
  error: unknown,
  token: string,
  cacheRaw: string | null,
): T | null {
  if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return null;
  try {
    const cached = JSON.parse(cacheRaw || "null") as { token?: string; me?: T } | null;
    return cached?.token === token && cached.me?.user && cached.me.organization ? cached.me : null;
  } catch {
    return null;
  }
}
