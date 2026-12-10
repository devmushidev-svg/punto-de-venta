/**
 * Ventana deslizante para frenar fuerza bruta en /auth/login.
 *
 * Los intentos fallidos se guardan en la tabla "LoginFailure" para que el límite
 * valga igual en todas las instancias de Vercel (cada instancia tiene su propia
 * memoria y se reinicia seguido). Si la base no responde o la tabla no se puede
 * crear, se usa la memoria del proceso como antes: nunca se bloquea a todos ni se
 * rompe el inicio de sesión por un fallo de este contador.
 */
import { randomUUID } from "node:crypto";
import { prisma } from "./prisma.js";

const WINDOW_MS = 15 * 60 * 1000;

function maxFails(): number {
  const n = Number(process.env.LOGIN_RATE_MAX_FAILS);
  return Number.isFinite(n) && n > 0 ? n : 12;
}

/* ---------- Respaldo en memoria (también para pruebas: LOGIN_RATE_STORE=memory) ---------- */

const failureTimestamps = new Map<string, number[]>();

function prune(key: string): number[] {
  const now = Date.now();
  const arr = (failureTimestamps.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  failureTimestamps.set(key, arr);
  return arr;
}

const memoryStore = {
  count: (key: string) => prune(key).length,
  register: (key: string) => {
    const arr = prune(key);
    arr.push(Date.now());
    failureTimestamps.set(key, arr);
    return arr.length;
  },
  clear: (key: string) => {
    failureTimestamps.delete(key);
  },
};

/* ---------- Base de datos ---------- */

// shortcut: igual que AuditLog, la API crea su propia tabla la primera vez (sin SQL manual en Supabase).
// La misma definición está en prisma/schema.prisma (model LoginFailure).
let ensured: Promise<void> | null = null;
function ensureLoginFailureTable(): Promise<void> {
  ensured ??= (async () => {
    await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "LoginFailure" (
      "id" TEXT NOT NULL,
      "key" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "LoginFailure_pkey" PRIMARY KEY ("id")
    )`);
    await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "LoginFailure_key_createdAt_idx" ON "LoginFailure"("key", "createdAt")`);
    // Supabase expone las tablas de public por su API REST: sin políticas, RLS deja todo cerrado.
    await prisma.$executeRawUnsafe(`ALTER TABLE "LoginFailure" ENABLE ROW LEVEL SECURITY`);
  })().catch((e) => {
    ensured = null;
    throw e;
  });
  return ensured;
}

function windowStart(): Date {
  return new Date(Date.now() - WINDOW_MS);
}

const dbStore = {
  async count(key: string): Promise<number> {
    await ensureLoginFailureTable();
    const rows = await prisma.$queryRaw<{ n: bigint | number }[]>`
      SELECT COUNT(*) AS n FROM "LoginFailure" WHERE "key" = ${key} AND "createdAt" > ${windowStart()}`;
    return Number(rows[0]?.n ?? 0);
  },
  async register(key: string): Promise<number> {
    await ensureLoginFailureTable();
    await prisma.$executeRaw`INSERT INTO "LoginFailure" ("id", "key") VALUES (${randomUUID()}, ${key})`;
    // Limpieza barata: lo vencido de esta misma llave.
    await prisma.$executeRaw`DELETE FROM "LoginFailure" WHERE "key" = ${key} AND "createdAt" <= ${windowStart()}`;
    return dbStore.count(key);
  },
  async clear(key: string): Promise<void> {
    await ensureLoginFailureTable();
    await prisma.$executeRaw`DELETE FROM "LoginFailure" WHERE "key" = ${key}`;
  },
};

let warnedFallback = false;
async function withStore<T>(useDb: () => Promise<T>, useMemory: () => T): Promise<T> {
  if (process.env.LOGIN_RATE_STORE === "memory") return useMemory();
  try {
    return await useDb();
  } catch (e) {
    if (!warnedFallback) {
      warnedFallback = true;
      console.warn("[loginRateLimit] La base no respondió; se usa el contador en memoria.", e);
    }
    return useMemory();
  }
}

const ipKey = (ip: string) => `ip:${ip}`;

/**
 * IP del cliente para el limite de intentos.
 *
 * `X-Forwarded-For` es una lista: cada proxy AGREGA al final la IP de quien le
 * hablo. Lo que viene al principio lo escribe el propio cliente. Antes se usaba
 * la primera entrada, asi que rotar la cabecera daba intentos ilimitados.
 * Ahora se toma la ultima, que es la que puso el proxy de confianza mas cercano
 * (Railway/Vercel). `TRUST_PROXY_HOPS` permite ajustar si hay mas de un proxy.
 */
export function clientIpFromHeaders(getHeader: (name: string) => string | undefined): string {
  const xf = getHeader("x-forwarded-for");
  if (xf) {
    const parts = xf.split(",").map((p) => p.trim()).filter(Boolean);
    const hops = Math.max(1, Math.trunc(Number(process.env.TRUST_PROXY_HOPS) || 1));
    const ip = parts[Math.max(0, parts.length - hops)];
    if (ip) return ip;
  }
  const realIp = getHeader("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

export async function isLoginBlocked(ip: string): Promise<boolean> {
  const key = ipKey(ip);
  return (await withStore(() => dbStore.count(key), () => memoryStore.count(key))) >= maxFails();
}

export async function isLoginKeyBlocked(key: string, limit = maxFails()): Promise<boolean> {
  return (await withStore(() => dbStore.count(key), () => memoryStore.count(key))) >= limit;
}

/** Tras credenciales inválidas; devuelve true si ya está bloqueado para esta petición. */
export async function registerLoginFailure(ip: string): Promise<boolean> {
  const key = ipKey(ip);
  return (await withStore(() => dbStore.register(key), () => memoryStore.register(key))) >= maxFails();
}

export async function registerLoginKeyFailure(key: string, limit = maxFails()): Promise<boolean> {
  return (await withStore(() => dbStore.register(key), () => memoryStore.register(key))) >= limit;
}

/** Limite por cuenta (empresa + usuario) sin importar la IP: frena ataques repartidos entre muchas IPs. */
export function accountLoginLimit(): number {
  return maxFails() * 3;
}

export async function clearLoginFailures(ip: string): Promise<void> {
  const key = ipKey(ip);
  await withStore(() => dbStore.clear(key), () => memoryStore.clear(key));
}

export async function clearLoginKeyFailures(key: string): Promise<void> {
  await withStore(() => dbStore.clear(key), () => memoryStore.clear(key));
}
