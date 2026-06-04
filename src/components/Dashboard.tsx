import {
  BarChart3,
  Box,
  Database,
  Download,
  Maximize2,
  Minimize2,
  RefreshCw,
  Settings,
  Trash2,
  Zap
} from "lucide-react";
import { type DashboardSummary, type SummaryRange } from "../types";
import { formatBalance, formatCompactNumber, formatInteger, formatSpend, shortDate } from "./format";
import { useEffect, useRef, useState } from "react";

type DashboardProps = {
  loading: boolean;
  panel: "left" | "right" | "mini";
  range: SummaryRange;
  setRange: (range: SummaryRange) => void;
  status: string;
  summary: DashboardSummary | null;
  syncing: boolean;
  onSync: () => void;
  onImportFile: () => void;
  onRefresh: () => void;
  onResetData: () => void;
  onSetWindowMode: (mode: "full" | "mini") => void;
};

type Account = DashboardSummary["platformAccount"];

function maskEmail(email: string): string {
  const [local, domain = ""] = email.split("@");
  if (!local || !domain) return email;

  const maskedLocal =
    local.length <= 2
      ? `${local[0] ?? "*"}*`
      : `${local[0]}${"*".repeat(Math.min(Math.max(local.length - 2, 2), 6))}${local[local.length - 1]}`;
  const domainParts = domain.split(".");
  const domainName = domainParts[0] ?? "";
  const suffix = domainParts.slice(1).join(".");
  const maskedDomain =
    domainName.length <= 1 ? `${domainName || "*"}*` : `${domainName[0]}${"*".repeat(Math.min(domainName.length - 1, 5))}`;

  return suffix ? `${maskedLocal}@${maskedDomain}.${suffix}` : `${maskedLocal}@${maskedDomain}`;
}

function maskPhone(phone: string): string {
  const compact = phone.replace(/\s+/g, "");
  if (compact.length < 7) return compact.replace(/.(?=.{2})/g, "*");
  return `${compact.slice(0, 3)}****${compact.slice(-4)}`;
}

function maskId(id: string): string {
  if (id.length <= 4) return "*".repeat(id.length);
  return `ID ${"*".repeat(Math.min(id.length - 4, 8))}${id.slice(-4)}`;
}

function isNumericId(value: string | undefined): boolean {
  return Boolean(value && /^\d{5,}$/.test(value.trim()));
}

function accountTitle(account: Account): string {
  if (!account) return "未登录 DeepSeek";
  if (account.email) return maskEmail(account.email);
  if (account.phone) return maskPhone(account.phone);
  if (account.displayName && !isNumericId(account.displayName) && account.displayName !== "DeepSeek 账号") {
    return account.displayName;
  }
  return "DeepSeek 账号";
}

function accountMeta(account: Account): string {
  if (!account) return "登录后显示账号信息";
  if (account.email) return maskEmail(account.email);
  if (account.phone) return maskPhone(account.phone);
  if (account.userId) return maskId(account.userId);
  if (account.displayName && isNumericId(account.displayName)) return maskId(account.displayName);
  return "账号信息已同步";
}

function balanceValue(summary: DashboardSummary | null): string {
  const balances = summary?.balance?.balances ?? [];
  const cny = balances.find((item) => item.currency === "CNY");
  const nonZero = balances.find((item) => Number(item.totalBalance) > 0);
  const first = cny ?? nonZero ?? balances[0];
  return first ? formatBalance(first.currency, first.totalBalance) : "--";
}

function balanceDetail(summary: DashboardSummary | null): string {
  if (!summary?.balance) return "未同步";
  return summary.balance.isAvailable ? "账户可用" : "余额不可用";
}

function modelTitle(model: string, index: number): string {
  if (model.includes("v4-flash") || model.includes("chat")) return "V4 Flash";
  if (model.includes("reasoner")) return "V4 Pro";
  return model || `模型 ${index + 1}`;
}

function modelIconClass(model: string, index: number): string {
  if (model.includes("reasoner") || index % 2 === 1) return "violet";
  return "";
}

function displayModels(summary: DashboardSummary | null) {
  const models = summary?.models ?? [];
  if (models.length) return models.slice(0, 2);

  return [
    {
      model: "deepseek-chat",
      requestCount: 0,
      totalTokens: 0,
      spendUsd: 0,
      spendCny: 0,
      promptTokens: 0,
      completionTokens: 0
    },
    {
      model: "deepseek-reasoner",
      requestCount: 0,
      totalTokens: 0,
      spendUsd: 0,
      spendCny: 0,
      promptTokens: 0,
      completionTokens: 0
    }
  ];
}

function chartData(summary: DashboardSummary | null, range: SummaryRange) {
  const rows = (summary?.daily ?? []).slice(-range);
  if (rows.length) return rows;

  const today = new Date();
  return Array.from({ length: range }, (_, index) => {
    const d = new Date(today);
    d.setDate(d.getDate() - (range - 1 - index));
    return {
      date: d.toISOString().slice(0, 10),
      totalTokens: 0,
      spendUsd: 0,
      spendCny: 0,
      requestCount: 0
    };
  });
}

function TokenBars({
  daily,
  compact = false
}: {
  daily: Array<{ date: string; totalTokens: number }>;
  compact?: boolean;
}) {
  const max = Math.max(...daily.map((item) => item.totalTokens), 1);

  const columns = daily.length;
  const gap = compact ? 9 : columns > 14 ? 6 : 18;
  return (
    <div className={compact ? "ds-bars ds-bars-compact" : "ds-bars"} style={compact ? undefined : { gridTemplateColumns: `repeat(${columns}, 1fr)`, columnGap: `${gap}px` }}>
      {daily.map((item) => {
        const height = item.totalTokens > 0 ? Math.max((item.totalTokens / max) * 100, compact ? 8 : 10) : 6;
        return (
          <div className="ds-bar-wrap" key={item.date}>
            <div className="ds-bar-value">{item.totalTokens ? formatCompactNumber(item.totalTokens) : "0"}</div>
            <div className="ds-bar" style={{ height: `${height}%` }} />
            <div className="ds-bar-label">{shortDate(item.date)}</div>
          </div>
        );
      })}
    </div>
  );
}

export default function Dashboard({ loading, panel, range, setRange, status, summary, syncing, onSync, onImportFile, onRefresh, onResetData, onSetWindowMode }: DashboardProps) {
  const [showSettings, setShowSettings] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);
  const account = summary?.platformAccount ?? null;
  const accountName = accountTitle(account);
  const accountInfo = accountMeta(account);
  const models = displayModels(summary);
  const daily = chartData(summary, range);
  const maxTokens = Math.max(...models.map((item) => item.totalTokens), 1);
  const compactDaily = daily.slice(-7);

  const okStatuses = ["就绪", "已同步"];
  const statusClass = syncing ? "syncing" : okStatuses.includes(status) || status.startsWith("导入完成") || status === "已取消导入" || status === "数据已重置" ? "ready" : "alert";

  useEffect(() => {
    if (!showSettings) return;
    const handler = (e: MouseEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setShowSettings(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showSettings]);

  const leftPanel = (
    <section className="monitor-window monitor-window-left">
          <div className="monitor-content">
            <header className="monitor-titlebar">
              <div className="monitor-logo" aria-hidden="true" />
              <div className="monitor-name">DeepSeek Monitor</div>
              <div className={`monitor-status ${statusClass}`}>{status}</div>
              <div className="monitor-actions">
                <button className="monitor-icon-btn" disabled={loading} title="刷新" type="button" onClick={onRefresh}>
                  <RefreshCw size={14} className={loading ? "spin" : ""} />
                </button>
                <button className="monitor-icon-btn" title="小窗口模式" type="button" onClick={() => onSetWindowMode("mini")}>
                  <Minimize2 size={14} />
                </button>
                <div className="settings-wrap" ref={settingsRef}>
                  <button className="monitor-icon-btn" title="设置" type="button" onClick={() => setShowSettings((v) => !v)}>
                    <Settings size={14} />
                  </button>
                  {showSettings && (
                    <div className="settings-popup">
                      <button type="button" onClick={() => { setShowSettings(false); onImportFile(); }}>
                        <Download size={14} /> 导入文件
                      </button>
                      <button type="button" className="danger" onClick={() => { setShowSettings(false); onResetData(); }}>
                        <Trash2 size={14} /> 重置数据
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </header>

            <section className="monitor-tile balance-tile">
              <div className="balance-metric">
                <div className="tile-label">
                  <Database size={14} />
                  账户余额
                </div>
                <div className="balance-value">{balanceValue(summary)}</div>
                <div className="balance-status">{balanceDetail(summary)}</div>
              </div>
              <div className="balance-metric">
                <div className="tile-label">
                  <BarChart3 size={14} />
                  本月消费
                </div>
                <div className="spend-value">{formatSpend(summary?.monthSpendUsd ?? 0, summary?.monthSpendCny ?? 0)}</div>
                <div className="metric-sub">{range} 天 {formatSpend(summary?.rangeSpendUsd ?? 0, summary?.rangeSpendCny ?? 0)}</div>
              </div>
            </section>

            {models.map((model, index) => {
              const ratio = model.totalTokens > 0 ? Math.max((model.totalTokens / maxTokens) * 100, 4) : 3;
              const iconClass = modelIconClass(model.model, index);
              return (
                <section className="monitor-tile model-tile" key={model.model}>
                  <div className={iconClass ? `model-icon ${iconClass}` : "model-icon"}>
                    {iconClass ? <Box size={22} /> : <Zap size={22} />}
                  </div>
                  <div className="model-main">
                    <div className="model-name">{modelTitle(model.model, index)}</div>
                    <div className="model-sub">{formatInteger(model.totalTokens)} Tokens</div>
                    <div className="model-track">
                      <span className={iconClass ? "model-fill violet" : "model-fill"} style={{ width: `${ratio}%` }} />
                    </div>
                  </div>
                  <div className="model-cost">
                    {formatSpend(model.spendUsd, model.spendCny)}
                    <span>{formatInteger(model.requestCount)} 次</span>
                  </div>
                </section>
              );
            })}

            <section className="monitor-tile trend-tile">
              <div className="section-head">
                <div className="tile-label">
                  <BarChart3 size={14} />
                  消耗趋势
                  <div className="range-toggle">
                    <button className={range === 7 ? "active" : ""} type="button" onClick={() => setRange(7)}>7天</button>
                    <button className={range === 30 ? "active" : ""} type="button" onClick={() => setRange(30)}>30天</button>
                  </div>
                </div>
                <div className="section-total">合计 {formatCompactNumber(summary?.rangeTokens ?? 0)}</div>
              </div>
              <TokenBars daily={compactDaily} compact />
            </section>
          </div>
        </section>
  );

  const rightPanel = (
    <section className="monitor-window monitor-window-right">
          <div className="monitor-content">
            <header className="monitor-titlebar">
              <div className="monitor-logo" aria-hidden="true" />
              <div className="monitor-name">DeepSeek Monitor</div>
              <div className={`monitor-status ${statusClass}`}>{status}</div>
            </header>

            <section className="monitor-tile user-tile">
              <div className="user-avatar">{accountName.slice(0, 1).toUpperCase()}</div>
              <div>
                <div className="user-name">{accountName}</div>
                <div className="user-meta">
                  {accountInfo}
                  {account?.syncedAt ? ` · ${new Date(account.syncedAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })} 已同步` : ""}
                </div>
              </div>
              {account ? (
                <div className="login-pill">已登录</div>
              ) : (
                <button className="login-pill login-btn" type="button" disabled={syncing} onClick={onSync}>{syncing ? "登录中…" : "登录"}</button>
              )}
            </section>

            <section className="stat-row">
              <div className="monitor-tile stat-tile">
                <div className="stat-title">API 请求次数</div>
                <div className="stat-value">{formatInteger(summary?.requestCount ?? 0)}</div>
              </div>
              <div className="monitor-tile stat-tile">
                <div className="stat-title">Tokens</div>
                <div className="stat-value">{formatInteger(summary?.totalTokens ?? 0)}</div>
              </div>
            </section>

            <section className="monitor-tile daily-tile">
              <div className="section-head">
                <div>
                  <div>按日 Token 消耗</div>
                  <span>{range === 7 ? "最近 7 天" : "最近 30 天"}</span>
                </div>
                <div className="section-total">{formatCompactNumber(summary?.rangeTokens ?? 0)}</div>
              </div>
              <TokenBars daily={daily} />
            </section>
          </div>
        </section>
  );

  const miniPanel = (
    <section className="monitor-window monitor-window-mini">
      <div className="monitor-content mini-content">
        <header className="monitor-titlebar mini-titlebar">
          <div className="monitor-logo" aria-hidden="true" />
          <div className="monitor-name">DeepSeek</div>
          <div className={`monitor-status ${statusClass}`}>{status}</div>
          <div className="monitor-actions">
            <button className="monitor-icon-btn" disabled={loading || syncing} title="刷新" type="button" onClick={onRefresh}>
              <RefreshCw size={14} className={loading || syncing ? "spin" : ""} />
            </button>
            <button className="monitor-icon-btn" title="完整模式" type="button" onClick={() => onSetWindowMode("full")}>
              <Maximize2 size={14} />
            </button>
          </div>
        </header>

        <section className="mini-hero">
          <div>
            <div className="mini-label">账户余额</div>
            <div className="mini-balance">{balanceValue(summary)}</div>
          </div>
          <div className={balanceDetail(summary) === "账户可用" ? "mini-login ready" : "mini-login"}>
            {balanceDetail(summary)}
          </div>
        </section>

        <section className="mini-token-card">
          <span>Tokens</span>
          <strong>{formatInteger(summary?.totalTokens ?? 0)}</strong>
          <small>7天 {formatCompactNumber(summary?.rangeTokens ?? 0)}</small>
        </section>

      </div>
    </section>
  );

  return (
    <div aria-busy={loading || syncing} className={loading ? "dashboard is-loading" : "dashboard"}>
      <div className="monitor-stage">
        {panel === "mini" ? miniPanel : panel === "left" ? leftPanel : rightPanel}
      </div>
    </div>
  );
}
