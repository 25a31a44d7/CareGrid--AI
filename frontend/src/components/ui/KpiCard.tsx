import type { CSSProperties, ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";

export type KpiAccent = "navy" | "teal" | "occupied" | "success" | "warning" | "critical";

interface KpiCardProps {
  label: string;
  value: ReactNode;
  description: string;
  icon?: ReactNode;
  accent?: KpiAccent;
  valueColor?: string;
  valueStyle?: CSSProperties;
  onClick?: () => void;
  actionHint?: string;
}

export function KpiCard({
  label,
  value,
  description,
  icon,
  accent = "navy",
  valueColor,
  valueStyle,
  onClick,
  actionHint,
}: KpiCardProps) {
  const inner = (
    <>
      <div className="kpi-head">
        <div className="kpi-label">
          <span className="kpi-label-text">{label}</span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
            {icon}
            {onClick && <ArrowUpRight size={12} color="var(--teal)" aria-hidden="true" />}
          </span>
        </div>
        <div
          className="kpi-value num"
          style={{
            ...(valueColor ? { color: valueColor } : {}),
            ...valueStyle,
          }}
        >
          {value}
        </div>
      </div>
      <div className="kpi-desc">{description}</div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`kpi-card kpi-card-interactive kpi-accent-${accent}`}
        title={actionHint || `Open ${label} details`}
      >
        {inner}
      </button>
    );
  }

  return <div className={`kpi-card kpi-accent-${accent}`}>{inner}</div>;
}
