import { useCallback, useEffect, useState } from "react";
import { BarChart3, RefreshCw, Settings, Sparkles } from "lucide-react";
import Dashboard from "./components/Dashboard";
import SettingsView from "./components/Settings";
import { DashboardSummary, SummaryRange } from "./types";

type View = "dashboard" | "settings";

export default function App() {
  const [view, setView] = useState<View>("dashboard");
  const [range, setRange] = useState<SummaryRange>(7);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("就绪");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const nextSummary = await window.deepseekMonitor.getSummary(range);
      setSummary(nextSummary);
      setStatus("已同步");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "同步失败");
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  async function handleFetchBalance() {
    setStatus("正在同步官网数据");
    try {
      const result = await window.deepseekMonitor.syncHistory(true);
      await refresh();
      setStatus(result.message);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "同步失败");
    }
  }

  async function handleImportUsage() {
    setStatus("正在同步历史用量");
    try {
      const result = await window.deepseekMonitor.syncHistory(true);
      await refresh();
      setStatus(result.message);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "历史用量同步失败");
    }
  }

  async function handlePlatformSync() {
    setStatus("正在同步历史用量");
    try {
      const result = await window.deepseekMonitor.syncHistory(true);
      setStatus(result.message);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "历史用量同步失败");
    }
    await refresh();
    setView("dashboard");
  }

  return (
    <main className="app-shell">
      <header className="titlebar">
        <div className="brand">
          <span className="brand-mark">
            <Sparkles size={16} />
          </span>
          <span>DeepSeek Monitor</span>
        </div>

        <nav className="window-actions" aria-label="窗口操作">
          <button
            className={view === "dashboard" ? "icon-button active" : "icon-button"}
            type="button"
            title="仪表盘"
            onClick={() => setView("dashboard")}
          >
            <BarChart3 size={17} />
          </button>
          <button className="icon-button" type="button" title="刷新" onClick={refresh}>
            <RefreshCw size={16} />
          </button>
          <button
            className={view === "settings" ? "icon-button active" : "icon-button"}
            type="button"
            title="设置"
            onClick={() => setView("settings")}
          >
            <Settings size={16} />
          </button>
        </nav>
      </header>

      <section className="content">
        {view === "dashboard" ? (
          <Dashboard
            loading={loading}
            range={range}
            setRange={setRange}
            status={status}
            summary={summary}
            onFetchBalance={handleFetchBalance}
            onImportUsage={handleImportUsage}
          />
        ) : (
          <SettingsView status={status} onSync={handlePlatformSync} />
        )}
      </section>
    </main>
  );
}
