type Environment = Record<string, string | undefined>;

function enabled(value: string | undefined): boolean {
  return ["1", "true", "yes", "si", "sí"].includes((value ?? "").trim().toLowerCase());
}

function validPublicUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
    return url.protocol === "https:" || (local && url.protocol === "http:");
  } catch {
    return false;
  }
}

/**
 * Reglas que deben cumplirse antes de aceptar tráfico en producción.
 * Localhost HTTP se permite para Docker local; cualquier host público exige HTTPS.
 */
export function productionConfigErrors(env: Environment): string[] {
  if (env.NODE_ENV !== "production") return [];

  const errors: string[] = [];
  const databaseUrl = env.DATABASE_URL?.trim() ?? "";
  if (!/^postgres(ql)?:\/\//i.test(databaseUrl)) {
    errors.push("DATABASE_URL debe apuntar a PostgreSQL en producción.");
  }

  const corsOrigins = (env.CORS_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (!corsOrigins.length || corsOrigins.some((origin) => origin === "*" || !validPublicUrl(origin))) {
    errors.push("CORS_ORIGINS es obligatorio y cada origen público debe usar HTTPS (no se permite *).");
  }

  if (!validPublicUrl(env.API_PUBLIC_URL?.trim())) {
    errors.push("API_PUBLIC_URL es obligatorio y debe usar HTTPS, salvo localhost.");
  }

  if (enabled(env.SEED_DEMO) || enabled(env.AUTO_SEED_DEMO_ON_EMPTY)) {
    errors.push("SEED_DEMO y AUTO_SEED_DEMO_ON_EMPTY deben estar desactivados en producción.");
  }

  for (const key of ["DEMO_ADMIN_PASSWORD", "DEMO_CASHIER_PASSWORD", "DEMO_NORMAL_PASSWORD"]) {
    if (env[key]?.trim()) errors.push(`${key} no debe estar definido en producción.`);
  }

  const bootstrapSecret = env.BOOTSTRAP_SECRET?.trim();
  if (bootstrapSecret && bootstrapSecret.length < 32) {
    errors.push("BOOTSTRAP_SECRET debe tener al menos 32 caracteres mientras esté habilitado.");
  }

  if (env.TRUST_PROXY_HOPS !== undefined && !/^[1-9]\d*$/.test(env.TRUST_PROXY_HOPS.trim())) {
    errors.push("TRUST_PROXY_HOPS debe ser un entero positivo.");
  }

  return errors;
}

export function assertProductionConfig(env: Environment = process.env): void {
  const errors = productionConfigErrors(env);
  if (errors.length) {
    throw new Error(`Configuración de producción inválida:\n- ${errors.join("\n- ")}`);
  }
}
