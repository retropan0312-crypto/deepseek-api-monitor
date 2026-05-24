import { useState } from "react";
import { RefreshCw, ShieldCheck, UserRoundCheck } from "lucide-react";

type SettingsProps = {
  status: string;
  onSync: () => Promise<void>;
};

export default function SettingsView({ status, onSync }: SettingsProps) {
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState(status);

  async function handleSync() {
    setSyncing(true);
    setMessage("正在打开 DeepSeek 开放平台");

    try {
      await onSync();
      setMessage("同步完成");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "同步失败");
    } finally {
      setSyncing(false);
    }
  }

  return (
    <section className="settings-view">
      <div className="settings-header">
        <span className="settings-mark">
          <UserRoundCheck size={22} />
        </span>
        <div>
          <h1>设置</h1>
          <p>DeepSeek 开放平台同步</p>
        </div>
      </div>

      <div className="settings-form">
        <label>网页登录态</label>
        <button className="primary-button settings-sync-button" disabled={syncing} type="button" onClick={handleSync}>
          <RefreshCw size={16} />
          {syncing ? "同步中" : "登录并同步"}
        </button>
      </div>

      <div className="settings-note">
        <ShieldCheck size={18} />
        <div>
          <strong>本地保存</strong>
          <span>不保存 API Key；仅通过 DeepSeek 开放平台同步余额、usage、费用估算和用量快照。</span>
        </div>
      </div>

      <div className="settings-status">{message}</div>
    </section>
  );
}
