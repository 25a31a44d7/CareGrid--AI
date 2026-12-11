import { Fragment, useMemo, useState } from "react";
import { ChevronDown, ChevronUp, FileClock, Search, X } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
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
  const { data } = useCareGrid();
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
        <div className="card">Loading audit logs...</div>
      </CommandLayout>
    );
  }

  const hasFilters = eventFilter !== "ALL" || searchTerm.trim() !== "";

  return (
    <CommandLayout title="Activity Logs">
      <div className="page-subbar">
        <p className="page-oneliner">
          Timestamped operational audit trail of proposals, approvals, rejections, simulations, and resets.
        </p>
      </div>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">
            <FileClock size={16} color="var(--teal)" /> Audit History ({filteredLogs.length})
          </h2>
        </div>

        <div className="toolbar">
          <div style={{ position: "relative", flex: "1 1 220px", maxWidth: 300 }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: 11, color: "var(--text-muted)" }} />
            <input
              className="input"
              style={{ width: "100%", paddingLeft: 30 }}
              placeholder="Search operator, record, or summary..."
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
          <p style={{ margin: 0, color: "var(--text-muted)" }}>No audit events match the active filters.</p>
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
                        <td style={{ whiteSpace: "nowrap", fontSize: "0.78rem", color: "var(--text-muted)" }}>
                          {log.timestamp.replace("T", " ").replace("+00:00", "Z")}
                        </td>
                        <td><span className="badge badge-navy">{log.event_type}</span></td>
                        <td style={{ whiteSpace: "nowrap", fontWeight: 600 }}>{log.actor}</td>
                        <td style={{ whiteSpace: "nowrap", fontSize: "0.8rem" }}>{extractRelatedRecord(log)}</td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <span className={`badge ${badge.cls}`}>{badge.label}</span>
                            <span style={{ fontSize: "0.81rem", color: "var(--text-muted)" }}>{log.summary}</span>
                          </div>
                        </td>
                        <td>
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
                                color: "#e2e8f0",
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
      </section>
    </CommandLayout>
  );
}
