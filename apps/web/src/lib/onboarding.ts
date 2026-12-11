/**
 * Asistente de inicio: se guarda en la configuración general de la empresa
 * (`general.onboarding`), así lo ve igual cualquier equipo del administrador.
 */
export const ONBOARDING_VERSION = 1;
export const OPEN_ONBOARDING_EVENT = "pf-open-onboarding";

export type OnboardingState = {
  version: number;
  completedAt?: string;
  skippedAt?: string;
};

export function parseOnboarding(value: unknown): OnboardingState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  return {
    version: typeof o.version === "number" ? o.version : 0,
    completedAt: typeof o.completedAt === "string" ? o.completedAt : undefined,
    skippedAt: typeof o.skippedAt === "string" ? o.skippedAt : undefined,
  };
}

/** Se abre solo cuando la empresa nunca lo terminó ni lo saltó. */
export function shouldAutoOpenOnboarding(value: unknown): boolean {
  const state = parseOnboarding(value);
  return !state || (!state.completedAt && !state.skippedAt);
}

/** La tarjeta de Inicio sigue visible hasta que se termina (saltarlo no cuenta). */
export function isOnboardingPending(value: unknown): boolean {
  return !parseOnboarding(value)?.completedAt;
}

export function openOnboarding() {
  window.dispatchEvent(new Event(OPEN_ONBOARDING_EVENT));
}
