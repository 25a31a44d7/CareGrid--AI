import type { ReactNode } from "react";

interface SectionCardProps {
  id?: string;
  title: string;
  icon?: ReactNode;
  subtitle?: string;
  actions?: ReactNode;
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}

export function SectionCard({
  id,
  title,
  icon,
  subtitle,
  actions,
  ariaLabel,
  className = "",
  children,
}: SectionCardProps) {
  return (
    <section
      id={id}
      className={`card ${className}`.trim()}
      aria-label={ariaLabel}
    >
      <div className="card-header">
        <div>
          <h2 className="card-title">
            {icon} {title}
          </h2>
          {subtitle && (
            <p style={{ margin: "3px 0 0", fontSize: "0.78rem", color: "var(--text-muted)" }}>
              {subtitle}
            </p>
          )}
        </div>
        {actions && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {actions}
          </div>
        )}
      </div>
      {children}
    </section>
  );
}
