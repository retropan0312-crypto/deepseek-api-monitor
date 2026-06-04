import { ipcMain, session } from "electron";
import { getDashboardSummary, insertUsageRecord, resetDatabase, SummaryRange } from "./database";
import { syncUsageHistory } from "./historySync";
import { importUsageFile } from "./importer";
import { type UsagePayload } from "./pricing";

let historySyncInFlight: ReturnType<typeof syncUsageHistory> | null = null;
let historySyncIsInteractive = false;

function runHistorySync(interactive: boolean) {
  historySyncIsInteractive = interactive;
  historySyncInFlight = syncUsageHistory(interactive).finally(() => {
    historySyncInFlight = null;
    historySyncIsInteractive = false;
  });
  return historySyncInFlight;
}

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
    const nextInteractive = Boolean(interactive);
    if (!historySyncInFlight) return runHistorySync(nextInteractive);

    if (!nextInteractive || historySyncIsInteractive) return historySyncInFlight;

    return historySyncInFlight.then(() => runHistorySync(true));
  });

  ipcMain.handle("app:resetData", async () => {
    resetDatabase();
    await session.fromPartition("persist:deepseek-platform").clearStorageData();
    return { ok: true };
  });

}
