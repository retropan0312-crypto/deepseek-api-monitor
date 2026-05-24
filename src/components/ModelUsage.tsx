import { Cpu } from "lucide-react";
import { DashboardSummary } from "../types";
import { formatCompactNumber, formatSpend } from "./format";

type ModelUsageProps = {
  models: DashboardSummary["models"];
};

export default function ModelUsage({ models }: ModelUsageProps) {
  const maxTokens = Math.max(...models.map((model) => model.totalTokens), 1);

  return (
    <section className="panel model-panel">
      <div className="panel-heading">
        <div>
          <h2>模型用量</h2>
          <p>deepseek-chat / deepseek-reasoner</p>
        </div>
        <Cpu size={18} />
      </div>

      <div className="model-list">
        {models.length === 0 ? (
          <div className="empty-state">暂无 usage 记录</div>
        ) : (
          models.map((model) => (
            <article className="model-row" key={model.model}>
              <div className="model-meta">
                <strong>{model.model}</strong>
                <span>{formatCompactNumber(model.totalTokens)} Tokens</span>
              </div>
              <div className="model-track" aria-hidden="true">
                <span style={{ width: `${Math.max((model.totalTokens / maxTokens) * 100, 4)}%` }} />
              </div>
              <div className="model-numbers">
                <span>{model.requestCount} req</span>
                <span>{formatSpend(model.spendUsd, model.spendCny)}</span>
              </div>
            </article>
          ))
        )}
      </div>
    </section>
  );
}
