/** Bloqueo de pantalla guardado en el equipo: recargar la página (Ctrl+R) no lo quita. */
export const SCREEN_LOCK_KEY = "pf_screen_locked";

export function isScreenLockSaved(): boolean {
  try {
    return localStorage.getItem(SCREEN_LOCK_KEY) !== null;
  } catch {
    return false;
  }
}

export function saveScreenLock(locked: boolean): void {
  try {
    if (locked) localStorage.setItem(SCREEN_LOCK_KEY, "1");
    else localStorage.removeItem(SCREEN_LOCK_KEY);
  } catch {
    /* sin almacenamiento: el bloqueo vale solo mientras la página siga abierta */
  }
}
