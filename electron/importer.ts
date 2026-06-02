import { dialog } from "electron";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { importUsageRecords, type ImportedUsageRecordInput } from "./database";

type ImportResult = {
  filePath: string | null;
  received: number;
  inserted: number;
  updated: number;
  skipped: number;
};

type CsvRow = Record<string, string>;

const HEADER_ALIASES = {
  date: ["date", "day", "日期", "时间", "created_at", "created at"],
  model: ["model", "模型", "模型名", "model_name"],
  requestCount: ["requests", "request_count", "api requests", "api 请求次数", "请求次数", "调用次数"],
  promptTokens: ["prompt_tokens", "input_tokens", "输入 tokens", "输入token", "prompt tokens"],
  completionTokens: ["completion_tokens", "output_tokens", "输出 tokens", "输出token", "completion tokens"],
  totalTokens: ["total_tokens", "tokens", "total tokens", "总 tokens", "总token", "tokens 数"],
  spend: ["cost", "spend", "amount", "消费金额", "费用", "金额", "estimated_cost_usd"]
};

function normalizeHeader(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[()（）]/g, "");
}

function aggregateDeepSeekZip(filePath: string): ImportedUsageRecordInput[] {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "deepseek-usage-"));
  try {
    execFileSync("/usr/bin/unzip", ["-o", filePath, "-d", tempDir]);
    const files = fs.readdirSync(tempDir);
    const amountFile = files.find((file) => file.toLowerCase().startsWith("amount-") && file.endsWith(".csv"));
    const costFile = files.find((file) => file.toLowerCase().startsWith("cost-") && file.endsWith(".csv"));
    const grouped = new Map<
      string,
      {
        date: string;
        model: string;
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
        requestCount: number;
        costCny: number;
        estimatedCostUsd: number;
      }
    >();

    const getGroup = (date: string, model: string) => {
      const key = `${date}:${model}`;
      const existing = grouped.get(key);
      if (existing) return existing;

      const next = {
        date,
        model,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        requestCount: 0,
        costCny: 0,
        estimatedCostUsd: 0
      };
      grouped.set(key, next);
      return next;
    };

    if (amountFile) {
      const rows = parseCsv(fs.readFileSync(path.join(tempDir, amountFile), "utf8"));
      for (const row of rows) {
        const date = readByAliases(row, ["utc_date", "date", "日期"]);
        const model = readByAliases(row, HEADER_ALIASES.model);
        const type = readByAliases(row, ["type", "类型"]);
        const amount = parseNumber(readByAliases(row, ["amount", "数量"]));
        if (!date || !model || !type) continue;

        const group = getGroup(date, model);
        if (type === "request_count") {
          group.requestCount += amount;
          continue;
        }

        if (type === "output_tokens") {
          group.completionTokens += amount;
        } else if (type.includes("input") || type.includes("cache")) {
          group.promptTokens += amount;
        }

        if (type.includes("tokens")) {
          group.totalTokens += amount;
        }
      }
    }

    if (costFile) {
      const rows = parseCsv(fs.readFileSync(path.join(tempDir, costFile), "utf8"));
      for (const row of rows) {
        const date = readByAliases(row, ["utc_date", "date", "日期"]);
        const model = readByAliases(row, HEADER_ALIASES.model);
        const currency = readByAliases(row, ["currency", "币种"]).toUpperCase();
        const cost = parseNumber(readByAliases(row, ["cost", "消费金额", "金额"]));
        if (!date || !model) continue;

        const group = getGroup(date, model);
        if (currency === "CNY") {
          group.costCny += cost;
        } else {
          group.estimatedCostUsd += cost;
        }
      }
    }

    return Array.from(grouped.values())
      .filter((item) => item.totalTokens || item.requestCount || item.costCny || item.estimatedCostUsd)
      .map((item) => ({
        createdAt: parseDate(item.date),
        model: item.model,
        promptTokens: item.promptTokens,
        completionTokens: item.completionTokens,
        totalTokens: item.totalTokens,
        estimatedCostUsd: item.estimatedCostUsd,
        costCny: item.costCny,
        requestCount: Math.round(item.requestCount),
        sourceRef: `deepseek-export:${item.date}:${item.model}`
      }));
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function readByAliases(row: CsvRow, aliases: string[]): string {
  const normalized = new Map(Object.entries(row).map(([key, value]) => [normalizeHeader(key), value]));
  for (const alias of aliases) {
    const value = normalized.get(normalizeHeader(alias));
    if (value != null && value !== "") return value;
  }
  return "";
}

function parseNumber(value: string): number {
  if (!value) return 0;
  const normalized = value.replace(/[,$¥￥\s]/g, "");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseDate(value: string): string {
  if (!value) return new Date().toISOString();
  const trimmed = value.trim();
  const normalized = trimmed.replace(/\//g, "-");
  const date = new Date(normalized.length <= 10 ? `${normalized}T12:00:00` : normalized);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function parseCsv(text: string): CsvRow[] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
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
  if (rows.length < 2) return [];

  const headers = rows[0];
  return rows.slice(1).map((values) =>
    Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""]))
  );
}

function toImportRecord(row: CsvRow, filePath: string, index: number): ImportedUsageRecordInput | null {
  const model = readByAliases(row, HEADER_ALIASES.model) || "deepseek-unknown";
  const createdAt = parseDate(readByAliases(row, HEADER_ALIASES.date));
  const promptTokens = parseNumber(readByAliases(row, HEADER_ALIASES.promptTokens));
  const completionTokens = parseNumber(readByAliases(row, HEADER_ALIASES.completionTokens));
  const totalTokens =
    parseNumber(readByAliases(row, HEADER_ALIASES.totalTokens)) || promptTokens + completionTokens;
  const estimatedCostUsd = parseNumber(readByAliases(row, HEADER_ALIASES.spend));
  const rawRequestCount = parseNumber(readByAliases(row, HEADER_ALIASES.requestCount));
  const requestCount = Math.round(rawRequestCount);

  if (!totalTokens && !estimatedCostUsd && !rawRequestCount) return null;

  const hash = crypto
    .createHash("sha256")
    .update(`${path.basename(filePath)}:${index}:${JSON.stringify(row)}`)
    .digest("hex");

  return {
    createdAt,
    model,
    promptTokens,
    completionTokens,
    totalTokens,
    estimatedCostUsd,
    requestCount,
    sourceRef: `import:${hash}`
  };
}

function parseJsonRows(text: string): CsvRow[] {
  const data = JSON.parse(text);
  if (Array.isArray(data)) return data as CsvRow[];
  if (Array.isArray(data.data)) return data.data as CsvRow[];
  if (Array.isArray(data.rows)) return data.rows as CsvRow[];
  return [];
}

export function importUsageExportFile(filePath: string): ImportResult {
  const records = filePath.toLowerCase().endsWith(".zip")
    ? aggregateDeepSeekZip(filePath)
    : (() => {
        const text = fs.readFileSync(filePath, "utf8");
        const rows = filePath.toLowerCase().endsWith(".json") ? parseJsonRows(text) : parseCsv(text);
        return rows
          .map((row, index) => toImportRecord(row, filePath, index + 2))
          .filter((row): row is ImportedUsageRecordInput => Boolean(row));
      })();
  const imported = importUsageRecords(records);

  return {
    filePath,
    received: imported.received,
    inserted: imported.inserted,
    updated: imported.updated,
    skipped: imported.received - imported.inserted - imported.updated
  };
}

export async function importUsageFile(): Promise<ImportResult> {
  const result = await dialog.showOpenDialog({
    title: "导入 DeepSeek 用量导出文件",
    properties: ["openFile"],
    filters: [
      { name: "DeepSeek usage export", extensions: ["zip", "csv", "json"] },
      { name: "All files", extensions: ["*"] }
    ]
  });

  if (result.canceled || !result.filePaths[0]) {
    return { filePath: null, received: 0, inserted: 0, updated: 0, skipped: 0 };
  }

  return importUsageExportFile(result.filePaths[0]);
}
