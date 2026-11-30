// Puente mínimo hacia la app web (window.multiposDesktop). Sin acceso a Node.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("multiposDesktop", {
  isDesktop: true,
  printUrl: (url, kind) => ipcRenderer.invoke("mp:print", { url: String(url), kind }),
  printHtml: (html, kind) => ipcRenderer.invoke("mp:print", { html: String(html), kind }),
  openPrinterSettings: () => ipcRenderer.invoke("mp:open-settings"),
});
