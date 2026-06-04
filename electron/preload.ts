import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("deepseekMonitor", {
  getSummary: (range: 7 | 30) => ipcRenderer.invoke("usage:summary", range),
  recordUsage: (payload: unknown) => ipcRenderer.invoke("usage:record", payload),
  importUsageFile: () => ipcRenderer.invoke("usage:importFile"),
  syncHistory: (interactive?: boolean) => ipcRenderer.invoke("usage:syncHistory", interactive),
  setWindowMode: (mode: "full" | "mini") => ipcRenderer.invoke("window:setMode", mode),
  resetData: () => ipcRenderer.invoke("app:resetData")
});
