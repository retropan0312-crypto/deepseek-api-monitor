import { ipcMain } from "electron";
import { getDashboardSummary, insertUsageRecord, resetDatabase, SummaryRange } from "./database";
import { syncUsageHistory } from "./historySync";
import { importUsageFile } from "./importer";
import { type UsagePayload } from "./pricing";

export function registerIpcHandlers() {
  ipcMain.handle("usage:summary", (_event, range: SummaryRange = 7) => getDashboardSummary(range));

  ipcMain.handle("usage:record", (_event, payload: { model: string; usage: UsagePayload }) => {
    const record = insertUsageRecord({
      model: payload.model,
      usage: { ...payload.usage, model: payload.model },
      source: "manual"
    });
    return record;
  });

  ipcMain.handle("usage:importFile", () => importUsageFile());

  ipcMain.handle("usage:syncHistory", (_event, interactive = true) => syncUsageHistory(Boolean(interactive)));

  ipcMain.handle("app:resetData", () => {
    resetDatabase();
    return { ok: true };
  });
}
