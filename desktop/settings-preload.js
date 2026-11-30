const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("printerSettings", {
  get: () => ipcRenderer.invoke("mp:settings:get"),
  save: (s) => ipcRenderer.invoke("mp:settings:save", s),
  test: (kind) => ipcRenderer.invoke("mp:settings:test", kind),
});
