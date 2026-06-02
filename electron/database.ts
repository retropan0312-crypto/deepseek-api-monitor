import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import { estimateCostUsd, type UsagePayload } from "./pricing";

export type UsageRecordInput = {
  model: string;
  usage: UsagePayload;
  requestId?: string | null;
  source?: string;
  sourceRef?: string | null;
  createdAt?: string;
};

export type ImportedUsageRecordInput = {
  createdAt: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens: number;
  estimatedCostUsd: number;
  costCny?: number;
  requestCount?: number;
  sourceRef: string;
};

export type SummaryRange = 7 | 30;

export type DashboardSummary = {
  balance: BalanceSnapshot | null;
  platformAccount: PlatformAccount | null;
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

export type PlatformAccount = {
  displayName: string;
  email?: string;
  phone?: string;
  userId?: string;
  currency?: string;
  syncedAt: string;
};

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

let db: Database.Database | null = null;

function dateKeyFromIso(iso: string): string {
  const date = new Date(iso);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function addDays(date: Date, amount: number): Date {
  const next = new Date(date);
  next.setDate(next.getDate() + amount);
  return next;
}

function hasColumn(table: string, column: string): boolean {
  const rows = getDb().prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((row) => row.name === column);
}

function migrateDatabase() {
  if (!hasColumn("usage_records", "request_count")) {
    getDb().exec("ALTER TABLE usage_records ADD COLUMN request_count INTEGER NOT NULL DEFAULT 1");
  }

  if (!hasColumn("usage_records", "source_ref")) {
    getDb().exec("ALTER TABLE usage_records ADD COLUMN source_ref TEXT");
  }

  if (!hasColumn("usage_records", "cost_cny")) {
    getDb().exec("ALTER TABLE usage_records ADD COLUMN cost_cny REAL NOT NULL DEFAULT 0");
  }

  getDb().exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_records_source_ref
      ON usage_records(source_ref)
      WHERE source_ref IS NOT NULL;
  `);
}

export function openDatabase(userDataPath: string): Database.Database {
  if (db) return db;

  fs.mkdirSync(userDataPath, { recursive: true });
  const databasePath = path.join(userDataPath, "deepseek-monitor.sqlite");
  db = new Database(databasePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS usage_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      date_key TEXT NOT NULL,
      model TEXT NOT NULL,
      request_count INTEGER NOT NULL DEFAULT 1,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      prompt_cache_hit_tokens INTEGER NOT NULL DEFAULT 0,
      prompt_cache_miss_tokens INTEGER NOT NULL DEFAULT 0,
      reasoning_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      cost_cny REAL NOT NULL DEFAULT 0,
      request_id TEXT,
      source_ref TEXT,
      source TEXT NOT NULL DEFAULT 'proxy'
    );

    CREATE INDEX IF NOT EXISTS idx_usage_records_date_key
      ON usage_records(date_key);

    CREATE INDEX IF NOT EXISTS idx_usage_records_model
      ON usage_records(model);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balance_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fetched_at TEXT NOT NULL,
      is_available INTEGER NOT NULL,
      payload TEXT NOT NULL
    );
  `);

  migrateDatabase();

  return db;
}

export function closeDatabase() {
  db?.close();
  db = null;
}

function getDb(): Database.Database {
  if (!db) {
    throw new Error("Database has not been opened.");
  }
  return db;
}

export function saveSetting(key: string, value: string) {
  getDb()
    .prepare(
      `INSERT INTO settings (key, value, updated_at)
       VALUES (@key, @value, @updatedAt)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run({ key, value, updatedAt: new Date().toISOString() });
}

export function getSetting(key: string): string | null {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? null;
}

export function savePlatformAccount(account: PlatformAccount) {
  saveSetting("platform_account", JSON.stringify(account));
}

export function getPlatformAccount(): PlatformAccount | null {
  const value = getSetting("platform_account");
  if (!value) return null;

  try {
    return JSON.parse(value) as PlatformAccount;
  } catch {
    return null;
  }
}

export function insertUsageRecord(input: UsageRecordInput) {
  const createdAt = input.createdAt ?? new Date().toISOString();
  const usage = input.usage;
  const record = {
    createdAt,
    dateKey: dateKeyFromIso(createdAt),
    model: input.model || usage.model,
    promptTokens: usage.prompt_tokens ?? 0,
    completionTokens: usage.completion_tokens ?? 0,
    totalTokens: usage.total_tokens ?? (usage.prompt_tokens ?? 0) + (usage.completion_tokens ?? 0),
    promptCacheHitTokens: usage.prompt_cache_hit_tokens ?? 0,
    promptCacheMissTokens:
      usage.prompt_cache_miss_tokens ?? Math.max((usage.prompt_tokens ?? 0) - (usage.prompt_cache_hit_tokens ?? 0), 0),
    reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? 0,
    estimatedCostUsd: estimateCostUsd({ ...usage, model: input.model || usage.model }),
    requestId: input.requestId ?? null,
    requestCount: 1,
    sourceRef: input.sourceRef ?? null,
    source: input.source ?? "proxy"
  };

  getDb()
    .prepare(
      `INSERT INTO usage_records (
        created_at,
        date_key,
        model,
        request_count,
        prompt_tokens,
        completion_tokens,
        total_tokens,
        prompt_cache_hit_tokens,
        prompt_cache_miss_tokens,
        reasoning_tokens,
        estimated_cost_usd,
        cost_cny,
        request_id,
        source_ref,
        source
      ) VALUES (
        @createdAt,
        @dateKey,
        @model,
        @requestCount,
        @promptTokens,
        @completionTokens,
        @totalTokens,
        @promptCacheHitTokens,
        @promptCacheMissTokens,
        @reasoningTokens,
        @estimatedCostUsd,
        0,
        @requestId,
        @sourceRef,
        @source
      )`
    )
    .run(record);

  return record;
}

export function importUsageRecords(records: ImportedUsageRecordInput[]) {
  const insert = getDb().prepare(
    `INSERT INTO usage_records (
      created_at,
      date_key,
      model,
      request_count,
      prompt_tokens,
      completion_tokens,
      total_tokens,
      prompt_cache_hit_tokens,
      prompt_cache_miss_tokens,
      reasoning_tokens,
      estimated_cost_usd,
      cost_cny,
      request_id,
      source_ref,
      source
    ) VALUES (
      @createdAt,
      @dateKey,
      @model,
      @requestCount,
      @promptTokens,
      @completionTokens,
      @totalTokens,
      0,
      @promptTokens,
      0,
      @estimatedCostUsd,
      @costCny,
      NULL,
      @sourceRef,
      'import'
    )
    ON CONFLICT(source_ref) WHERE source_ref IS NOT NULL DO UPDATE SET
      created_at = excluded.created_at,
      date_key = excluded.date_key,
      model = excluded.model,
      request_count = excluded.request_count,
      prompt_tokens = excluded.prompt_tokens,
      completion_tokens = excluded.completion_tokens,
      total_tokens = excluded.total_tokens,
      prompt_cache_hit_tokens = excluded.prompt_cache_hit_tokens,
      prompt_cache_miss_tokens = excluded.prompt_cache_miss_tokens,
      reasoning_tokens = excluded.reasoning_tokens,
      estimated_cost_usd = excluded.estimated_cost_usd,
      cost_cny = excluded.cost_cny,
      source = excluded.source`
  );
  const exists = getDb().prepare("SELECT 1 FROM usage_records WHERE source_ref = ? LIMIT 1");

  const run = getDb().transaction((items: ImportedUsageRecordInput[]) => {
    let inserted = 0;
    let updated = 0;
    for (const item of items) {
      const alreadyExists = Boolean(exists.get(item.sourceRef));
      const info = insert.run({
        createdAt: item.createdAt,
        dateKey: dateKeyFromIso(item.createdAt),
        model: item.model,
        requestCount: item.requestCount ?? 1,
        promptTokens: item.promptTokens ?? 0,
        completionTokens: item.completionTokens ?? 0,
        totalTokens: item.totalTokens,
        estimatedCostUsd: item.estimatedCostUsd,
        costCny: item.costCny ?? 0,
        sourceRef: item.sourceRef
      });
      if (!alreadyExists && info.changes > 0) {
        inserted += 1;
      } else if (alreadyExists && info.changes > 0) {
        updated += 1;
      }
    }
    return { inserted, updated };
  });
  const result = run(records);

  return {
    received: records.length,
    inserted: result.inserted,
    updated: result.updated
  };
}

export function saveBalanceSnapshot(snapshot: BalanceSnapshot) {
  getDb()
    .prepare(
      `INSERT INTO balance_snapshots (fetched_at, is_available, payload)
       VALUES (@fetchedAt, @isAvailable, @payload)`
    )
    .run({
      fetchedAt: snapshot.fetchedAt,
      isAvailable: snapshot.isAvailable ? 1 : 0,
      payload: JSON.stringify(snapshot)
    });
}

export function getLatestBalanceSnapshot(): BalanceSnapshot | null {
  const row = getDb()
    .prepare("SELECT payload FROM balance_snapshots ORDER BY fetched_at DESC LIMIT 1")
    .get() as { payload: string } | undefined;

  return row ? (JSON.parse(row.payload) as BalanceSnapshot) : null;
}

export function resetDatabase() {
  getDb().exec(`
    DELETE FROM usage_records;
    DELETE FROM balance_snapshots;
    DELETE FROM settings;
  `);
}

export function getDashboardSummary(range: SummaryRange): DashboardSummary {
  const today = new Date();
  const rangeStart = dateKeyFromIso(addDays(today, -(range - 1)).toISOString());
  const monthStart = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-01`;

  const totals = getDb()
    .prepare(
      `SELECT
        COALESCE(SUM(total_tokens), 0) AS totalTokens,
        COALESCE(SUM(estimated_cost_usd), 0) AS spendUsd,
        COALESCE(SUM(cost_cny), 0) AS spendCny,
        COALESCE(SUM(request_count), 0) AS requestCount
       FROM usage_records`
    )
    .get() as { totalTokens: number; spendUsd: number; spendCny: number; requestCount: number };

  const month = getDb()
    .prepare(
      `SELECT
        COALESCE(SUM(estimated_cost_usd), 0) AS spendUsd,
        COALESCE(SUM(cost_cny), 0) AS spendCny
       FROM usage_records
       WHERE date_key >= ?`
    )
    .get(monthStart) as { spendUsd: number; spendCny: number };

  const rangeTotals = getDb()
    .prepare(
      `SELECT
        COALESCE(SUM(total_tokens), 0) AS totalTokens,
        COALESCE(SUM(estimated_cost_usd), 0) AS spendUsd,
        COALESCE(SUM(cost_cny), 0) AS spendCny,
        COALESCE(SUM(request_count), 0) AS requestCount
       FROM usage_records
       WHERE date_key >= ?`
    )
    .get(rangeStart) as { totalTokens: number; spendUsd: number; spendCny: number; requestCount: number };

  const models = getDb()
    .prepare(
      `SELECT
        model,
        COALESCE(SUM(request_count), 0) AS requestCount,
        COALESCE(SUM(total_tokens), 0) AS totalTokens,
        COALESCE(SUM(estimated_cost_usd), 0) AS spendUsd,
        COALESCE(SUM(cost_cny), 0) AS spendCny,
        COALESCE(SUM(prompt_tokens), 0) AS promptTokens,
        COALESCE(SUM(completion_tokens), 0) AS completionTokens
       FROM usage_records
       WHERE date_key >= ?
       GROUP BY model
       ORDER BY totalTokens DESC`
    )
    .all(rangeStart) as DashboardSummary["models"];

  const rows = getDb()
    .prepare(
      `SELECT
        date_key AS date,
        COALESCE(SUM(total_tokens), 0) AS totalTokens,
        COALESCE(SUM(estimated_cost_usd), 0) AS spendUsd,
        COALESCE(SUM(cost_cny), 0) AS spendCny,
        COALESCE(SUM(request_count), 0) AS requestCount
       FROM usage_records
       WHERE date_key >= ?
       GROUP BY date_key
       ORDER BY date_key ASC`
    )
    .all(rangeStart) as DashboardSummary["daily"];

  const rowMap = new Map(rows.map((row) => [row.date, row]));
  const daily = Array.from({ length: range }, (_, index) => {
    const key = dateKeyFromIso(addDays(today, index - range + 1).toISOString());
    return rowMap.get(key) ?? { date: key, totalTokens: 0, spendUsd: 0, spendCny: 0, requestCount: 0 };
  });

  return {
    balance: getLatestBalanceSnapshot(),
    platformAccount: getPlatformAccount(),
    monthSpendUsd: Number(month.spendUsd ?? 0),
    monthSpendCny: Number(month.spendCny ?? 0),
    requestCount: totals.requestCount,
    totalTokens: Number(totals.totalTokens ?? 0),
    rangeSpendUsd: Number(rangeTotals.spendUsd ?? 0),
    rangeSpendCny: Number(rangeTotals.spendCny ?? 0),
    rangeRequestCount: rangeTotals.requestCount,
    rangeTokens: Number(rangeTotals.totalTokens ?? 0),
    models,
    daily
  };
}
