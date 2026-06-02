import { ipcMain, session } from "electron";
import { getDashboardSummary, insertUsageRecord, resetDatabase, SummaryRange } from "./database";
import { syncUsageHistory } from "./historySync";
import { importUsageFile } from "./importer";
import { type UsagePayload } from "./pricing";

let historySyncInFlight: ReturnType<typeof syncUsageHistory> | null = null;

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

  ipcMain.handle("usage:syncHistory", (_event, interactive = true) => {
    if (historySyncInFlight) return historySyncInFlight;

    historySyncInFlight = syncUsageHistory(Boolean(interactive)).finally(() => {
      historySyncInFlight = null;
    });

    return historySyncInFlight;
  });

  ipcMain.handle("app:resetData", async () => {
    resetDatabase();
    await session.fromPartition("persist:deepseek-platform").clearStorageData();
    return { ok: true };
  });

}
