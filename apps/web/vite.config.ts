import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const viteAppBuild =
  process.env.VITE_APP_BUILD?.trim() ||
  `dev ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;

export default defineConfig({
  define: {
    "import.meta.env.VITE_APP_BUILD": JSON.stringify(viteAppBuild),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // "prompt": la app decide cuándo aplicar la versión nueva (components/AppUpdater.tsx),
      // sola fuera de una venta y con aviso dentro de ella.
      registerType: "prompt",
      // Íconos (192/512/maskable/apple-touch) generados desde el SVG de marca.
      pwaAssets: { image: "public/favicon.svg" },
      manifest: {
        name: "Cabal — Sistema de caja",
        short_name: "Cabal",
        description: "Sistema de caja para tu negocio",
        lang: "es",
        theme_color: "#eef1ee",
        background_color: "#eef1ee",
        // Escritorio: sin barra de título del navegador; la cabecera propia ocupa ese espacio.
        display_override: ["window-controls-overlay", "standalone"],
        display: "standalone",
        start_url: "/",
        scope: "/",
      },
      workbox: {
        importScripts: ["remove-legacy-catalog-cache.js"],
        // SPA: rutas de cliente sirven index.html offline; las del backend nunca caen aquí.
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api/, /^\/auth/, /^\/uploads/, /^\/health/, /^\/descargar\//],
        // La navegación offline solo conserva archivos públicos del frontend.
        // Las respuestas de la API pueden pertenecer a empresas distintas en el mismo navegador.
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/auth": "http://localhost:3001",
      "/api": "http://localhost:3001",
      "/health": "http://localhost:3001",
    },
  },
  preview: {
    port: 4173,
    proxy: {
      "/auth": "http://localhost:3001",
      "/api": "http://localhost:3001",
      "/health": "http://localhost:3001",
    },
  },
});
