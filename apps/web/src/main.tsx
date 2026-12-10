import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { AppUpdater } from "./components/AppUpdater";
import "./index.css";
import { applyStoredTheme } from "./theme/pfTheme";
import { ThemeProvider } from "./theme/ThemeProvider";
import { reloadOnceForNewVersion, startErrorMonitoring } from "./lib/errorMonitoring";
import "./lib/installPrompt";

startErrorMonitoring();
// Pestaña abierta durante una publicación: la parte nueva ya no existe, se recarga una vez.
window.addEventListener("vite:preloadError", (event) => {
  if (reloadOnceForNewVersion()) event.preventDefault();
});
applyStoredTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppErrorBoundary>
      <BrowserRouter>
        <ThemeProvider>
          <AuthProvider>
            <App />
            <AppUpdater />
          </AuthProvider>
        </ThemeProvider>
      </BrowserRouter>
    </AppErrorBoundary>
  </StrictMode>
);
