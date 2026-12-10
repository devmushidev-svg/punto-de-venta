/**
 * Botón «Instalar en esta computadora» (PWA). Chrome y Edge avisan con `beforeinstallprompt`
 * cuando el sitio se puede instalar; el evento se guarda para lanzarlo al tocar el botón.
 * Instalar así no pide permisos de administrador de Windows.
 */
import { useEffect, useState } from "react";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let deferred: InstallEvent | null = null;
const listeners = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallEvent;
    listeners.forEach((l) => l());
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    listeners.forEach((l) => l());
  });
}

export function isRunningInstalled(): boolean {
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    window.matchMedia?.("(display-mode: window-controls-overlay)").matches ||
    Boolean((window as unknown as { multiposDesktop?: unknown }).multiposDesktop)
  );
}

export function useInstallPrompt(): { canInstall: boolean; install: () => Promise<boolean> } {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return {
    canInstall: deferred !== null,
    install: async () => {
      if (!deferred) return false;
      const e = deferred;
      await e.prompt();
      const choice = await e.userChoice;
      if (choice.outcome === "accepted") deferred = null;
      listeners.forEach((l) => l());
      return choice.outcome === "accepted";
    },
  };
}
