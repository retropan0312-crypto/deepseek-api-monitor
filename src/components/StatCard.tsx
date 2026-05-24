import { ReactNode } from "react";

type StatCardProps = {
  icon: ReactNode;
  label: string;
  value: string;
  detail?: string;
  accent?: "violet" | "cyan" | "amber" | "green";
};

export default function StatCard({ icon, label, value, detail, accent = "cyan" }: StatCardProps) {
  return (
    <article className={`stat-card accent-${accent}`}>
      <div className="stat-icon">{icon}</div>
      <div className="stat-copy">
        <span>{label}</span>
        <strong>{value}</strong>
        {detail ? <small>{detail}</small> : null}
      </div>
    </article>
  );
}
