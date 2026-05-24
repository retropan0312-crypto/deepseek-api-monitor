import type { CSSProperties } from "react";
import { BarChart3 } from "lucide-react";
import { DashboardSummary } from "../types";
import { formatCompactNumber, shortDate } from "./format";

type TokenBarChartProps = {
  daily: DashboardSummary["daily"];
};

export default function TokenBarChart({ daily }: TokenBarChartProps) {
  const maxTokens = Math.max(...daily.map((item) => item.totalTokens), 1);
  const labelStep = daily.length > 10 ? 5 : 1;

  return (
    <section className="panel chart-panel">
      <div className="panel-heading">
        <div>
          <h2>每日 Token 消耗</h2>
          <p>{daily.length > 10 ? "最近 30 天" : "最近 7 天"}</p>
        </div>
        <BarChart3 size={18} />
      </div>

      <div className="bar-chart" style={{ "--bar-count": daily.length } as CSSProperties}>
        {daily.map((item, index) => {
          const height = Math.max((item.totalTokens / maxTokens) * 100, item.totalTokens > 0 ? 8 : 2);
          const showLabel = index % labelStep === 0 || index === daily.length - 1;
          return (
            <div className="bar-column" key={item.date}>
              <span className="bar-value">{item.totalTokens > 0 ? formatCompactNumber(item.totalTokens) : ""}</span>
              <div className="bar-shell">
                <span style={{ height: `${height}%` }} />
              </div>
              <small>{showLabel ? shortDate(item.date) : ""}</small>
            </div>
          );
        })}
      </div>
    </section>
  );
}
