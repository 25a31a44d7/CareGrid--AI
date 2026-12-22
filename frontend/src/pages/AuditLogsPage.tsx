import { Fragment, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, FileClock, Lock, Search, ShieldCheck, X } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { SectionCard, StateNotice, StatusBadge } from "../components/ui";
import { useCareGrid } from "../context/CareGridContext";
import type { AuditLog } from "../types";

function extractRelatedRecord(log: AuditLog): string {
  const d = log.details || {};
  const parts: string[] = [];
  if (typeof d.proposal_id === "string") parts.push(d.proposal_id);
  if (typeof d.barrier_id === "string") parts.push(d.barrier_id);
  if (typeof d.patient_code === "string") parts.push(d.patient_code);
  if (typeof d.bed_id === "string") parts.push(d.bed_id);
  if (typeof d.run_id === "string") parts.push(d.run_id);
  if (parts.length > 0) return parts.join(" · ");
  if (log.event_type === "simulation_run") return `+${String(d.additional_patients ?? "")} surge`;
  if (log.event_type === "demo_reset" || log.event_type === "system_seed") return "Seeded Baseline";
  return "—";
}

function outcomeBadgeFor(log: AuditLog): { label: string; cls: string } {
  const et = log.event_type;
  if (et.includes("failed")) return { label: "Blocked", cls: "badge-critical" };
  if (et.includes("rejected")) return { label: "Rejected", cls: "badge-critical" };
  if (et.includes("approved")) return { label: "Applied", cls: "badge-success" };
  if (et === "simulation_run") return { label: "Dry Run", cls: "badge-warning" };
  if (et === "demo_reset") return { label: "Reset", cls: "badge-navy" };
  return { label: "Completed", cls: "badge-teal" };
}

export function AuditLogsPage() {
  const { data, currentUser, isAuthenticated, setOperatorModalOpen } = useCareGrid();
  const [eventFilter, setEventFilter] = useState("ALL");
  const [searchTerm, setSearchTerm] = useState("");
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const eventTypes = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.audit_logs.map((l) => l.event_type))).sort();
  }, [data]);

  const filteredLogs = useMemo(() => {
    if (!data) return [];
    return data.audit_logs.filter((log) => {
      if (eventFilter !== "ALL" && log.event_type !== eventFilter) return false;
      if (
        searchTerm.trim() &&
        !`${log.event_type} ${log.actor} ${log.summary} ${extractRelatedRecord(log)}`
          .toLowerCase()
          .includes(searchTerm.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [data, eventFilter, searchTerm]);

  if (!data) {
    return (
      <CommandLayout title="Activity Logs">
        <div className="card">
          <StateNotice kind="loading" message="Loading audit logs..." />
        </div>
      </CommandLayout>
    );
  }

  if (data.audit_logs_restricted) {
    return (
      <CommandLayout title="Activity Logs">
        <div className="page-subbar">
          <p className="page-oneliner">
            Append-only operational audit trail protected at the database level against updates and deletions.
          </p>
        </div>
        <SectionCard
          title="Audit History (Restricted)"
          icon={<Lock size={16} color="var(--teal)" />}
        >
          <StateNotice
            kind="empty"
            title="Audit logs are available to Admin and Approver roles"
            message={
              isAuthenticated && currentUser
                ? `Audit logs are available to Admin and Approver roles. Your current session (${currentUser.display_name}, role ${currentUser.role}) does not include governance audit log access.`
                : "Audit logs are available to Admin and Approver roles. Public demo visitors, Viewers, and Coordinators cannot view operator audit history."
            }
            action={
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => setOperatorModalOpen(true)}
              >
                {isAuthenticated ? "Switch Account" : "Admin / Staff Login"}
              </button>
            }
          />
        </SectionCard>
      </CommandLayout>
    );
  }

  const hasFilters = eventFilter !== "ALL" || searchTerm.trim() !== "";

  return (
    <CommandLayout title="Activity Logs">
      <div className="page-subbar">
        <p className="page-oneliner">
          Append-only timestamped operational audit trail of proposals, approvals, rejections, simulations, and resets.
        </p>
      </div>

      <div className="alert-row alert-info" style={{ marginBottom: 16, fontSize: "0.8rem" }}>
        <ShieldCheck size={15} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          <strong>Append-Only Protection:</strong> Audit log entries cannot be edited or deleted after creation
          (enforced by SQLite triggers) and are restricted to authenticated users.
        </span>
      </div>

      <SectionCard
        title={`Audit History (${filteredLogs.length})`}
        icon={<FileClock size={16} color="var(--teal)" />}
      >

        <div className="toolbar">
          <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 300 }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: 11, color: "var(--text-muted)" }} />
            <input
              className="input"
              style={{ width: "100%", paddingLeft: 30 }}
              placeholder="Search operator, record, or summary..."
              aria-label="Search audit logs"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          <select className="select" value={eventFilter} onChange={(e) => setEventFilter(e.target.value)} aria-label="Event type filter">
            <option value="ALL">All Event Types</option>
            {eventTypes.map((et) => (
              <option key={et} value={et}>{et}</option>
            ))}
          </select>

          {hasFilters && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setEventFilter("ALL");
                setSearchTerm("");
              }}
            >
              <X size={13} /> Clear Filters
            </button>
          )}
        </div>

        {filteredLogs.length === 0 ? (
          <StateNotice
            kind="empty"
            message="No audit events match the active filters."
            action={
              hasFilters ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setEventFilter("ALL");
                    setSearchTerm("");
                  }}
                >
                  Clear Filters
                </button>
              ) : undefined
            }
          />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Timestamp</th>
                  <th>Action</th>
                  <th>Operator</th>
                  <th>Related Record</th>
                  <th>Result</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((log) => {
                  const isOpen = expandedId === log.id;
                  const badge = outcomeBadgeFor(log);
                  return (
                    <Fragment key={log.id}>
                      <tr>
                        <td className="num" style={{ fontSize: "0.76rem", color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                          {log.timestamp.replace("T", " ").replace("+00:00", "Z")}
                        </td>
                        <td><StatusBadge tone="navy">{log.event_type}</StatusBadge></td>
                        <td style={{ fontWeight: 600 }}>{log.actor}</td>
                        <td style={{ fontSize: "0.78rem", overflowWrap: "anywhere" }}>{extractRelatedRecord(log)}</td>
                        <td style={{ minWidth: 220, whiteSpace: "normal" }}>
                          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                            <span className={`badge ${badge.cls}`}>{badge.label}</span>
                            <span style={{ fontSize: "0.8rem", color: "var(--text-muted)", lineHeight: 1.35 }}>
                              {log.summary}
                            </span>
                          </div>
                        </td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setExpandedId(isOpen ? null : log.id)}
                            aria-expanded={isOpen}
                          >
                            {isOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />} Details
                          </button>
                        </td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td colSpan={6} style={{ background: "var(--bg-subtle)", padding: "10px 14px" }}>
                            <pre
                              style={{
                                margin: 0,
                                padding: 10,
                                borderRadius: 6,
                                background: "var(--primary-dark)",
                                color: "var(--bg-subtle)",
                                fontSize: "0.76rem",
                                overflowX: "auto",
                              }}
                            >
                              {JSON.stringify(log.details, null, 2)}
                            </pre>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </CommandLayout>
  );
}
