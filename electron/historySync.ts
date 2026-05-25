import { BrowserWindow, app } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveBalanceSnapshot } from "./database";
import { importUsageExportFile } from "./importer";

type SyncMonthResult = {
  year: number;
  month: number;
  received: number;
  inserted: number;
  skipped: number;
};

export type HistorySyncResult = {
  ok: boolean;
  needsLogin: boolean;
  months: SyncMonthResult[];
  inserted: number;
  skipped: number;
  message: string;
};

function recentMonths(count: number) {
  const now = new Date();
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(now.getFullYear(), now.getMonth() - index, 1, 12));
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
  });
}

async function ensureUsagePage(win: BrowserWindow) {
  await win.loadURL("https://platform.deepseek.com/usage");
  await new Promise<void>((resolve) => {
    const done = () => resolve();
    win.webContents.once("did-finish-load", done);
    setTimeout(done, 6000);
  });
}

async function isLoggedIn(win: BrowserWindow) {
  const url = win.webContents.getURL();
  // Still on any login/auth page
  if (/sign_in|sign_up|login|log-in|auth/.test(url)) return false;

  try {
    return Boolean(
      await win.webContents.executeJavaScript(`
        (async () => {
          // 1. Try an authenticated API call (most reliable)
          try {
            const res = await fetch("/api/v0/usage?page=1&page_size=1", { credentials: "include" });
            if (res.ok) return true;
          } catch {}

          // 2. Scan all localStorage keys for anything auth-related
          try {
            for (let i = 0; i < localStorage.length; i++) {
              const key = localStorage.key(i);
              if (key && /token|auth|session|credential|jwt|access/i.test(key)) {
                const val = localStorage.getItem(key);
                if (val && val.length > 10) return true;
              }
            }
          } catch {}

          // 3. Check dashboard-like page content
          try {
            const text = document.body?.innerText || "";
            return /使用量|用量|usage|dashboard|余额|消费|模型/i.test(text);
          } catch {
            return false;
          }
        })()
      `)
    );
  } catch {
    return false;
  }
}

async function waitForLogin(win: BrowserWindow) {
  win.show();
  win.focus();

  return new Promise<boolean>((resolve) => {
    const timeout = setTimeout(() => {
      cleanup();
      resolve(false);
    }, 5 * 60 * 1000);

    const check = async () => {
      if (win.isDestroyed()) {
        cleanup();
        resolve(false);
        return;
      }

      try {
        if (await isLoggedIn(win)) {
          cleanup();
          resolve(true);
        }
      } catch {
        // isLoggedIn threw; will retry on next navigation event
      }
    };

    const cleanup = () => {
      clearTimeout(timeout);
      try {
        if (!win.isDestroyed()) {
          win.webContents.off("did-navigate", check);
          win.webContents.off("did-navigate-in-page", check);
          win.webContents.off("did-finish-load", check);
          win.off("closed", onClosed);
        }
      } catch {
        // The login window can be destroyed while Electron is dispatching close events.
      }
    };

    const onClosed = () => {
      cleanup();
      resolve(false);
    };

    win.webContents.on("did-navigate", check);
    win.webContents.on("did-navigate-in-page", check);
    win.webContents.on("did-finish-load", check);
    win.on("closed", onClosed);
    check();
  });
}

async function downloadUsageZip(win: BrowserWindow, year: number, month: number) {
  const bytes = await win.webContents.executeJavaScript(`
    (async () => {
      const response = await fetch("/api/v0/usage/export?month=${month}&year=${year}", {
        credentials: "include"
      });
      if (!response.ok) {
        throw new Error("HTTP " + response.status);
      }
      const blob = await response.blob();
      const buffer = await blob.arrayBuffer();
      return Array.from(new Uint8Array(buffer));
    })()
  `);

  if (!Array.isArray(bytes) || bytes.length < 4) {
    throw new Error("导出文件为空。");
  }

  const filePath = path.join(os.tmpdir(), `deepseek-usage-${year}-${month}-${Date.now()}.zip`);
  fs.writeFileSync(filePath, Buffer.from(bytes));
  return filePath;
}

async function syncBalanceSnapshot(win: BrowserWindow) {
  const text = (await win.webContents.executeJavaScript("document.body.innerText")) as string;
  const normalized = text.replace(/\s+/g, " ");
  const section = normalized.match(/充值余额([\s\S]*?)本月消费/)?.[1] ?? normalized;
  const usd = section.match(/\$\s*([\d,.]+)/)?.[1] ?? "0.00";
  const cny = section.match(/¥\s*([\d,.]+)/)?.[1] ?? "0.00";

  saveBalanceSnapshot({
    fetchedAt: new Date().toISOString(),
    isAvailable: true,
    balances: [
      {
        currency: "USD",
        totalBalance: usd.replace(/,/g, ""),
        grantedBalance: "0",
        toppedUpBalance: usd.replace(/,/g, "")
      },
      {
        currency: "CNY",
        totalBalance: cny.replace(/,/g, ""),
        grantedBalance: "0",
        toppedUpBalance: cny.replace(/,/g, "")
      }
    ]
  });
}

export async function syncUsageHistory(interactive = true): Promise<HistorySyncResult> {
  const win = new BrowserWindow({
    width: 980,
    height: 720,
    show: false,
    title: "登录 DeepSeek 开放平台",
    webPreferences: {
      partition: "persist:deepseek-platform",
      nodeIntegration: false,
      contextIsolation: true
    }
  });

  try {
    await ensureUsagePage(win);

    if (!(await isLoggedIn(win))) {
      if (!interactive) {
        return { ok: false, needsLogin: true, months: [], inserted: 0, skipped: 0, message: "需要登录 DeepSeek 开放平台。" };
      }

      const loggedIn = await waitForLogin(win);
      if (!loggedIn) {
        return { ok: false, needsLogin: true, months: [], inserted: 0, skipped: 0, message: "未完成 DeepSeek 开放平台登录。" };
      }

      // Login successful — hide window and return to app immediately
      win.hide();
      app.focus();
    }

    await ensureUsagePage(win);
    await syncBalanceSnapshot(win);

    const months: SyncMonthResult[] = [];
    for (const item of recentMonths(12)) {
      try {
        const filePath = await downloadUsageZip(win, item.year, item.month);
        const imported = importUsageExportFile(filePath);
        months.push({
          year: item.year,
          month: item.month,
          received: imported.received,
          inserted: imported.inserted,
          skipped: imported.skipped
        });
        fs.rmSync(filePath, { force: true });
      } catch {
        months.push({ ...item, received: 0, inserted: 0, skipped: 0 });
      }
    }

    const inserted = months.reduce((sum, item) => sum + item.inserted, 0);
    const skipped = months.reduce((sum, item) => sum + item.skipped, 0);
    return {
      ok: true,
      needsLogin: false,
      months,
      inserted,
      skipped,
      message: inserted > 0 ? `历史用量同步完成，新增 ${inserted} 条。` : "历史用量已是最新。"
    };
  } finally {
    if (!win.isDestroyed()) win.close();
    app.focus();
  }
}
