import type { ReactNode } from "react";

export type BadgeTone = "neutral" | "navy" | "teal" | "success" | "occupied" | "warning" | "critical";

const TONE_CLASS: Record<BadgeTone, string> = {
  neutral: "badge",
  navy: "badge badge-navy",
  teal: "badge badge-teal",
  success: "badge badge-success",
  occupied: "badge badge-occupied",
  warning: "badge badge-warning",
  critical: "badge badge-critical",
};

interface StatusBadgeProps {
  tone?: BadgeTone;
  children: ReactNode;
  title?: string;
}

export function StatusBadge({ tone = "neutral", children, title }: StatusBadgeProps) {
  return (
    <span className={TONE_CLASS[tone]} title={title}>
      {children}
    </span>
  );
}
