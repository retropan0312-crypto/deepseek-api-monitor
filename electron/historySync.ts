import { BrowserWindow, app, type Session } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  importUsageRecords,
  saveBalanceSnapshot,
  savePlatformAccount,
  type BalanceSnapshot,
  type ImportedUsageRecordInput,
  type PlatformAccount
} from "./database";
import { importUsageExportFile } from "./importer";

type SyncMonthResult = {
  year: number;
  month: number;
  received: number;
  inserted: number;
  updated: number;
  skipped: number;
  error?: string;
};

type UsageResponseKind = "amount" | "cost";

type UsageResponseCapture = {
  get: (kind: UsageResponseKind, year: number, month: number) => unknown;
  getAccountHints: () => AccountHints;
  stop: () => void;
};

export type DetectedNetworkRequest = {
  url: string;
  method: string;
  resourceType: string;
  statusCode?: number;
  contentType?: string;
  error?: string;
  source: "network";
  matchedKeywords: string[];
  timestamp: string;
};

export type HistorySyncDiagnostics = {
  detectedRequests: DetectedNetworkRequest[];
  lastExportDebug: ExportRequestDebug | null;
};

export type ExportRequestDebug = {
  url: string;
  method: string;
  status?: number;
  responseContentType?: string;
  sentHeaderNames: string[];
  tokenExists: boolean;
  cookieCount: number;
  errorJson: unknown;
  timestamp: string;
};

type AccountHints = {
  email?: string;
  phone?: string;
  userId?: string;
  name?: string;
  currency?: string;
};

export type HistorySyncResult = {
  ok: boolean;
  needsLogin: boolean;
  months: SyncMonthResult[];
  inserted: number;
  updated: number;
  skipped: number;
  account: PlatformAccount | null;
  diagnostics: HistorySyncDiagnostics;
  message: string;
};

const NETWORK_KEYWORDS = [
  "usage",
  "billing",
  "balance",
  "quota",
  "cost",
  "amount",
  "request",
  "token",
  "dashboard",
  "user"
];

let lastExportDebug: ExportRequestDebug | null = null;

function recentMonths(count: number) {
  const now = new Date();
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(Date.UTC(now.getFullYear(), now.getMonth() - index, 1, 12));
    return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
  });
}

function isoFromDateKey(dateKey: string) {
  const normalized = dateKey.trim().replace(/\//g, "-").slice(0, 10);
  return `${normalized}T12:00:00.000Z`;
}

function normalizedDateKey(dateKey: string) {
  return dateKey.trim().replace(/\//g, "-").slice(0, 10);
}

async function ensureUsagePage(win: BrowserWindow) {
  await win.loadURL("https://platform.deepseek.com/usage");
  await new Promise<void>((resolve) => {
    const done = () => resolve();
    win.webContents.once("did-finish-load", done);
    setTimeout(done, 6000);
  });
}

function getHeaderValue(headers: Record<string, string | string[] | undefined> | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const value = headers[name] ?? headers[name.toLowerCase()] ?? headers[name.toUpperCase()];
  if (Array.isArray(value)) return value.join(", ");
  return value;
}

function matchedNetworkKeywords(url: string): string[] {
  const lower = url.toLowerCase();
  return NETWORK_KEYWORDS.filter((keyword) => lower.includes(keyword));
}

function startNetworkCapture(ses: Session) {
  const detectedRequests: DetectedNetworkRequest[] = [];
  const seen = new Set<string>();
  const filter = { urls: ["https://platform.deepseek.com/*"] };

  function remember(request: DetectedNetworkRequest) {
    if (request.matchedKeywords.length === 0) return;
    const key = `${request.method}:${request.url}:${request.statusCode ?? request.error ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    detectedRequests.push(request);
    if (detectedRequests.length > 80) detectedRequests.shift();
  }

  ses.webRequest.onCompleted(filter, (details) => {
    const matchedKeywords = matchedNetworkKeywords(details.url);
    remember({
      url: details.url,
      method: details.method,
      resourceType: details.resourceType,
      statusCode: details.statusCode,
      contentType: getHeaderValue(details.responseHeaders, "content-type"),
      source: "network",
      matchedKeywords,
      timestamp: new Date().toISOString()
    });
  });

  ses.webRequest.onErrorOccurred(filter, (details) => {
    const matchedKeywords = matchedNetworkKeywords(details.url);
    remember({
      url: details.url,
      method: details.method,
      resourceType: details.resourceType,
      error: details.error,
      source: "network",
      matchedKeywords,
      timestamp: new Date().toISOString()
    });
  });

  return {
    detectedRequests,
    stop() {
      ses.webRequest.onCompleted(filter, null);
      ses.webRequest.onErrorOccurred(filter, null);
    }
  };
}

function diagnosticsFrom(detectedRequests: DetectedNetworkRequest[]): HistorySyncDiagnostics {
  return {
    detectedRequests: [...detectedRequests],
    lastExportDebug
  };
}

async function waitForNetworkSettle(ms = 1500) {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function getPlatformCookieCount(ses: Session) {
  try {
    const cookies = await ses.cookies.get({ url: "https://platform.deepseek.com" });
    return cookies.length;
  } catch {
    return 0;
  }
}

function authHeadersScript() {
  return `
    const pickToken = async () => {
      const tokenLikeKey = /token|auth|credential|access/i;
      const seen = new Set();

      const normalize = (value) => {
        if (typeof value !== "string") return "";
        let next = value.trim();
        if ((next.startsWith('"') && next.endsWith('"')) || (next.startsWith("'") && next.endsWith("'"))) {
          next = next.slice(1, -1).trim();
        }
        return next;
      };

      const looksLikeToken = (value) => {
        const next = normalize(value);
        if (next.length < 20 || next.length > 4096) return false;
        if (/\\s/.test(next)) return false;
        return /^[A-Za-z0-9._~+/=-]+$/.test(next);
      };

      const visit = (value, keyHint = "") => {
        if (value == null || seen.has(value)) return "";

        if (typeof value === "string") {
          const direct = normalize(value);
          if (tokenLikeKey.test(keyHint) && looksLikeToken(direct)) return direct;

          if ((direct.startsWith("{") && direct.endsWith("}")) || (direct.startsWith("[") && direct.endsWith("]"))) {
            try {
              return visit(JSON.parse(direct), keyHint);
            } catch {}
          }

          return looksLikeToken(direct) && (tokenLikeKey.test(keyHint) || /\\./.test(direct)) ? direct : "";
        }

        if (typeof value !== "object") return "";
        seen.add(value);

        if (Array.isArray(value)) {
          for (const item of value) {
            const found = visit(item, keyHint);
            if (found) return found;
          }
          return "";
        }

        const entries = Object.entries(value);
        const preferred = entries.filter(([key]) => tokenLikeKey.test(key));
        const rest = entries.filter(([key]) => !tokenLikeKey.test(key));

        for (const [key, item] of [...preferred, ...rest]) {
          const nextKeyHint = tokenLikeKey.test(keyHint) ? keyHint : key;
          const found = visit(item, nextKeyHint);
          if (found) return found;
        }
        return "";
      };

      try {
        const userTokenPayload = localStorage.getItem("userToken");
        if (userTokenPayload) {
          const parsed = JSON.parse(userTokenPayload);
          const token = visit(parsed && typeof parsed === "object" && "value" in parsed ? parsed.value : parsed, "userToken");
          if (token) return token;
        }
      } catch {}

      for (const storage of [localStorage, sessionStorage]) {
        try {
          const preferredKeys = [];
          const restKeys = [];
          for (let index = 0; index < storage.length; index += 1) {
            const key = storage.key(index);
            if (!key) continue;
            (tokenLikeKey.test(key) ? preferredKeys : restKeys).push(key);
          }

          for (const key of [...preferredKeys, ...restKeys]) {
            const found = visit(storage.getItem(key), key);
            if (found) return found;
          }
        } catch {}
      }

      try {
        if (indexedDB.databases) {
          const databases = await indexedDB.databases();
          for (const databaseInfo of databases) {
            if (!databaseInfo.name) continue;
            const found = await new Promise((resolve) => {
              const request = indexedDB.open(databaseInfo.name);
              request.onerror = () => resolve("");
              request.onsuccess = () => {
                const db = request.result;
                const stores = Array.from(db.objectStoreNames);
                if (!stores.length) {
                  db.close();
                  resolve("");
                  return;
                }

                let settled = false;
                let pending = stores.length;
                const done = (value = "") => {
                  if (settled) return;
                  if (value) {
                    settled = true;
                    db.close();
                    resolve(value);
                    return;
                  }
                  pending -= 1;
                  if (pending <= 0) {
                    settled = true;
                    db.close();
                    resolve("");
                  }
                };

                for (const storeName of stores) {
                  try {
                    const tx = db.transaction(storeName, "readonly");
                    const store = tx.objectStore(storeName);
                    const getAll = store.getAll();
                    getAll.onerror = () => done("");
                    getAll.onsuccess = () => {
                      const foundToken = visit(getAll.result, storeName);
                      done(foundToken);
                    };
                  } catch {
                    done("");
                  }
                }
              };
            });
            if (found) return found;
          }
        }
      } catch {}

      return "";
    };

    const token = await pickToken();
    const authHeaders = {
      Accept: "application/json, text/plain, */*",
      "X-App-Version": "1.0.0",
      "X-Client-Locale": navigator.language || "zh-CN",
      ...(token ? { Authorization: "Bearer " + token } : {})
    };
  `;
}

function usageResponseKey(kind: UsageResponseKind, year: number, month: number) {
  return `${kind}:${year}:${month}`;
}

function startUsageResponseCapture(win: BrowserWindow): UsageResponseCapture {
  const captured = new Map<string, unknown>();
  const requestKinds = new Map<string, { kind: UsageResponseKind; year: number; month: number }>();
  const accountRequestIds = new Set<string>();
  const accountHints: AccountHints = {};
  const accountPathPattern = /\/(user|users|account|accounts|profile|me|member|members)\b/i;
  const debug = win.webContents.debugger;
  let attached = false;

  try {
    debug.attach("1.3");
    attached = true;
    debug.sendCommand("Network.enable").catch(() => undefined);
  } catch {
    return {
      get: () => undefined,
      getAccountHints: () => ({}),
      stop: () => undefined
    };
  }

  const onMessage = (_event: Electron.Event, method: string, params: Record<string, unknown>) => {
    if (method === "Network.responseReceived") {
      const requestId = typeof params.requestId === "string" ? params.requestId : "";
      const response = asRecord(params.response);
      const rawUrl = typeof response?.url === "string" ? response.url : "";
      if (!requestId || !rawUrl) return;

      try {
        const url = new URL(rawUrl);
        const mimeType = typeof response?.mimeType === "string" ? response.mimeType : "";
        if (accountPathPattern.test(url.pathname) && mimeType.includes("json")) {
          accountRequestIds.add(requestId);
        }

        const kind = url.pathname.endsWith("/api/v0/usage/amount")
          ? "amount"
          : url.pathname.endsWith("/api/v0/usage/cost")
            ? "cost"
            : null;
        const month = Number(url.searchParams.get("month"));
        const year = Number(url.searchParams.get("year"));
        if (!kind || !Number.isFinite(year) || !Number.isFinite(month)) return;
        requestKinds.set(requestId, { kind, year, month });
      } catch {
        // Ignore unrelated URLs.
      }
      return;
    }

    if (method !== "Network.loadingFinished") return;
    const requestId = typeof params.requestId === "string" ? params.requestId : "";
    if (accountRequestIds.has(requestId)) {
      accountRequestIds.delete(requestId);
      debug
        .sendCommand("Network.getResponseBody", { requestId })
        .then((bodyResult) => {
          const bodyRecord = asRecord(bodyResult);
          const rawBody = typeof bodyRecord?.body === "string" ? bodyRecord.body : "";
          if (!rawBody) return;

          const text = bodyRecord?.base64Encoded ? Buffer.from(rawBody, "base64").toString("utf8") : rawBody;
          try {
            mergeAccountHints(accountHints, accountHintsFromPayload(JSON.parse(text)));
          } catch {
            // Ignore non-JSON response bodies.
          }
        })
        .catch(() => undefined);
    }

    const request = requestKinds.get(requestId);
    if (!request) return;

    debug
      .sendCommand("Network.getResponseBody", { requestId })
      .then((bodyResult) => {
        const bodyRecord = asRecord(bodyResult);
        const rawBody = typeof bodyRecord?.body === "string" ? bodyRecord.body : "";
        if (!rawBody) return;

        const text = bodyRecord?.base64Encoded ? Buffer.from(rawBody, "base64").toString("utf8") : rawBody;
        try {
          captured.set(usageResponseKey(request.kind, request.year, request.month), JSON.parse(text));
        } catch {
          // The response was not JSON; export downloads are handled separately.
        }
      })
      .catch(() => undefined);
  };

  debug.on("message", onMessage);

  return {
    get: (kind, year, month) => captured.get(usageResponseKey(kind, year, month)),
    getAccountHints: () => ({ ...accountHints }),
    stop() {
      debug.off("message", onMessage);
      if (attached && debug.isAttached()) {
        try {
          debug.detach();
        } catch {
          // The window may already be closing.
        }
      }
    }
  };
}

async function fetchJson(win: BrowserWindow, endpoint: string) {
  const result = await win.webContents.executeJavaScript(`
    (async () => {
      ${authHeadersScript()}
      const response = await fetch(${JSON.stringify(endpoint)}, {
        credentials: "include",
        headers: authHeaders,
        referrer: "https://platform.deepseek.com/usage",
        referrerPolicy: "strict-origin-when-cross-origin"
      });
      const contentType = response.headers.get("content-type") || "";
      let json = null;
      if (contentType.includes("application/json")) {
        try {
          json = await response.json();
        } catch {}
      }
      return {
        json: response.ok ? json : null,
        rawJson: json,
        debug: {
          url: new URL(${JSON.stringify(endpoint)}, location.origin).href,
          method: "GET",
          status: response.status,
          responseContentType: contentType,
          sentHeaderNames: [...Object.keys(authHeaders), "Referer"],
          tokenExists: Boolean(token),
          cookieCount: document.cookie ? document.cookie.split("; ").filter(Boolean).length : 0,
          errorJson: response.ok ? null : json,
          timestamp: new Date().toISOString()
        }
      };
    })()
  `);

  if (result?.debug) {
    result.debug.cookieCount = await getPlatformCookieCount(win.webContents.session);
    if (result.debug.cookieCount > 0 && !result.debug.sentHeaderNames.includes("Cookie")) {
      result.debug.sentHeaderNames.push("Cookie");
    }
  }

  if (endpoint.includes("/api/v0/usage/")) {
    lastExportDebug = result?.debug ?? null;
  }

  return result?.json ?? result?.rawJson ?? null;
}

async function isLoggedIn(win: BrowserWindow) {
  const url = win.webContents.getURL();
  // Still on any login/auth page
  if (/sign_in|sign_up|login|log-in|auth/.test(url)) return false;

  try {
    const summary = await fetchJson(win, "/users/get_user_summary");
    if (isSuccessfulApiPayload(summary)) return true;

    const exportProbe = await win.webContents.executeJavaScript(`
      (async () => {
        ${authHeadersScript()}
        const now = new Date();
        const response = await fetch("/api/v0/usage/export?month=" + (now.getUTCMonth() + 1) + "&year=" + now.getUTCFullYear(), {
          credentials: "include",
          headers: { ...authHeaders, Accept: "application/zip, application/octet-stream, */*" },
          referrer: "https://platform.deepseek.com/usage",
          referrerPolicy: "strict-origin-when-cross-origin"
        });
        return { ok: response.ok, status: response.status, contentType: response.headers.get("content-type") || "" };
      })()
    `);
    return Boolean(exportProbe?.ok && !String(exportProbe.contentType ?? "").includes("text/html"));
  } catch {
    return false;
  }
}

async function waitForLogin(win: BrowserWindow) {
  win.show();
  win.focus();

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const timeout = setTimeout(() => {
      cleanup();
      resolve(false);
    }, 5 * 60 * 1000);
    const interval = setInterval(() => {
      check();
    }, 1000);

    const check = async () => {
      if (settled) return;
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
      settled = true;
      clearTimeout(timeout);
      clearInterval(interval);
      try {
        if (!win.isDestroyed()) {
          win.webContents.off("did-navigate", check);
          win.webContents.off("did-navigate-in-page", check);
          win.webContents.off("did-redirect-navigation", check);
          win.webContents.off("did-stop-loading", check);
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
    win.webContents.on("did-redirect-navigation", check);
    win.webContents.on("did-stop-loading", check);
    win.webContents.on("did-finish-load", check);
    win.on("closed", onClosed);
    check();
  });
}

async function downloadUsageZip(win: BrowserWindow, year: number, month: number) {
  const result = await win.webContents.executeJavaScript(`
    (async () => {
      ${authHeadersScript()}
      const endpoint = "/api/v0/usage/export?month=${month}&year=${year}";
      const headers = { ...authHeaders, Accept: "application/zip, application/octet-stream, */*" };
      const response = await fetch(endpoint, {
        credentials: "include",
        headers,
        referrer: "https://platform.deepseek.com/usage",
        referrerPolicy: "strict-origin-when-cross-origin"
      });
      const contentType = response.headers.get("content-type") || "";
      const blob = await response.blob();
      const buffer = await blob.arrayBuffer();
      const bytes = Array.from(new Uint8Array(buffer));
      let preview = "";
      let errorJson = null;
      if (!response.ok || !contentType.includes("zip")) {
        try {
          const text = new TextDecoder().decode(new Uint8Array(buffer));
          preview = text.slice(0, 180);
          if (contentType.includes("application/json")) errorJson = JSON.parse(text);
        } catch {}
      }
      return {
        ok: response.ok,
        status: response.status,
        contentType,
        bytes,
        preview,
        errorJson,
        debug: {
          url: new URL(endpoint, location.origin).href,
          method: "GET",
          status: response.status,
          responseContentType: contentType,
          sentHeaderNames: [...Object.keys(headers), "Referer"],
          tokenExists: Boolean(token),
          cookieCount: document.cookie ? document.cookie.split("; ").filter(Boolean).length : 0,
          errorJson,
          timestamp: new Date().toISOString()
        }
      };
    })()
  `);
  if (result?.debug) {
    result.debug.cookieCount = await getPlatformCookieCount(win.webContents.session);
    if (result.debug.cookieCount > 0 && !result.debug.sentHeaderNames.includes("Cookie")) {
      result.debug.sentHeaderNames.push("Cookie");
    }
  }
  lastExportDebug = result?.debug ?? null;

  if (!result?.ok) {
    throw new Error(`HTTP ${result?.status ?? "unknown"} ${result?.preview ? `: ${result.preview}` : ""}`.trim());
  }

  const bytes = result.bytes;
  if (!Array.isArray(bytes) || bytes.length < 4) {
    throw new Error("导出文件为空。");
  }

  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) {
    throw new Error(`导出接口没有返回 zip（${result.contentType || "unknown"}）${result.preview ? `: ${result.preview}` : ""}`);
  }

  const filePath = path.join(os.tmpdir(), `deepseek-usage-${year}-${month}-${Date.now()}.zip`);
  fs.writeFileSync(filePath, Buffer.from(bytes));
  return filePath;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function unwrapBizData(value: unknown): unknown {
  const record = asRecord(value);
  if (!record) return value;

  const data = record.data;
  const dataRecord = asRecord(data);
  if (dataRecord && "biz_data" in dataRecord) return dataRecord.biz_data;
  if ("biz_data" in record) return record.biz_data;
  return data ?? value;
}

function isSuccessfulApiPayload(value: unknown): boolean {
  const record = asRecord(value);
  if (!record) return Boolean(value);

  const code = record.code ?? record.biz_code;
  if (typeof code === "number") return code === 0;
  if (typeof code === "string" && code.trim()) return code === "0" || code.toUpperCase() === "OK";

  const dataRecord = asRecord(record.data);
  const dataCode = dataRecord?.code ?? dataRecord?.biz_code;
  if (typeof dataCode === "number") return dataCode === 0;
  if (typeof dataCode === "string" && dataCode.trim()) return dataCode === "0" || dataCode.toUpperCase() === "OK";

  return "data" in record || "biz_data" in record;
}

function readStringField(record: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function readUsageAmount(value: unknown, types: string[]): number {
  const wanted = new Set(types.map((type) => type.toUpperCase()));
  let total = 0;

  for (const item of asArray(value)) {
    const record = asRecord(item);
    if (!record) continue;

    const type = readStringField(record, ["type", "name", "usage_type"]).toUpperCase();
    if (!wanted.has(type)) continue;

    const amount = Number(record.amount ?? record.value ?? record.count ?? record.total ?? 0);
    if (Number.isFinite(amount)) total += amount;
  }

  return total;
}

function buildCostLookup(costPayload: unknown) {
  const data = unwrapBizData(costPayload);
  const sections = Array.isArray(data) ? data : asArray(asRecord(data)?.data);
  const costs = new Map<string, { costCny: number; estimatedCostUsd: number }>();

  for (const section of sections) {
    const sectionRecord = asRecord(section);
    if (!sectionRecord) continue;

    const currency = readStringField(sectionRecord, ["currency"]).toUpperCase();
    const days = asArray(sectionRecord.days);

    for (const day of days) {
      const dayRecord = asRecord(day);
      if (!dayRecord) continue;

      const rawDate = readStringField(dayRecord, ["date", "utc_date", "day"]);
      const date = normalizedDateKey(rawDate);
      if (!date) continue;

      for (const item of asArray(dayRecord.data)) {
        const itemRecord = asRecord(item);
        if (!itemRecord) continue;

        const model = readStringField(itemRecord, ["model", "modelName", "model_name"]) || "deepseek-unknown";
        const amount = asArray(itemRecord.usage).reduce<number>((sum, usageItem) => {
          const usageRecord = asRecord(usageItem);
          const nextAmount = Number(usageRecord?.amount ?? usageRecord?.value ?? usageRecord?.cost ?? 0);
          return sum + (Number.isFinite(nextAmount) ? nextAmount : 0);
        }, 0);

        const key = `${date}:${model}`;
        const current = costs.get(key) ?? { costCny: 0, estimatedCostUsd: 0 };
        if (currency === "CNY") {
          current.costCny += amount;
        } else {
          current.estimatedCostUsd += amount;
        }
        costs.set(key, current);
      }
    }
  }

  return costs;
}

function buildUsageRecordsFromApis(amountPayload: unknown, costPayload: unknown): ImportedUsageRecordInput[] {
  const data = unwrapBizData(amountPayload);
  const dataRecord = asRecord(data);
  const days = asArray(dataRecord?.days);
  const costs = buildCostLookup(costPayload);
  const records: ImportedUsageRecordInput[] = [];

  for (const day of days) {
    const dayRecord = asRecord(day);
    if (!dayRecord) continue;

    const rawDate = readStringField(dayRecord, ["date", "utc_date", "day"]);
    const date = normalizedDateKey(rawDate);
    if (!date) continue;

    for (const item of asArray(dayRecord.data)) {
      const itemRecord = asRecord(item);
      if (!itemRecord) continue;

      const model = readStringField(itemRecord, ["model", "modelName", "model_name"]) || "deepseek-unknown";
      const usage = itemRecord.usage;
      const requestCount = Math.round(readUsageAmount(usage, ["REQUEST", "REQUEST_COUNT", "API_REQUEST"]));
      const completionTokens = readUsageAmount(usage, ["RESPONSE_TOKEN", "OUTPUT_TOKEN", "COMPLETION_TOKEN"]);
      const cacheMissTokens = readUsageAmount(usage, ["PROMPT_CACHE_MISS_TOKEN", "INPUT_CACHE_MISS_TOKEN"]);
      const cacheHitTokens = readUsageAmount(usage, ["PROMPT_CACHE_HIT_TOKEN", "INPUT_CACHE_HIT_TOKEN"]);
      const promptTokens = cacheMissTokens + cacheHitTokens;
      const totalTokens = promptTokens + completionTokens;
      const cost = costs.get(`${date}:${model}`) ?? { costCny: 0, estimatedCostUsd: 0 };

      if (!requestCount && !totalTokens && !cost.costCny && !cost.estimatedCostUsd) continue;

      records.push({
        createdAt: isoFromDateKey(date),
        model,
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedCostUsd: cost.estimatedCostUsd,
        costCny: cost.costCny,
        requestCount,
        sourceRef: `deepseek-platform-api:${date}:${model}`
      });
    }
  }

  if (records.length === 0) {
    for (const item of asArray(dataRecord?.total)) {
      const itemRecord = asRecord(item);
      if (!itemRecord) continue;

      const model = readStringField(itemRecord, ["model", "modelName", "model_name"]) || "deepseek-unknown";
      const usage = itemRecord.usage;
      const requestCount = Math.round(readUsageAmount(usage, ["REQUEST", "REQUEST_COUNT", "API_REQUEST"]));
      const completionTokens = readUsageAmount(usage, ["RESPONSE_TOKEN", "OUTPUT_TOKEN", "COMPLETION_TOKEN"]);
      const cacheMissTokens = readUsageAmount(usage, ["PROMPT_CACHE_MISS_TOKEN", "INPUT_CACHE_MISS_TOKEN"]);
      const cacheHitTokens = readUsageAmount(usage, ["PROMPT_CACHE_HIT_TOKEN", "INPUT_CACHE_HIT_TOKEN"]);
      const promptTokens = cacheMissTokens + cacheHitTokens;
      const totalTokens = promptTokens + completionTokens;
      const date = new Date().toISOString().slice(0, 10);

      if (!requestCount && !totalTokens) continue;

      records.push({
        createdAt: isoFromDateKey(date),
        model,
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedCostUsd: 0,
        costCny: 0,
        requestCount,
        sourceRef: `deepseek-platform-api:${date}:${model}:total`
      });
    }
  }

  return records;
}

function apiErrorMessage(value: unknown): string | null {
  const record = asRecord(value);
  if (!record) return null;
  const code = record.code;
  const message = typeof record.msg === "string" ? record.msg : typeof record.message === "string" ? record.message : "";
  if (code == null && !message) return null;
  return `${code ?? "unknown"} ${message}`.trim();
}

async function fetchUsageJson(win: BrowserWindow, year: number, month: number, capture?: UsageResponseCapture) {
  const amount = capture?.get("amount", year, month) ?? (await fetchJson(win, `/api/v0/usage/amount?month=${month}&year=${year}`));
  const cost = capture?.get("cost", year, month) ?? (await fetchJson(win, `/api/v0/usage/cost?month=${month}&year=${year}`));
  const errorMessage = apiErrorMessage(amount) ?? apiErrorMessage(cost);
  if (/missing token/i.test(errorMessage ?? "")) {
    throw new Error("网页登录态未准备好。");
  }

  const records = buildUsageRecordsFromApis(amount, cost);
  const imported = importUsageRecords(records);

  return {
    received: imported.received,
    inserted: imported.inserted,
    updated: imported.updated,
    skipped: imported.received - imported.inserted - imported.updated
  };
}

function findStringByKey(value: unknown, keys: string[]): string | undefined {
  const seen = new Set<unknown>();
  const wanted = new Set(keys.map((key) => key.toLowerCase()));

  function visit(node: unknown): string | undefined {
    if (!node || typeof node !== "object" || seen.has(node)) return undefined;
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        const found = visit(item);
        if (found) return found;
      }
      return undefined;
    }

    for (const [key, item] of Object.entries(node as Record<string, unknown>)) {
      if (wanted.has(key.toLowerCase()) && typeof item === "string" && item.trim()) {
        return item.trim();
      }
    }

    for (const item of Object.values(node as Record<string, unknown>)) {
      const found = visit(item);
      if (found) return found;
    }

    return undefined;
  }

  return visit(value);
}

function accountHintsFromPayload(value: unknown): AccountHints {
  return {
    email: findStringByKey(value, ["email", "mail", "user_email"]),
    phone: findStringByKey(value, ["phone", "mobile", "phone_number", "mobile_phone"]),
    userId: findStringByKey(value, ["user_id", "userid", "id", "uid", "account_id"]),
    name: findStringByKey(value, ["name", "username", "display_name", "nickname", "full_name"]),
    currency: findStringByKey(value, ["currency", "currency_code", "currencyCode"])
  };
}

function mergeAccountHints(target: AccountHints, source: AccountHints) {
  if (!target.email && source.email) target.email = source.email;
  if (!target.phone && source.phone) target.phone = source.phone;
  if (!target.userId && source.userId) target.userId = source.userId;
  if (!target.name && source.name) target.name = source.name;
  if (!target.currency && source.currency) target.currency = source.currency;
}

async function readBrowserAccountHints(win: BrowserWindow): Promise<AccountHints> {
  try {
    const hints = await win.webContents.executeJavaScript(`
      (async () => {
        const wantedKeys = {
          email: ["email", "mail", "user_email"],
          phone: ["phone", "mobile", "phone_number", "mobile_phone"],
          userId: ["id", "user_id", "userid", "uid", "account_id"],
          name: ["name", "username", "display_name", "nickname", "full_name"],
          currency: ["currency", "currency_code", "currencyCode"]
        };
        const tokenLikeKey = /token|auth|credential|secret|password|access/i;
        const seen = new Set();
        const result = {};
        const accountPathPattern = /\\/(user|users|account|accounts|profile|me|organization|member|members)\\b/i;

        const normalize = (value) => typeof value === "string" ? value.trim() : "";
        const assign = (field, value) => {
          const next = normalize(value);
          if (next && !result[field]) result[field] = next;
        };
        const fieldForKey = (key) => {
          const normalized = String(key || "").toLowerCase();
          for (const [field, keys] of Object.entries(wantedKeys)) {
            if (keys.some((wanted) => normalized === wanted.toLowerCase() || normalized.endsWith("." + wanted.toLowerCase()))) {
              return field;
            }
          }
          return "";
        };
        const visit = (value, keyHint = "", depth = 0) => {
          if (depth > 8) return;
          if (value == null || seen.has(value)) return;
          const field = fieldForKey(keyHint);

          if (typeof value === "string") {
            const text = value.trim();
            if (!text) return;
            if (field) assign(field, text);
            if (field === "email") assign("email", text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/i)?.[0] || "");
            if (!result.phone) assign("phone", text.match(/(?:\\+?86[-\\s]?)?1[3-9]\\d{9}/)?.[0] || "");
            if ((text.startsWith("{") && text.endsWith("}")) || (text.startsWith("[") && text.endsWith("]"))) {
              try { visit(JSON.parse(text), keyHint, depth + 1); } catch {}
            }
            return;
          }

          if (typeof value === "number" && field === "userId") {
            assign("userId", String(value));
            return;
          }

          if (typeof value !== "object") return;
          seen.add(value);

          if (Array.isArray(value)) {
            value.slice(0, 200).forEach((item) => visit(item, keyHint, depth + 1));
            return;
          }

          for (const [key, item] of Object.entries(value)) {
            if (tokenLikeKey.test(key)) continue;
            visit(item, key, depth + 1);
          }
        };

        for (const storage of [localStorage, sessionStorage]) {
          try {
            for (let index = 0; index < storage.length; index += 1) {
              const key = storage.key(index);
              if (!key) continue;
              visit(storage.getItem(key), key);
            }
          } catch {}
        }

        for (const key of ["__NEXT_DATA__", "__NUXT_DATA__", "__INITIAL_STATE__", "__APOLLO_STATE__"]) {
          try {
            const el = document.getElementById(key);
            if (el?.textContent) visit(el.textContent, key);
          } catch {}
        }

        for (const key of ["__NEXT_DATA__", "__NUXT__", "__INITIAL_STATE__", "__APOLLO_STATE__", "__REACT_QUERY_STATE__"]) {
          try { visit(window[key], key); } catch {}
        }

        const fetchAccountJson = async (endpoint) => {
          try {
            const response = await fetch(endpoint, {
              credentials: "include",
              headers: { Accept: "application/json, text/plain, */*" },
              referrer: "https://platform.deepseek.com/usage",
              referrerPolicy: "strict-origin-when-cross-origin"
            });
            const contentType = response.headers.get("content-type") || "";
            if (!response.ok || !contentType.includes("json")) return;
            visit(await response.json(), endpoint);
          } catch {}
        };

        const knownEndpoints = [
          "/users/get_user_summary",
          "/users/current",
          "/users/profile",
          "/users/info",
          "/api/v0/users/current",
          "/api/v0/users/profile",
          "/api/v0/users/info",
          "/api/v0/user",
          "/api/v0/user/current",
          "/api/v0/user/profile",
          "/api/v0/user/info",
          "/api/v0/account",
          "/api/v0/account/profile",
          "/api/v0/account/info",
          "/api/v0/profile",
          "/api/v0/me"
        ];
        for (const endpoint of knownEndpoints) {
          await fetchAccountJson(endpoint);
          if (result.email) break;
        }

        try {
          const seenUrls = new Set();
          const urls = performance
            .getEntriesByType("resource")
            .map((entry) => entry.name)
            .filter((url) => {
              try {
                const next = new URL(url, location.origin);
                if (next.origin !== location.origin || seenUrls.has(next.href)) return false;
                seenUrls.add(next.href);
                return accountPathPattern.test(next.pathname);
              } catch {
                return false;
              }
            })
            .slice(0, 20);
          for (const url of urls) {
            await fetchAccountJson(url);
            if (result.email) break;
          }
        } catch {}

        try {
          if (indexedDB.databases) {
            const databases = await indexedDB.databases();
            for (const databaseInfo of databases.slice(0, 8)) {
              if (!databaseInfo.name) continue;
              await new Promise((resolve) => {
                const request = indexedDB.open(databaseInfo.name);
                request.onerror = () => resolve();
                request.onsuccess = () => {
                  const db = request.result;
                  const stores = Array.from(db.objectStoreNames).slice(0, 12);
                  if (!stores.length) {
                    db.close();
                    resolve();
                    return;
                  }

                  let pending = stores.length;
                  const done = () => {
                    pending -= 1;
                    if (pending <= 0) {
                      db.close();
                      resolve();
                    }
                  };

                  for (const storeName of stores) {
                    try {
                      const tx = db.transaction(storeName, "readonly");
                      const store = tx.objectStore(storeName);
                      const getAll = store.getAll(undefined, 80);
                      getAll.onerror = done;
                      getAll.onsuccess = () => {
                        visit(getAll.result, storeName);
                        done();
                      };
                    } catch {
                      done();
                    }
                  }
                };
              });
            }
          }
        } catch {}

        return result;
      })()
    `);

    return asRecord(hints) ? (hints as AccountHints) : {};
  } catch {
    return {};
  }
}

async function syncPlatformAccount(win: BrowserWindow, capture?: UsageResponseCapture) {
  const endpoints = ["/users/get_user_summary", "/api/v0/users/current", "/api/v0/user", "/users/current"];
  let payload: unknown = null;

  for (const endpoint of endpoints) {
    try {
      const data = await fetchJson(win, endpoint);
      if (isSuccessfulApiPayload(data)) {
        payload = data;
        break;
      }
    } catch {
      // Try the next known account endpoint.
    }
  }

  const capturedHints = capture?.getAccountHints() ?? {};
  const browserHints = await readBrowserAccountHints(win);
  const hints: AccountHints = {};
  mergeAccountHints(hints, capturedHints);
  mergeAccountHints(hints, browserHints);
  const email =
    findStringByKey(payload, ["email", "mail", "user_email"]) ?? hints.email;
  const phone = findStringByKey(payload, ["phone", "mobile", "phone_number", "mobile_phone"]) ?? hints.phone;
  const userId = findStringByKey(payload, ["user_id", "userid", "id", "uid", "account_id"]) ?? hints.userId;
  const name = findStringByKey(payload, ["name", "username", "display_name", "nickname", "full_name"]) ?? hints.name;
  const currency = findStringByKey(payload, ["currency", "currency_code", "currencyCode"]) ?? hints.currency;
  const displayName = email ?? phone ?? name ?? userId ?? "DeepSeek 账号";
  const account: PlatformAccount = {
    displayName,
    email,
    phone,
    userId,
    currency,
    syncedAt: new Date().toISOString()
  };

  savePlatformAccount(account);
  return account;
}

function normalizeAmount(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;

  const normalized = value.replace(/[,$¥￥\s]/g, "");
  if (!normalized || !Number.isFinite(Number(normalized))) return null;
  return normalized;
}

function firstAmountByKey(node: Record<string, unknown>, keys: string[]): string | null {
  const wanted = new Set(keys.map((key) => key.toLowerCase()));
  for (const [key, value] of Object.entries(node)) {
    if (wanted.has(key.toLowerCase())) {
      const amount = normalizeAmount(value);
      if (amount != null) return amount;
    }
  }
  return null;
}

function firstStringByKey(node: Record<string, unknown>, keys: string[]): string | null {
  const wanted = new Set(keys.map((key) => key.toLowerCase()));
  for (const [key, value] of Object.entries(node)) {
    if (wanted.has(key.toLowerCase()) && typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

function findStructuredBalances(value: unknown): BalanceSnapshot["balances"] {
  const seen = new Set<unknown>();
  const balances = new Map<string, BalanceSnapshot["balances"][number]>();

  function visit(node: unknown) {
    if (!node || typeof node !== "object" || seen.has(node)) return;
    seen.add(node);

    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }

    const record = node as Record<string, unknown>;
    const currency = firstStringByKey(record, ["currency", "currency_code", "currencyCode"]);
    if (currency) {
      const totalBalance = firstAmountByKey(record, [
        "total_balance",
        "totalBalance",
        "available_balance",
        "availableBalance",
        "remaining_balance",
        "remainingBalance",
        "balance",
        "amount"
      ]);

      if (totalBalance != null) {
        const normalizedCurrency = currency.toUpperCase();
        balances.set(normalizedCurrency, {
          currency: normalizedCurrency,
          totalBalance,
          grantedBalance:
            firstAmountByKey(record, ["granted_balance", "grantedBalance", "grant_balance", "grantBalance"]) ?? "0",
          toppedUpBalance:
            firstAmountByKey(record, ["topped_up_balance", "toppedUpBalance", "recharge_balance", "rechargeBalance"]) ??
            totalBalance
        });
      }
    }

    Object.values(record).forEach(visit);
  }

  visit(value);
  return Array.from(balances.values());
}

function findTextBalances(text: string): BalanceSnapshot["balances"] {
  const normalized = text.replace(/\s+/g, " ");
  const section = normalized.match(/充值余额([\s\S]*?)本月消费/)?.[1];
  if (!section) return [];

  const balances: BalanceSnapshot["balances"] = [];
  const usd = section.match(/\$\s*([\d,.]+)/)?.[1];
  const cny = section.match(/¥\s*([\d,.]+)/)?.[1];

  if (usd) {
    balances.push({
      currency: "USD",
      totalBalance: usd.replace(/,/g, ""),
      grantedBalance: "0",
      toppedUpBalance: usd.replace(/,/g, "")
    });
  }

  if (cny) {
    balances.push({
      currency: "CNY",
      totalBalance: cny.replace(/,/g, ""),
      grantedBalance: "0",
      toppedUpBalance: cny.replace(/,/g, "")
    });
  }

  return balances;
}

async function syncBalanceSnapshot(win: BrowserWindow) {
  const endpoints = ["/users/get_user_summary", "/api/v0/users/current", "/api/v0/user", "/users/current"];
  for (const endpoint of endpoints) {
    try {
      const data = await fetchJson(win, endpoint);
      const balances = findStructuredBalances(data);
      if (balances.length) {
        saveBalanceSnapshot({
          fetchedAt: new Date().toISOString(),
          isAvailable: true,
          balances
        });
        return;
      }
    } catch {
      // Fall back to the rendered page text below.
    }
  }

  const text = (await win.webContents.executeJavaScript("document.body.innerText")) as string;
  const balances = findTextBalances(text);

  saveBalanceSnapshot({
    fetchedAt: new Date().toISOString(),
    isAvailable: balances.length > 0,
    balances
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
  const networkCapture = startNetworkCapture(win.webContents.session);
  const usageCapture = startUsageResponseCapture(win);

  // 交互式同步时立即显示窗口，减少用户等待感知
  if (interactive) {
    win.show();
    win.focus();
  }

  try {
    await ensureUsagePage(win);
    await waitForNetworkSettle();

    if (!(await isLoggedIn(win))) {
      if (!interactive) {
        return {
          ok: false,
          needsLogin: true,
          months: [],
          inserted: 0,
          updated: 0,
          skipped: 0,
          account: null,
          diagnostics: diagnosticsFrom(networkCapture.detectedRequests),
          message: "需要登录 DeepSeek 开放平台。"
        };
      }

      const loggedIn = await waitForLogin(win);
      if (!loggedIn) {
        return {
          ok: false,
          needsLogin: true,
          months: [],
          inserted: 0,
          updated: 0,
          skipped: 0,
          account: null,
          diagnostics: diagnosticsFrom(networkCapture.detectedRequests),
          message: "未完成 DeepSeek 开放平台登录。"
        };
      }

      // Login successful — hide window and return to app immediately
      win.hide();
      app.focus();
    }

    await ensureUsagePage(win);
    await waitForNetworkSettle(2200);
    const account = await syncPlatformAccount(win, usageCapture);
    await syncBalanceSnapshot(win);

    const months: SyncMonthResult[] = [];
    const failures: string[] = [];
    for (const item of recentMonths(12)) {
      try {
        let imported = await fetchUsageJson(win, item.year, item.month, usageCapture);
        if (imported.received === 0) {
          const filePath = await downloadUsageZip(win, item.year, item.month);
          imported = importUsageExportFile(filePath);
          fs.rmSync(filePath, { force: true });
        }
        months.push({
          year: item.year,
          month: item.month,
          received: imported.received,
          inserted: imported.inserted,
          updated: imported.updated,
          skipped: imported.skipped
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "未知错误";
        failures.push(`${item.year}-${String(item.month).padStart(2, "0")} ${message}`);
        months.push({ ...item, received: 0, inserted: 0, updated: 0, skipped: 0, error: message });
      }
    }

    const inserted = months.reduce((sum, item) => sum + item.inserted, 0);
    const updated = months.reduce((sum, item) => sum + item.updated, 0);
    const skipped = months.reduce((sum, item) => sum + item.skipped, 0);
    const received = months.reduce((sum, item) => sum + item.received, 0);
    return {
      ok: true,
      needsLogin: false,
      months,
      inserted,
      updated,
      skipped,
      account,
      diagnostics: diagnosticsFrom(networkCapture.detectedRequests),
      message:
        received > 0
          ? inserted > 0
            ? `同步完成，新增 ${inserted} 条。`
          : updated > 0
              ? `同步完成，更新 ${updated} 条。`
              : "同步完成，数据已是最新。"
          : failures.length
            ? "已登录 DeepSeek，但暂时没有抓到用量数据，请重新点一次同步。"
            : `已登录 ${account.displayName}，最近 12 个月暂无用量数据。`
    };
  } finally {
    usageCapture.stop();
    networkCapture.stop();
    if (!win.isDestroyed()) win.close();
    app.focus();
  }
}
