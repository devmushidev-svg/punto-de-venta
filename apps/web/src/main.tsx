import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import App from "./App";
import { AppUpdater } from "./components/AppUpdater";
import "./index.css";
import { applyStoredTheme } from "./theme/pfTheme";
import { ThemeProvider } from "./theme/ThemeProvider";
import { startErrorMonitoring } from "./lib/errorMonitoring";
import "./lib/installPrompt";

startErrorMonitoring();
applyStoredTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <App />
          <AppUpdater />
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </StrictMode>
);
