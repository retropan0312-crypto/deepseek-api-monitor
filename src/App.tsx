import { useCallback, useEffect, useRef, useState } from "react";
import Dashboard from "./components/Dashboard";
import { DashboardSummary, SummaryRange } from "./types";

export default function App() {
  const panelParam = new URLSearchParams(window.location.search).get("panel");
  const panel = panelParam === "right" || panelParam === "mini" ? panelParam : "left";
  const [range, setRange] = useState<SummaryRange>(7);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState("就绪");
  const autoSyncStarted = useRef(false);
  const syncInFlight = useRef<Promise<void> | null>(null);
  const refreshRef = useRef<(...args: Parameters<typeof refresh>) => ReturnType<typeof refresh>>(null!);

  const refresh = useCallback(async (options: { updateStatus?: boolean } = {}) => {
    setLoading(true);
    try {
      const nextSummary = await window.deepseekMonitor.getSummary(range);
      setSummary(nextSummary);
      if (options.updateStatus !== false) {
        setStatus("已同步");
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "同步失败");
    } finally {
      setLoading(false);
    }
  }, [range]);

  refreshRef.current = refresh;

  useEffect(() => {
    refresh();
  }, [refresh]);

  // 跨窗口同步：左面板同步完成后通知右面板刷新
  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel("deepseek-monitor");
      channel.addEventListener("message", () => refresh());
    } catch {
      // BroadcastChannel 在某些 Electron 版本可能不支持
    }
    return () => channel?.close();
  }, [refresh]);

  const syncPlatformUsage = useCallback(
    async (interactive: boolean, automatic = false) => {
      if (syncInFlight.current) return syncInFlight.current;

      const syncTask = (async () => {
        setSyncing(true);
        setStatus(interactive ? "正在同步官网数据" : "正在检测 DeepSeek 登录态");

        try {
          const result = await window.deepseekMonitor.syncHistory(interactive);
          if (!result.needsLogin) {
            await refreshRef.current({ updateStatus: false });
            setStatus(result.message);
            try { new BroadcastChannel("deepseek-monitor").postMessage("sync"); } catch {}
          } else if (!automatic) {
            setStatus(result.message);
          } else {
            setStatus(result.message);
          }
        } catch (error) {
          setStatus(error instanceof Error ? error.message : "同步失败");
        } finally {
          setSyncing(false);
          syncInFlight.current = null;
        }
      })();

      syncInFlight.current = syncTask;
      return syncTask;
    },
    [refresh]
  );

  useEffect(() => {
    if (autoSyncStarted.current) return;
    autoSyncStarted.current = true;
    if (panel === "left" || panel === "mini") syncPlatformUsage(false, true);
  }, [panel, syncPlatformUsage]);

  async function handleFetchBalance() {
    await syncPlatformUsage(true);
  }

  async function handleRefreshFromWebsite() {
    await syncPlatformUsage(false);
  }

  async function handleWindowMode(mode: "full" | "mini") {
    try {
      await window.deepseekMonitor.setWindowMode(mode);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "窗口模式切换失败");
    }
  }

  async function handleImportFile() {
    setStatus("正在导入文件…");
    try {
      const result = await window.deepseekMonitor.importUsageFile();
      if (result.filePath) {
        await refresh({ updateStatus: false });
        setStatus(`导入完成：新增 ${result.inserted} 条，更新 ${result.updated} 条`);
      } else {
        setStatus("已取消导入");
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "导入失败");
    }
  }

  async function handleResetData() {
    const confirmed = window.confirm("确定要重置所有数据吗？此操作不可撤销，所有用量记录和余额快照将被删除。");
    if (!confirmed) return;
    setStatus("正在重置数据…");
    try {
      await window.deepseekMonitor.resetData();
      await refresh({ updateStatus: false });
      setStatus("数据已重置");
      try { new BroadcastChannel("deepseek-monitor").postMessage("sync"); } catch {}
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "重置失败");
    }
  }

  return (
    <div className="app-shell">
      <main className="main-content">
        <Dashboard
          loading={loading}
          panel={panel}
          range={range}
          setRange={setRange}
          status={status}
          summary={summary}
          syncing={syncing}
          onSync={handleFetchBalance}
          onRefresh={handleRefreshFromWebsite}
          onImportFile={handleImportFile}
          onResetData={handleResetData}
          onSetWindowMode={handleWindowMode}
        />
      </main>
    </div>
  );
}
