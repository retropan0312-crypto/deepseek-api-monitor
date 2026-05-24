import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const zipPath = process.argv[2];
if (!zipPath) {
  throw new Error("Usage: node scripts/import-deepseek-export.mjs /path/to/usage_data.zip");
}

const dbPath = path.join(os.homedir(), "Library", "Application Support", "DeepSeek Monitor", "deepseek-monitor.sqlite");
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

function normalizeHeader(value) {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[()（）]/g, "");
}

function parseCsv(text) {
  const rows = [];
  let field = "";
  let row = [];
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (char === '"' && inQuotes && next === '"') {
      field += '"';
      index += 1;
      continue;
    }
    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (char === "," && !inQuotes) {
      row.push(field.trim());
      field = "";
      continue;
    }
    if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && next === "\n") index += 1;
      row.push(field.trim());
      field = "";
      if (row.some(Boolean)) rows.push(row);
      row = [];
      continue;
    }
    field += char;
  }

  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  const headers = rows[0] ?? [];
  return rows.slice(1).map((values) =>
    Object.fromEntries(headers.map((header, index) => [normalizeHeader(header), values[index] ?? ""]))
  );
}

function number(value) {
  const parsed = Number(String(value ?? "").replace(/[,$¥￥\s]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseExport(filePath) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "deepseek-usage-"));
  try {
    execFileSync("/usr/bin/unzip", ["-o", filePath, "-d", tempDir], { stdio: "ignore" });
    const files = fs.readdirSync(tempDir);
    const amountFile = files.find((file) => file.toLowerCase().startsWith("amount-") && file.endsWith(".csv"));
    const costFile = files.find((file) => file.toLowerCase().startsWith("cost-") && file.endsWith(".csv"));
    const groups = new Map();
    const group = (date, model) => {
      const key = `${date}:${model}`;
      if (!groups.has(key)) {
        groups.set(key, {
          date,
          model,
          requestCount: 0,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          costCny: 0,
          costUsd: 0
        });
      }
      return groups.get(key);
    };

    if (amountFile) {
      for (const row of parseCsv(fs.readFileSync(path.join(tempDir, amountFile), "utf8"))) {
        const date = row.utc_date || row.date;
        const model = row.model;
        const type = row.type;
        const amount = number(row.amount);
        if (!date || !model || !type) continue;
        const target = group(date, model);
        if (type === "request_count") target.requestCount += amount;
        if (type === "output_tokens") target.completionTokens += amount;
        if (type.includes("input") || type.includes("cache")) target.promptTokens += amount;
        if (type.includes("tokens")) target.totalTokens += amount;
      }
    }

    if (costFile) {
      for (const row of parseCsv(fs.readFileSync(path.join(tempDir, costFile), "utf8"))) {
        const date = row.utc_date || row.date;
        const model = row.model;
        if (!date || !model) continue;
        const target = group(date, model);
        if (String(row.currency).toUpperCase() === "CNY") target.costCny += number(row.cost);
        else target.costUsd += number(row.cost);
      }
    }

    return [...groups.values()].filter(
      (item) => item.requestCount || item.totalTokens || item.costCny || item.costUsd
    );
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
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
`);

const columns = db.prepare("PRAGMA table_info(usage_records)").all().map((row) => row.name);
if (!columns.includes("request_count")) db.exec("ALTER TABLE usage_records ADD COLUMN request_count INTEGER NOT NULL DEFAULT 1");
if (!columns.includes("source_ref")) db.exec("ALTER TABLE usage_records ADD COLUMN source_ref TEXT");
if (!columns.includes("cost_cny")) db.exec("ALTER TABLE usage_records ADD COLUMN cost_cny REAL NOT NULL DEFAULT 0");
db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_records_source_ref ON usage_records(source_ref) WHERE source_ref IS NOT NULL`);

const insert = db.prepare(`
  INSERT OR IGNORE INTO usage_records (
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
    @costUsd,
    @costCny,
    NULL,
    @sourceRef,
    'deepseek-export'
  )
`);

const records = parseExport(zipPath);
let inserted = 0;
const run = db.transaction(() => {
  for (const item of records) {
    const sourceRef = `deepseek-export:${crypto
      .createHash("sha256")
      .update(`${path.basename(zipPath)}:${item.date}:${item.model}`)
      .digest("hex")}`;
    inserted += Number(
      insert.run({
        createdAt: `${item.date}T12:00:00.000Z`,
        dateKey: item.date,
        model: item.model,
        requestCount: Math.max(Math.round(item.requestCount), 1),
        promptTokens: item.promptTokens,
        completionTokens: item.completionTokens,
        totalTokens: item.totalTokens,
        costUsd: item.costUsd,
        costCny: item.costCny,
        sourceRef
      }).changes
    );
  }
});
run();

const totals = db
  .prepare(
    `SELECT COALESCE(SUM(request_count), 0) AS requests,
            COALESCE(SUM(total_tokens), 0) AS tokens,
            COALESCE(SUM(cost_cny), 0) AS cny
     FROM usage_records`
  )
  .get();
db.close();

console.log(JSON.stringify({ dbPath, received: records.length, inserted, totals }, null, 2));
