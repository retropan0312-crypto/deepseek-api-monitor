import { Activity, CalendarDays, Coins, Database, Download, KeyRound, RefreshCw, Send } from "lucide-react";
import ModelUsage from "./ModelUsage";
import StatCard from "./StatCard";
import TokenBarChart from "./TokenBarChart";
import { formatCompactNumber, formatInteger, formatSpend } from "./format";
import { DashboardSummary, SummaryRange } from "../types";

type DashboardProps = {
  loading: boolean;
  range: SummaryRange;
  setRange: (range: SummaryRange) => void;
  status: string;
  summary: DashboardSummary | null;
  onFetchBalance: () => void;
  onImportUsage: () => void;
};

function balanceValue(summary: DashboardSummary | null): string {
  const first = summary?.balance?.balances[0];
  if (!first) return "--";
  return `${first.currency} ${first.totalBalance}`;
}

function balanceDetail(summary: DashboardSummary | null): string {
  if (!summary?.balance) return "未同步";
  return summary.balance.isAvailable ? "账户可用" : "余额不可用";
}

export default function Dashboard({
  loading,
  range,
  setRange,
  status,
  summary,
  onFetchBalance,
  onImportUsage
}: DashboardProps) {
  return (
    <div className={loading ? "dashboard is-loading" : "dashboard"}>
      <section className="top-strip">
        <div className="status-pill">
          <span className="signal on" />
          <KeyRound size={15} />
          <span>DeepSeek 开放平台</span>
        </div>

        <div className="range-control" aria-label="统计范围">
          <button className={range === 7 ? "selected" : ""} type="button" onClick={() => setRange(7)}>
            7 天
          </button>
          <button className={range === 30 ? "selected" : ""} type="button" onClick={() => setRange(30)}>
            30 天
          </button>
        </div>
      </section>

      <section className="stats-grid">
        <StatCard
          accent="violet"
          detail={balanceDetail(summary)}
          icon={<Coins size={20} />}
          label="账户余额"
          value={balanceValue(summary)}
        />
        <StatCard
          accent="amber"
          detail={`${range} 天 ${formatSpend(summary?.rangeSpendUsd ?? 0, summary?.rangeSpendCny ?? 0)}`}
          icon={<CalendarDays size={20} />}
          label="本月消费"
          value={formatSpend(summary?.monthSpendUsd ?? 0, summary?.monthSpendCny ?? 0)}
        />
        <StatCard
          accent="cyan"
          detail={`${range} 天 ${formatInteger(summary?.rangeRequestCount ?? 0)} 次`}
          icon={<Send size={20} />}
          label="API 请求次数"
          value={formatInteger(summary?.requestCount ?? 0)}
        />
        <StatCard
          accent="green"
          detail={`${range} 天 ${formatCompactNumber(summary?.rangeTokens ?? 0)}`}
          icon={<Database size={20} />}
          label="总 Tokens"
          value={formatCompactNumber(summary?.totalTokens ?? 0)}
        />
      </section>

      <section className="main-grid">
        <ModelUsage models={summary?.models ?? []} />
        <TokenBarChart daily={summary?.daily ?? []} />
      </section>

      <footer className="footer-strip">
        <div className="status-line">
          <Activity size={15} />
          <span>{status}</span>
        </div>
        <div className="footer-actions">
          <button className="text-button" type="button" onClick={onImportUsage}>
            <Download size={15} />
            同步历史
          </button>
          <button className="text-button" type="button" onClick={onFetchBalance}>
            <RefreshCw size={15} />
            同步余额
          </button>
        </div>
      </footer>
    </div>
  );
}
