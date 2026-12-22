import type { ReactNode } from "react";
import { AlertCircle, Inbox, Loader2 } from "lucide-react";

interface StateNoticeProps {
  kind: "loading" | "empty" | "error";
  title?: string;
  message: string;
  action?: ReactNode;
}

export function StateNotice({ kind, title, message, action }: StateNoticeProps) {
  const icon =
    kind === "loading" ? (
      <Loader2 size={16} color="var(--teal)" style={{ flexShrink: 0 }} />
    ) : kind === "error" ? (
      <AlertCircle size={16} color="var(--critical)" style={{ flexShrink: 0 }} />
    ) : (
      <Inbox size={16} color="var(--text-muted)" style={{ flexShrink: 0 }} />
    );

  const bg =
    kind === "error" ? "var(--critical-bg)" : "var(--bg-subtle)";
  const borderColor =
    kind === "error" ? "var(--critical-border)" : "var(--border)";
  const textColor = kind === "error" ? "#991b1b" : "var(--text-muted)";

  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        padding: "14px 16px",
        borderRadius: 8,
        background: bg,
        border: `1px solid ${borderColor}`,
        color: textColor,
        fontSize: "0.84rem",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 9 }}>
        <span style={{ marginTop: 2 }}>{icon}</span>
        <div>
          {title && (
            <div style={{ fontWeight: 700, color: "var(--text-main)", marginBottom: 2 }}>
              {title}
            </div>
          )}
          <div>{message}</div>
        </div>
      </div>
      {action}
    </div>
  );
}
