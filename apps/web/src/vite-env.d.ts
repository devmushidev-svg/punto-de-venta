/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

interface ImportMetaEnv {
  readonly VITE_APP_BUILD?: string;
  readonly VITE_API_BASE?: string;
  /** Solo pruebas: cada cuánto busca versión nueva (por defecto 15 min). */
  readonly VITE_SW_CHECK_MS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
