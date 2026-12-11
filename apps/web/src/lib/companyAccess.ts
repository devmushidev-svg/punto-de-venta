/**
 * Enlace propio de cada empresa: <app>/e/<código>.
 *
 * Al abrirlo, el equipo recuerda la empresa (localStorage) y la pantalla de entrada solo pide
 * usuario y contraseña. Sirve igual en el navegador, en la app instalada (PWA) y en la app de
 * Windows, porque las tres guardan los datos del sitio en el equipo.
 */
import { apiFetch, apiUrl } from "../api/client";

export const ORG_CODE_KEY = "pf_org_code";

export type PublicCompany = { slug: string; name: string; logoUrl: string | null };

/** Acepta el enlace completo (…/e/código o …?empresa=código) o el código solo. */
export function parseCompanyInput(raw: string): string {
  const text = raw.trim();
  if (!text) return "";
  const fromPath = text.match(/\/e\/([^/?#\s]+)/i);
  if (fromPath) return decodeURIComponent(fromPath[1]!).toLowerCase();
  const fromQuery = text.match(/[?&]empresa=([^&#\s]+)/i);
  if (fromQuery) return decodeURIComponent(fromQuery[1]!).toLowerCase();
  if (/^https?:\/\//i.test(text) || text.includes("/")) return "";
  return text.toLowerCase();
}

export function companyLinkFor(slug: string, origin = window.location.origin): string {
  return `${origin}/e/${encodeURIComponent(slug)}`;
}

export function rememberCompany(slug: string): void {
  localStorage.setItem(ORG_CODE_KEY, slug);
}

export function rememberedCompany(): string {
  return localStorage.getItem(ORG_CODE_KEY) ?? "";
}

export function forgetCompany(): void {
  localStorage.removeItem(ORG_CODE_KEY);
}

export async function fetchPublicCompany(slug: string): Promise<PublicCompany> {
  return apiFetch<PublicCompany>(`/auth/empresas/${encodeURIComponent(slug)}`, { token: null });
}

export function companyLogoSrc(url: string | null | undefined): string {
  const u = (url ?? "").trim();
  if (!u) return "";
  return u.startsWith("/") ? apiUrl(u) : u;
}

/**
 * Descarga directa del instalador de Windows desde la dirección del propio sistema: el
 * navegador baja el .exe sin abrir ninguna otra página. La redirección al archivo vive en
 * apps/web/vercel.json (actualizarla al publicar una versión nueva del instalador).
 */
export const WINDOWS_APP_URL = "/descargar/windows";

/**
 * Marca de «computadora de la tienda» que da la API al entrar bien (una por empresa).
 * Con ella este equipo no queda bloqueado por intentos fallidos hechos desde otros lugares.
 * Se conserva al cerrar sesión: es del equipo, no del usuario.
 */
const TRUSTED_DEVICE_KEY = "pf_trusted_devices";

function readTrustedDevices(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(TRUSTED_DEVICE_KEY) ?? "{}") as unknown;
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function trustedDeviceFor(slug: string | undefined): string | undefined {
  return slug ? readTrustedDevices()[slug.toLowerCase()] : undefined;
}

export function saveTrustedDevice(slug: string, token: string | undefined): void {
  if (!token) return;
  localStorage.setItem(TRUSTED_DEVICE_KEY, JSON.stringify({ ...readTrustedDevices(), [slug.toLowerCase()]: token }));
}
