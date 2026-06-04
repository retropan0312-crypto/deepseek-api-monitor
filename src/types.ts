export type SummaryRange = 7 | 30;

export type BalanceSnapshot = {
  fetchedAt: string;
  isAvailable: boolean;
  balances: Array<{
    currency: string;
    totalBalance: string;
    grantedBalance: string;
    toppedUpBalance: string;
  }>;
};

export type DashboardSummary = {
  balance: BalanceSnapshot | null;
  platformAccount: {
    displayName: string;
    email?: string;
    phone?: string;
    userId?: string;
    currency?: string;
    syncedAt: string;
  } | null;
  monthSpendUsd: number;
  monthSpendCny: number;
  requestCount: number;
  totalTokens: number;
  rangeSpendUsd: number;
  rangeSpendCny: number;
  rangeRequestCount: number;
  rangeTokens: number;
  models: Array<{
    model: string;
    requestCount: number;
    totalTokens: number;
    spendUsd: number;
    spendCny: number;
    promptTokens: number;
    completionTokens: number;
  }>;
  daily: Array<{
    date: string;
    totalTokens: number;
    spendUsd: number;
    spendCny: number;
    requestCount: number;
  }>;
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

export type SyncDiagnostics = {
  detectedRequests: DetectedNetworkRequest[];
  lastExportDebug: {
    url: string;
    method: string;
    status?: number;
    responseContentType?: string;
    sentHeaderNames: string[];
    tokenExists: boolean;
    cookieCount: number;
    errorJson: unknown;
    timestamp: string;
  } | null;
};

export type MonitorApi = {
  getSummary: (range: SummaryRange) => Promise<DashboardSummary>;
  importUsageFile: () => Promise<{
    filePath: string | null;
    received: number;
    inserted: number;
    updated: number;
    skipped: number;
  }>;
  syncHistory: (interactive?: boolean) => Promise<{
    ok: boolean;
    needsLogin: boolean;
    inserted: number;
    updated: number;
    skipped: number;
    account: DashboardSummary["platformAccount"];
    diagnostics: SyncDiagnostics;
    message: string;
  }>;
  setWindowMode: (mode: "full" | "mini") => Promise<{ ok: boolean }>;
  recordUsage: (payload: unknown) => Promise<unknown>;
  resetData: () => Promise<{ ok: boolean }>;
};

declare global {
  interface Window {
    deepseekMonitor: MonitorApi;
  }
}
