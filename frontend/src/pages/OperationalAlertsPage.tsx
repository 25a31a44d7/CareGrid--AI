import { useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Info,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { KpiCard, SectionCard, StateNotice, StatusBadge } from "../components/ui";
import { useCareGrid } from "../context/CareGridContext";
import {
  ALERT_CATEGORY_LABELS,
  ALERT_THRESHOLD_RULES,
  deriveOperationalAlerts,
  filterAndSortOperationalAlerts,
  summarizeOperationalAlerts,
  type OperationalAlertSort,
} from "../utils/operationalAlerts";

export function OperationalAlertsPage() {
  const navigate = useNavigate();
  const { data, loading, errorMsg } = useCareGrid();
  const [searchParams, setSearchParams] = useSearchParams();

  const searchTerm = searchParams.get("q") || "";
  const severityFilter = searchParams.get("severity") || "ALL";
  const categoryFilter = searchParams.get("category") || "ALL";
  const unitFilter = searchParams.get("unit") || "ALL";
  const rawSort = searchParams.get("sort") || "severity_desc";
  const sortBy: OperationalAlertSort =
    rawSort === "metric_desc" || rawSort === "unit_asc" ? rawSort : "severity_desc";

  const updateParams = (
    updates: Record<string, string | null>,
    options?: { replace?: boolean }
  ) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(updates)) {
      if (!v || v === "ALL") {
        next.delete(k);
      } else {
        next.set(k, v);
      }
    }
    setSearchParams(next, { replace: options?.replace ?? false });
  };

  const allAlerts = useMemo(() => deriveOperationalAlerts(data), [data]);
  const summaryCounts = useMemo(() => summarizeOperationalAlerts(allAlerts), [allAlerts]);
  const filteredAlerts = useMemo(
    () =>
      filterAndSortOperationalAlerts(allAlerts, {
        query: searchTerm,
        severity: severityFilter,
        category: categoryFilter,
        unit: unitFilter,
        sort: sortBy,
      }),
    [allAlerts, categoryFilter, searchTerm, severityFilter, sortBy, unitFilter]
  );

  if (loading && !data) {
    return (
      <CommandLayout title="Operational Alerts">
        <div className="card">
          <StateNotice kind="loading" message="Deriving operational alerts from current hospital snapshot..." />
        </div>
      </CommandLayout>
    );
  }

  if (errorMsg && !data) {
    return (
      <CommandLayout title="Operational Alerts">
        <div className="card">
          <StateNotice
            kind="error"
            title="Unable to load operational alert data"
            message={errorMsg}
          />
        </div>
      </CommandLayout>
    );
  }

  if (!data) {
    return (
      <CommandLayout title="Operational Alerts">
        <div className="card">
          <StateNotice
            kind="empty"
            title="No operational snapshot available"
            message="Operational alert derivation requires active synthetic hospital records."
          />
        </div>
      </CommandLayout>
    );
  }

  const hasFilters =
    searchTerm.trim() !== "" ||
    severityFilter !== "ALL" ||
    categoryFilter !== "ALL" ||
    unitFilter !== "ALL";

  const clearFilters = () => {
    updateParams({ q: null, severity: null, category: null, unit: null });
  };

  return (
    <CommandLayout title="Operational Alerts">
      <div className="page-subbar">
        <p className="page-oneliner">
          Centralized operational alerts derived deterministically from current patients, beds, staffing, and discharge barriers.
        </p>
        <span className="badge badge-navy">
          Snapshot Alerts · Read-Only
        </span>
      </div>

      <div className="alert-row alert-info" style={{ marginBottom: 16, fontSize: "0.81rem" }}>
        <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>Snapshot Derivation Notice:</strong> Alerts are computed directly from the current synthetic
          hospital snapshot using transparent thresholds—not real-time telemetry or clinical advice. Acknowledgements and
          manual resolution are not persisted; resolve underlying conditions through approved workflows.
        </div>
      </div>

      {/* Alert Summary KPIs */}
      <section className="kpi-grid-4" aria-label="Operational Alert Summary">
        <KpiCard
          label="Total Active Alerts"
          value={summaryCounts.total}
          description="Combined operational alerts across all 5 categories."
          icon={<ShieldAlert size={14} color="var(--primary)" />}
          accent="navy"
          onClick={() => updateParams({ severity: null })}
          actionHint="Show all alert severities"
        />
        <KpiCard
          label="Critical Alerts"
          value={summaryCounts.critical}
          description="Immediate bottlenecks, unassigned Tier 1-2, or >=120m wait."
          icon={<AlertTriangle size={14} color="var(--critical)" />}
          accent={summaryCounts.critical > 0 ? "critical" : "success"}
          valueColor={summaryCounts.critical > 0 ? "var(--critical)" : "var(--success)"}
          onClick={() => updateParams({ severity: "critical" })}
          actionHint="Filter by critical severity"
        />
        <KpiCard
          label="Warning Alerts"
          value={summaryCounts.warning}
          description="Elevated utilization, >=60m wait, or high staff load."
          icon={<AlertTriangle size={14} color="var(--warning)" />}
          accent={summaryCounts.warning > 0 ? "warning" : "success"}
          valueColor={summaryCounts.warning > 0 ? "var(--warning)" : "var(--success)"}
          onClick={() => updateParams({ severity: "warning" })}
          actionHint="Filter by warning severity"
        />
        <KpiCard
          label="Informational Alerts"
          value={summaryCounts.info}
          description="Open discharge barriers in units with available bed capacity."
          icon={<Info size={14} color="var(--teal)" />}
          accent="teal"
          valueColor="var(--teal)"
          onClick={() => updateParams({ severity: "info" })}
          actionHint="Filter by informational severity"
        />
      </section>

      <SectionCard
        title={`Active Operational Alerts (${filteredAlerts.length} of ${allAlerts.length})`}
        icon={<ShieldAlert size={16} color="var(--teal)" />}
        subtitle="Filter, sort, and jump directly to the underlying patient, unit bed map, staff load, or discharge barrier."
      >
        <div className="toolbar">
          <div style={{ position: "relative", flex: "1 1 210px", maxWidth: 280 }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: 11, color: "var(--text-muted)" }} />
            <input
              className="input"
              style={{ width: "100%", paddingLeft: 30 }}
              placeholder="Search patient, unit, reason, or ID..."
              value={searchTerm}
              onChange={(e) => updateParams({ q: e.target.value }, { replace: true })}
              aria-label="Search operational alerts"
            />
          </div>

          <select
            className="select"
            value={severityFilter}
            onChange={(e) => updateParams({ severity: e.target.value })}
            aria-label="Alert severity filter"
          >
            <option value="ALL">All Severities</option>
            <option value="critical">Critical ({summaryCounts.critical})</option>
            <option value="warning">Warning ({summaryCounts.warning})</option>
            <option value="info">Informational ({summaryCounts.info})</option>
          </select>

          <select
            className="select"
            value={categoryFilter}
            onChange={(e) => updateParams({ category: e.target.value })}
            aria-label="Alert category filter"
          >
            <option value="ALL">All Categories</option>
            {Object.entries(ALERT_CATEGORY_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>

          <select
            className="select"
            value={unitFilter}
            onChange={(e) => updateParams({ unit: e.target.value })}
            aria-label="Alert unit filter"
          >
            <option value="ALL">All Units</option>
            {data.units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>

          <select
            className="select"
            value={sortBy}
            onChange={(e) => updateParams({ sort: e.target.value })}
            aria-label="Sort operational alerts"
          >
            <option value="severity_desc">Sort: Severity (Highest first)</option>
            <option value="metric_desc">Sort: Metric (Wait / Load / %)</option>
            <option value="unit_asc">Sort: Unit (A–Z)</option>
          </select>

          {hasFilters && (
            <button type="button" className="btn btn-sm" onClick={clearFilters}>
              <X size={13} /> Clear Filters
            </button>
          )}
        </div>

        <details style={{ marginBottom: 14 }}>
          <summary
            style={{
              cursor: "pointer",
              fontSize: "0.79rem",
              fontWeight: 600,
              color: "var(--text-secondary)",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            <SlidersHorizontal size={13} /> Deterministic Alert Threshold Rules (5 Categories)
          </summary>
          <div
            style={{
              marginTop: 8,
              padding: "10px 12px",
              background: "var(--bg-subtle)",
              border: "1px solid var(--border)",
              borderRadius: "var(--radius-md)",
              display: "grid",
              gap: 6,
              fontSize: "0.78rem",
            }}
          >
            {ALERT_THRESHOLD_RULES.map((rule) => (
              <div key={rule.category}>
                <strong style={{ color: "var(--text-main)" }}>{rule.label}:</strong>{" "}
                <span style={{ color: "var(--text-secondary)" }}>{rule.rule}</span>
              </div>
            ))}
          </div>
        </details>

        {filteredAlerts.length === 0 ? (
          <StateNotice
            kind="empty"
            title="No matching operational alerts"
            message={
              allAlerts.length === 0
                ? "All five operational monitoring categories are within configured thresholds for this synthetic snapshot."
                : "No alerts match the active search, severity, category, or unit filters."
            }
            action={
              hasFilters ? (
                <button type="button" className="btn btn-sm" onClick={clearFilters}>
                  Clear Filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            {filteredAlerts.map((alert) => {
              const sevTone =
                alert.severity === "critical"
                  ? "critical"
                  : alert.severity === "warning"
                  ? "warning"
                  : "teal";

              return (
                <article key={alert.id} className={`alert-row alert-${alert.severity}`}>
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginBottom: 4 }}>
                      <strong style={{ fontSize: "0.9rem", color: "var(--text-main)" }}>{alert.title}</strong>
                      <StatusBadge tone={sevTone}>{alert.severity.toUpperCase()}</StatusBadge>
                      <StatusBadge tone="navy">{alert.categoryLabel}</StatusBadge>
                      <StatusBadge tone="teal">{alert.unitName}</StatusBadge>
                      <span className="badge badge-occupied num">{alert.metricLabel}</span>
                    </div>

                    <p style={{ margin: "0 0 6px", fontSize: "0.82rem", color: "var(--text-main)", lineHeight: 1.45 }}>
                      {alert.reason}
                    </p>

                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 12,
                        fontSize: "0.75rem",
                        color: "var(--text-muted)",
                      }}
                    >
                      <span>
                        <strong>Record:</strong> {alert.recordId}
                      </span>
                      <span>
                        <strong>Details:</strong> {alert.metricDetail}
                      </span>
                      <span>
                        <strong>Source:</strong> {alert.sourcePage}
                      </span>
                      {alert.timestamp && (
                        <span className="num">
                          <strong>Updated:</strong> {alert.timestamp.replace("T", " ").replace("+00:00", "Z")}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="alert-row-action">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => navigate(alert.linkTo)}
                    >
                      <span>{alert.linkLabel}</span>
                      <ArrowRight size={13} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </SectionCard>
    </CommandLayout>
  );
}
