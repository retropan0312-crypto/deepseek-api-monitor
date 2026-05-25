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

export type MonitorApi = {
  getSummary: (range: SummaryRange) => Promise<DashboardSummary>;
  importUsageFile: () => Promise<{
    filePath: string | null;
    received: number;
    inserted: number;
    skipped: number;
  }>;
  syncHistory: (interactive?: boolean) => Promise<{
    ok: boolean;
    needsLogin: boolean;
    inserted: number;
    skipped: number;
    message: string;
  }>;
  recordUsage: (payload: unknown) => Promise<unknown>;
  resetData: () => Promise<{ ok: boolean }>;
};

declare global {
  interface Window {
    deepseekMonitor: MonitorApi;
  }
}
