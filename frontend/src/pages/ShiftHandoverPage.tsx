import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BedDouble,
  Check,
  ClipboardCheck,
  ClipboardCopy,
  FileText,
  Info,
  ListChecks,
  Printer,
  ShieldAlert,
  Users,
} from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { KpiCard, SectionCard, StateNotice, StatusBadge } from "../components/ui";
import { useCareGrid } from "../context/CareGridContext";
import { buildShiftHandoverBriefing } from "../utils/shiftHandover";

export function ShiftHandoverPage() {
  const navigate = useNavigate();
  const { data, loading, errorMsg } = useCareGrid();
  const [copyFeedback, setCopyFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);

  const briefing = useMemo(() => buildShiftHandoverBriefing(data), [data]);

  if (loading && !data) {
    return (
      <CommandLayout title="Shift Handover">
        <div className="card">
          <StateNotice kind="loading" message="Preparing rule-based operational shift briefing..." />
        </div>
      </CommandLayout>
    );
  }

  if (errorMsg && !data) {
    return (
      <CommandLayout title="Shift Handover">
        <div className="card">
          <StateNotice kind="error" title="Unable to load shift handover data" message={errorMsg} />
        </div>
      </CommandLayout>
    );
  }

  if (!data || !briefing) {
    return (
      <CommandLayout title="Shift Handover">
        <div className="card">
          <StateNotice
            kind="empty"
            title="No hospital operational snapshot available"
            message="Shift handover requires active CareGrid operational snapshot records."
          />
        </div>
      </CommandLayout>
    );
  }

  const { snapshot, pendingGroups, priorities, operationalCondition, unitConcerns, followUpItems, briefingText } =
    briefing;

  const formattedSnapshotTime = snapshot.latestAgentRunTimestamp
    ? snapshot.latestAgentRunTimestamp.replace("T", " ").replace("+00:00", "Z")
    : "No agent run snapshot timestamp recorded";

  const handleCopyBriefing = async () => {
    try {
      if (!navigator.clipboard?.writeText) {
        setCopyFeedback({
          kind: "error",
          message: "Clipboard API is unavailable in this browser context. Select the summary text below to copy manually.",
        });
        return;
      }
      await navigator.clipboard.writeText(briefingText);
      setCopyFeedback({ kind: "success", message: "Copied complete operational shift briefing to clipboard." });
    } catch {
      setCopyFeedback({
        kind: "error",
        message: "Unable to access clipboard automatically. Select the summary text below to copy manually.",
      });
    }
  };

  const handlePrintBriefing = () => {
    window.print();
  };

  return (
    <CommandLayout title="Shift Handover">
      <div className="page-subbar no-print">
        <p className="page-oneliner">
          Deterministic rule-based daily briefing summarizing current hospital capacity, alerts, and next-shift follow-up.
        </p>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => void handleCopyBriefing()}
          >
            {copyFeedback?.kind === "success" ? <Check size={14} /> : <ClipboardCopy size={14} />}
            <span>Copy Briefing</span>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={handlePrintBriefing}
          >
            <Printer size={14} />
            <span>Print Briefing</span>
          </button>
        </div>
      </div>

      {copyFeedback && (
        <div
          className={`toast no-print ${copyFeedback.kind === "success" ? "toast-success" : "toast-error"}`}
          role={copyFeedback.kind === "error" ? "alert" : "status"}
        >
          <span>{copyFeedback.message}</span>
          <button type="button" className="btn btn-sm" onClick={() => setCopyFeedback(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="alert-row alert-info" style={{ marginBottom: 18, fontSize: "0.81rem" }}>
        <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>Deterministic Rule-Based Briefing (Read-Only):</strong> Generated directly from{" "}
          <strong>{snapshot.hospitalId}</strong> ({snapshot.dataSourceSummary}) &middot; Agent snapshot reference:{" "}
          <span className="num">{formattedSnapshotTime}</span>
          {snapshot.latestRunId ? ` (${snapshot.latestRunId})` : ""}. Not AI-generated text and not clinical advice.
        </div>
      </div>

      {/* Section 1 — Current Hospital Snapshot */}
      <section className="kpi-grid-3 dashboard-section" aria-label="Current Hospital Snapshot">
        <KpiCard
          label="Total Patients"
          value={snapshot.totalPatients}
          description={`${snapshot.waitingPatients} currently waiting for placement.`}
          icon={<Activity size={14} color="var(--primary)" />}
          accent="navy"
          onClick={() => navigate("/patient-flow")}
          actionHint="Open Patient Flow"
        />
        <KpiCard
          label="Available Beds"
          value={snapshot.availableBeds}
          description={`Of ${snapshot.totalBeds} total synthetic beds (${snapshot.overallOccupancyPct}% occupied).`}
          icon={<BedDouble size={14} color="var(--success)" />}
          accent={snapshot.availableBeds > 0 ? "success" : "critical"}
          valueColor={snapshot.availableBeds > 0 ? "var(--success)" : "var(--critical)"}
          onClick={() => navigate("/bed-management?status=available")}
          actionHint="Filter available beds"
        />
        <KpiCard
          label="Occupied Beds"
          value={snapshot.occupiedBeds}
          description={`${snapshot.overallOccupancyPct}% current hospital bed utilization.`}
          icon={<BedDouble size={14} color="var(--occupied)" />}
          accent="occupied"
          valueColor="var(--occupied)"
          onClick={() => navigate("/bed-management?status=occupied")}
          actionHint="Filter occupied beds"
        />
        <KpiCard
          label="Active Staff"
          value={snapshot.activeStaff}
          description={`${snapshot.activeDoctors}/${snapshot.totalDoctors} doctors · ${snapshot.activeNurses}/${snapshot.totalNurses} nurses on shift.`}
          icon={<Users size={14} color="var(--teal)" />}
          accent="teal"
          onClick={() => navigate("/staff-management?availability=active")}
          actionHint="Open active staff"
        />
        <KpiCard
          label="Unresolved Discharge Barriers"
          value={snapshot.unresolvedBarriers}
          description={`${snapshot.readyBarriers} ready for operator clearance review.`}
          icon={<ClipboardCheck size={14} color="var(--warning)" />}
          accent={snapshot.unresolvedBarriers > 0 ? "warning" : "success"}
          valueColor={snapshot.unresolvedBarriers > 0 ? "var(--warning)" : "var(--success)"}
          onClick={() => navigate("/discharge-management")}
          actionHint="Open Discharge Management"
        />
        <KpiCard
          label="Active Operational Alerts"
          value={snapshot.activeAlerts}
          description={`${snapshot.criticalAlerts} critical · ${snapshot.warningAlerts} warning · ${snapshot.infoAlerts} info.`}
          icon={<ShieldAlert size={14} color={snapshot.criticalAlerts > 0 ? "var(--critical)" : "var(--warning)"} />}
          accent={snapshot.criticalAlerts > 0 ? "critical" : snapshot.activeAlerts > 0 ? "warning" : "success"}
          valueColor={snapshot.criticalAlerts > 0 ? "var(--critical)" : "var(--text-main)"}
          onClick={() => navigate("/operational-alerts")}
          actionHint="Open Operational Alerts"
        />
      </section>

      <div className="grid-2-main dashboard-section">
        {/* Section 2 — Important Pending Items (reuses operationalAlerts.ts grouping) */}
        <SectionCard
          title="Important Pending Items"
          icon={<AlertTriangle size={16} color="var(--warning)" />}
          subtitle="Grouped using the shared Operational Alerts classification rules."
          actions={
            <button type="button" className="btn btn-sm no-print" onClick={() => navigate("/operational-alerts")}>
              All Alerts <ArrowRight size={13} />
            </button>
          }
        >
          <div className="stack" style={{ gap: 12 }}>
            {pendingGroups.map((group) => (
              <div key={group.category} className="handover-group-box">
                <div className="handover-group-header">
                  <strong style={{ fontSize: "0.84rem", color: "var(--text-main)" }}>{group.label}</strong>
                  <StatusBadge tone={group.alerts.length > 0 ? "warning" : "success"}>
                    {group.alerts.length}
                  </StatusBadge>
                </div>

                {group.alerts.length === 0 ? (
                  <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--text-muted)" }}>
                    None active in current snapshot.
                  </p>
                ) : (
                  <div className="stack" style={{ gap: 8 }}>
                    {group.alerts.map((al) => {
                      const tone =
                        al.severity === "critical"
                          ? "critical"
                          : al.severity === "warning"
                          ? "warning"
                          : "teal";
                      return (
                        <div key={al.id} className={`alert-row alert-${al.severity}`}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginBottom: 3 }}>
                              <strong>{al.title}</strong>
                              <StatusBadge tone={tone}>{al.severity.toUpperCase()}</StatusBadge>
                              <StatusBadge tone="navy">{al.unitName}</StatusBadge>
                              <span className="badge badge-occupied num">{al.metricLabel}</span>
                            </div>
                            <div style={{ fontSize: "0.78rem", color: "var(--text-main)" }}>{al.reason}</div>
                          </div>
                          <div className="alert-row-action no-print">
                            <button type="button" className="btn btn-sm" onClick={() => navigate(al.linkTo)}>
                              {al.linkLabel} <ArrowRight size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        </SectionCard>

        {/* Section 3 — Next Shift Priorities + Section 4 — Handover Summary */}
        <div className="stack">
          <SectionCard
            title="Next-Shift Priorities"
            icon={<ListChecks size={16} color="var(--teal)" />}
            subtitle="Deterministic rule-based coordination suggestions (operational only)."
          >
            <div className="stack" style={{ gap: 8 }}>
              {priorities.map((item) => {
                const tone =
                  item.severity === "critical"
                    ? "critical"
                    : item.severity === "warning"
                    ? "warning"
                    : "teal";
                return (
                  <div key={item.id} className={`alert-row alert-${item.severity}`}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ marginBottom: 3 }}>
                        <StatusBadge tone={tone}>{item.severity.toUpperCase()}</StatusBadge>
                      </div>
                      <div style={{ fontSize: "0.82rem", color: "var(--text-main)" }}>{item.text}</div>
                    </div>
                    <div className="alert-row-action no-print">
                      <button type="button" className="btn btn-sm" onClick={() => navigate(item.linkTo)}>
                        {item.linkLabel} <ArrowRight size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </SectionCard>

          <SectionCard
            title="Handover Summary"
            icon={<FileText size={16} color="var(--teal)" />}
            subtitle={`Hospital ${snapshot.hospitalId} · ${snapshot.dataSourceSummary}`}
          >
            <div className="stack" style={{ gap: 10 }}>
              <div>
                <div className="handover-section-label">Current Operational Condition</div>
                <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--text-main)", lineHeight: 1.45 }}>
                  {operationalCondition}
                </p>
              </div>

              <div>
                <div className="handover-section-label">Relevant Unit-Level Concerns</div>
                {unitConcerns.length === 0 ? (
                  <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--text-muted)" }}>
                    No units currently exceed bed or staffing thresholds.
                  </p>
                ) : (
                  <ul className="handover-bullets">
                    {unitConcerns.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <div className="handover-section-label">Items Requiring Follow-Up</div>
                <ul className="handover-bullets">
                  {followUpItems.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>

              <div>
                <div className="handover-section-label">Plain-Text Briefing (Copy / Print)</div>
                <pre className="handover-briefing-text">{briefingText}</pre>
              </div>
            </div>
          </SectionCard>
        </div>
      </div>
    </CommandLayout>
  );
}
