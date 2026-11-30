// MultiPOS para Windows: abre la misma app web en una ventana propia y le da
// impresión directa (sin diálogo) en la impresora que se elija para cada documento.
const { app, BrowserWindow, ipcMain, Menu, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { printJob, sampleTicketHtml, ticketWidth } = require("./printing");

const DEFAULTS = {
  appUrl: "https://pos-system-with-supabase.vercel.app",
  ticketPrinter: "",
  cartaPrinter: "",
  ticketWidthMm: 80,
  printerSetupShown: false,
};

const ICON = path.join(__dirname, "build", "icon.png");
let config = { ...DEFAULTS };
let mainWindow = null;
let settingsWindow = null;

const configPath = () => path.join(app.getPath("userData"), "config.json");

function loadConfig() {
  try {
    config = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(configPath(), "utf8")) };
  } catch {
    config = { ...DEFAULTS };
  }
}

function saveConfig(patch) {
  config = { ...config, ...patch };
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  // La dirección de fábrica no se guarda: si cambia en una versión nueva, las PCs la toman.
  const { appUrl: url, ...rest } = config;
  fs.writeFileSync(configPath(), JSON.stringify(url === DEFAULTS.appUrl ? rest : config, null, 2));
}

/** Dirección de la app. MULTIPOS_URL (solo desarrollo) no se guarda nunca en config.json. */
const appUrl = () => process.env.MULTIPOS_URL || config.appUrl;
const appOrigin = () => new URL(appUrl()).origin;

function isAppUrl(url) {
  try {
    return new URL(url).origin === appOrigin();
  } catch {
    return false;
  }
}

/** Enlaces de fuera (WhatsApp, ayuda, etc.) se abren en el navegador normal. */
function openExternal(url) {
  if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) void shell.openExternal(url);
}

const secureWebPreferences = (preload) => ({
  preload,
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  spellcheck: false,
});

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    title: "MultiPOS",
    icon: ICON,
    autoHideMenuBar: true,
    backgroundColor: "#f5f1ec",
    webPreferences: secureWebPreferences(path.join(__dirname, "preload.js")),
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow.maximize();
    mainWindow.show();
    if (!config.printerSetupShown) {
      saveConfig({ printerSetupShown: true });
      openSettingsWindow();
    }
  });

  const wc = mainWindow.webContents;
  wc.on("did-fail-load", (_e, code, _desc, url, isMainFrame) => {
    // -3 = navegación cancelada (normal). Sin internet y sin caché: pantalla para reintentar.
    if (isMainFrame && code !== -3 && isAppUrl(url)) {
      void mainWindow.loadFile(path.join(__dirname, "offline.html"), { query: { url: appUrl() } });
    }
  });
  wc.on("will-navigate", (e, url) => {
    if (isAppUrl(url) || url.startsWith("file:")) return;
    e.preventDefault();
    openExternal(url);
  });
  wc.setWindowOpenHandler(({ url }) => {
    // Reportes de la app (blob:) y páginas propias abren en ventana nueva; lo demás en el navegador.
    if (isAppUrl(url) || url.startsWith(`blob:${appOrigin()}`) || url === "about:blank") {
      return {
        action: "allow",
        overrideBrowserWindowOptions: { icon: ICON, autoHideMenuBar: true, webPreferences: secureWebPreferences(path.join(__dirname, "preload.js")) },
      };
    }
    openExternal(url);
    return { action: "deny" };
  });

  void mainWindow.loadURL(appUrl());
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 560,
    height: 640,
    resizable: false,
    minimizable: false,
    title: "Impresoras de esta PC",
    icon: ICON,
    parent: mainWindow ?? undefined,
    autoHideMenuBar: true,
    backgroundColor: "#f5f1ec",
    webPreferences: secureWebPreferences(path.join(__dirname, "settings-preload.js")),
  });
  settingsWindow.setMenu(null);
  void settingsWindow.loadFile(path.join(__dirname, "settings.html"));
}

async function listPrinters() {
  const wc = mainWindow?.webContents ?? settingsWindow?.webContents;
  if (!wc) return [];
  const printers = await wc.getPrintersAsync();
  return printers.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: Boolean(p.isDefault) }));
}

function buildMenu() {
  const template = [
    {
      label: "MultiPOS",
      submenu: [
        { label: "Impresoras de esta PC…", click: openSettingsWindow },
        { type: "separator" },
        { label: "Recargar", accelerator: "F5", click: () => mainWindow?.webContents.reload() },
        { label: "Pantalla completa", accelerator: "F11", click: () => mainWindow?.setFullScreen(!mainWindow.isFullScreen()) },
        { label: "Ampliar", accelerator: "CommandOrControl+=", role: "zoomIn" },
        { label: "Reducir", accelerator: "CommandOrControl+-", role: "zoomOut" },
        { label: "Tamaño normal", accelerator: "CommandOrControl+0", role: "resetZoom" },
        { type: "separator" },
        { label: "Salir", role: "quit" },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// --- IPC: la app web pide imprimir --------------------------------------------

/** Solo páginas de la app (o la ventana de impresoras) pueden pedir impresiones. */
function trustedSender(event) {
  const url = event.senderFrame?.url ?? "";
  return isAppUrl(url) || (settingsWindow && event.sender === settingsWindow.webContents);
}

ipcMain.handle("mp:print", async (event, job) => {
  if (!trustedSender(event)) return { ok: false, error: "Origen no permitido." };
  const kind = job?.kind === "carta" ? "carta" : "ticket";
  if (typeof job?.url === "string") {
    if (!isAppUrl(job.url)) return { ok: false, error: "Solo se imprimen páginas de MultiPOS." };
    return printJob({ url: job.url, kind }, config, await listPrinters());
  }
  if (typeof job?.html === "string" && job.html.length < 2_000_000) {
    return printJob({ html: job.html, kind }, config, await listPrinters());
  }
  return { ok: false, error: "Documento inválido." };
});

ipcMain.handle("mp:open-settings", (event) => {
  if (trustedSender(event)) openSettingsWindow();
});

// --- IPC: ventana de impresoras -----------------------------------------------

const fromSettings = (event) => settingsWindow && event.sender === settingsWindow.webContents;

ipcMain.handle("mp:settings:get", async (event) => {
  if (!fromSettings(event)) return null;
  return {
    printers: await listPrinters(),
    ticketPrinter: config.ticketPrinter,
    cartaPrinter: config.cartaPrinter,
    ticketWidthMm: ticketWidth(config.ticketWidthMm),
    version: app.getVersion(),
  };
});

ipcMain.handle("mp:settings:save", (event, s) => {
  if (!fromSettings(event)) return false;
  saveConfig({
    ticketPrinter: typeof s?.ticketPrinter === "string" ? s.ticketPrinter : "",
    cartaPrinter: typeof s?.cartaPrinter === "string" ? s.cartaPrinter : "",
    ticketWidthMm: ticketWidth(s?.ticketWidthMm),
  });
  return true;
});

ipcMain.handle("mp:settings:test", async (event, kind) => {
  if (!fromSettings(event)) return { ok: false, error: "Origen no permitido." };
  const k = kind === "carta" ? "carta" : "ticket";
  return printJob({ html: sampleTicketHtml(k), kind: k }, config, await listPrinters());
});

// --- Arranque -----------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId("hn.multiplanet.multipos");
    loadConfig();
    buildMenu();
    createMainWindow();
  });

  app.on("window-all-closed", () => app.quit());
}
