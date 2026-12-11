import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { createHash } from "node:crypto";

const DEV_FALLBACK = "dev-secret-change-me";

/**
 * Secretos que alguna vez estuvieron en este repositorio (`.env.example` y un
 * `.env` versionado hasta abril 2026). Estan publicados en GitHub: quien los
 * lea puede firmar tokens validos. Comprobar solo que JWT_SECRET "existe" no
 * alcanza, porque copiar el ejemplo deja un secreto conocido.
 */
const SECRETOS_PUBLICADOS = new Set([
  DEV_FALLBACK,
  "dev-secret-local-change-me",
  "cambiar-en-produccion-usa-openssl-rand-hex-32",
  "change-me",
  "changeme",
  "secret",
]);

const LARGO_MINIMO = 32;

/** Pura y exportada para poder probar el rechazo sin levantar el proceso. */
export function validateJwtSecret(raw: string | undefined, nodeEnv: string | undefined): string {
  const s = raw?.trim();
  const produccion = nodeEnv === "production";
  if (!s) {
    if (produccion) {
      throw new Error(
        "JWT_SECRET is required in production. Set a long random value (e.g. openssl rand -base64 48)."
      );
    }
    console.warn("[auth] JWT_SECRET not set; using development default. Never deploy with the dev default.");
    return DEV_FALLBACK;
  }
  if (produccion && SECRETOS_PUBLICADOS.has(s.toLowerCase())) {
    throw new Error(
      "JWT_SECRET is a placeholder published in this repository. Anyone could forge tokens. " +
        "Generate a new one: openssl rand -base64 48"
    );
  }
  if (produccion && s.length < LARGO_MINIMO) {
    throw new Error(
      `JWT_SECRET must be at least ${LARGO_MINIMO} characters in production. Generate one: openssl rand -base64 48`
    );
  }
  return s;
}

const SECRET = validateJwtSecret(process.env.JWT_SECRET, process.env.NODE_ENV);
const TOKEN_ALGORITHM = "HS256" as const;
const USERNAME_PATTERN = /^[A-Za-z0-9._@-]{1,64}$/;

export function normalizeUsername(value: unknown): string {
  const username = typeof value === "string" ? value.trim() : "";
  return USERNAME_PATTERN.test(username) ? username.toUpperCase() : "";
}

export type JwtPayload = {
  sub: string;
  orgId: string;
  role: string;
  /** Versión de la sesión al firmar; se invalida si cambia el acceso o la contraseña. */
  permRev?: number;
  /** Permisos efectivos al firmar (P6); ausente en tokens antiguos. */
  perms?: string[];
};

export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, SECRET, { expiresIn: "7d", algorithm: TOKEN_ALGORITHM });
}

export function verifyToken(token: string): JwtPayload {
  const decoded = jwt.verify(token, SECRET, { algorithms: [TOKEN_ALGORITHM] });
  if (typeof decoded !== "object" || typeof decoded.sub !== "string" || !decoded.sub ||
      typeof decoded.orgId !== "string" || !decoded.orgId ||
      typeof decoded.role !== "string" || !decoded.role || typeof decoded.exp !== "number") {
    throw new Error("Sesión inválida");
  }
  const { sub, orgId, role } = decoded;
  const permRev = typeof decoded.permRev === "number" ? decoded.permRev : undefined;
  const rawPerms = decoded.perms;
  const perms = Array.isArray(rawPerms) ? rawPerms.filter((x): x is string => typeof x === "string") : undefined;
  return { sub, orgId, role, permRev, perms };
}

export async function hashPassword(p: string): Promise<string> {
  return bcrypt.hash(p, 10);
}

export async function verifyPassword(p: string, hash: string): Promise<boolean> {
  return bcrypt.compare(p, hash);
}

/**
 * Enlace de un solo uso para poner una contraseña nueva (30 min).
 * Lleva una huella del hash actual: en cuanto la contraseña cambia, el enlace deja de servir.
 */
export function passwordFingerprint(passwordHash: string): string {
  return createHash("sha256").update(passwordHash).digest("hex").slice(0, 16);
}

export function signPasswordResetToken(userId: string, passwordHash: string): string {
  return jwt.sign({ sub: userId, purpose: "pw-reset", fp: passwordFingerprint(passwordHash) }, SECRET, {
    expiresIn: "30m",
    algorithm: TOKEN_ALGORITHM,
  });
}

export function verifyPasswordResetToken(token: string): { userId: string; fingerprint: string } | null {
  try {
    const d = jwt.verify(token, SECRET, { algorithms: [TOKEN_ALGORITHM] });
    if (typeof d !== "object" || d.purpose !== "pw-reset" || typeof d.sub !== "string" || typeof d.fp !== "string") return null;
    return { userId: d.sub, fingerprint: d.fp };
  } catch {
    return null;
  }
}

/**
 * Marca de «computadora de la tienda». Se entrega al entrar bien y vale un año para esa empresa.
 * Con ella, los intentos fallidos de otros lugares (o de otras cajas de la misma conexión) no
 * bloquean a este equipo. No reemplaza la contraseña: solo evita que la tienda quede afuera.
 */
export function signTrustedDevice(orgId: string, deviceId: string): string {
  return jwt.sign({ purpose: "device", org: orgId, dev: deviceId }, SECRET, { expiresIn: "365d", algorithm: TOKEN_ALGORITHM });
}

/**
 * Llave de un solo uso para entrar al sistema justo después de crear la empresa en la página
 * de ventas, sin volver a escribir la contraseña. Dura 15 minutos y no sirve como sesión.
 */
export function signSetupToken(userId: string, orgId: string, nonce: string): string {
  return jwt.sign({ purpose: "setup", usr: userId, org: orgId, jti: nonce }, SECRET, { expiresIn: "15m", algorithm: TOKEN_ALGORITHM });
}

export function verifySetupToken(token: unknown): { userId: string; orgId: string; nonce: string } | null {
  if (typeof token !== "string" || !token || token.length > 2000) return null;
  try {
    const d = jwt.verify(token, SECRET, { algorithms: [TOKEN_ALGORITHM] });
    if (typeof d !== "object" || d.purpose !== "setup" || typeof d.usr !== "string" || typeof d.org !== "string" || typeof d.jti !== "string") return null;
    return { userId: d.usr, orgId: d.org, nonce: d.jti };
  } catch {
    return null;
  }
}

export function verifyTrustedDevice(token: unknown): { orgId: string; deviceId: string } | null {
  if (typeof token !== "string" || !token || token.length > 2000) return null;
  try {
    const d = jwt.verify(token, SECRET, { algorithms: [TOKEN_ALGORITHM] });
    if (typeof d !== "object" || d.purpose !== "device" || typeof d.org !== "string" || typeof d.dev !== "string") return null;
    return { orgId: d.org, deviceId: d.dev };
  } catch {
    return null;
  }
}
