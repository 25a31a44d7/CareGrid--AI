import { useEffect, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { Search, Users, X } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { KpiCard, StateNotice, StatusBadge } from "../components/ui";
import { useCareGrid } from "../context/CareGridContext";

export function StaffManagementPage() {
  const { data } = useCareGrid();
  const [searchParams, setSearchParams] = useSearchParams();

  const rawRole = searchParams.get("role") || "ALL";
  const roleFilter: "ALL" | "doctor" | "nurse" =
    rawRole === "doctor" || rawRole === "nurse" ? rawRole : "ALL";
  const unitFilter = searchParams.get("unit") || "ALL";
  const rawAvail = searchParams.get("availability") || "ALL";
  const availabilityFilter: "ALL" | "active" | "inactive" =
    rawAvail === "active" || rawAvail === "inactive" ? rawAvail : "ALL";
  const searchTerm = searchParams.get("q") || "";
  const highlightedStaffId = searchParams.get("highlight") || "";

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

  useEffect(() => {
    if (!highlightedStaffId) return;
    const el = document.getElementById(`staff-row-${highlightedStaffId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightedStaffId]);

  const filteredStaff = useMemo(() => {
    if (!data) return [];
    return data.staff.filter((s) => {
      if (roleFilter !== "ALL" && s.role !== roleFilter) return false;
      if (unitFilter !== "ALL" && s.unit_id !== unitFilter) return false;
      if (availabilityFilter === "active" && !s.active) return false;
      if (availabilityFilter === "inactive" && s.active) return false;
      if (
        searchTerm.trim() &&
        !`${s.id} ${s.synthetic_name} ${s.unit_id} ${s.role}`
          .toLowerCase()
          .includes(searchTerm.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [availabilityFilter, data, roleFilter, searchTerm, unitFilter]);

  if (!data) {
    return (
      <CommandLayout title="Staff Management">
        <div className="card">
          <StateNotice kind="loading" message="Loading staff directory..." />
        </div>
      </CommandLayout>
    );
  }

  const { summary } = data;
  const hasFilters =
    roleFilter !== "ALL" || unitFilter !== "ALL" || availabilityFilter !== "ALL" || searchTerm.trim() !== "";

  const clearFilters = () => {
    updateParams({ role: null, unit: null, availability: null, q: null, highlight: null });
  };

  return (
    <CommandLayout title="Staff Management">
      <div className="page-subbar">
        <p className="page-oneliner">
          Directory of {summary.total_doctors} doctors and {summary.total_nurses} nurses with shift status and workload capacity.
        </p>
      </div>

      <section className="kpi-grid-4">
        <KpiCard
          label="Doctors Active"
          value={`${summary.active_doctors} / ${summary.total_doctors}`}
          description={`${summary.total_doctors - summary.active_doctors} physician(s) currently off-shift.`}
          icon={<Users size={15} color="var(--primary)" />}
          accent="navy"
        />
        <KpiCard
          label="Nurses Active"
          value={`${summary.active_nurses} / ${summary.total_nurses}`}
          description={`${summary.total_nurses - summary.active_nurses} nurse(s) currently off-shift.`}
          icon={<Users size={15} color="var(--teal)" />}
          accent="teal"
        />
        <KpiCard
          label="Open MD Slots"
          value={data.staff
            .filter((s) => s.role === "doctor" && s.active)
            .reduce((acc, s) => acc + Math.max(0, s.max_load - s.current_load), 0)}
          description="Remaining physician patient capacity across active doctors."
          icon={<Users size={15} color="var(--success)" />}
          accent="success"
        />
        <KpiCard
          label="Open RN Slots"
          value={data.staff
            .filter((s) => s.role === "nurse" && s.active)
            .reduce((acc, s) => acc + Math.max(0, s.max_load - s.current_load), 0)}
          description="Remaining nursing assignment capacity across active nurses."
          icon={<Users size={15} color="var(--success)" />}
          accent="success"
        />
      </section>

      <section className="card">
        <div className="card-header">
          <div className="tabs-bar" role="tablist" aria-label="Role filter tabs">
            <button
              type="button"
              role="tab"
              aria-selected={roleFilter === "ALL"}
              className={`tab-pill ${roleFilter === "ALL" ? "active" : ""}`}
              onClick={() => updateParams({ role: null })}
            >
              All ({summary.total_doctors + summary.total_nurses})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={roleFilter === "doctor"}
              className={`tab-pill ${roleFilter === "doctor" ? "active" : ""}`}
              onClick={() => updateParams({ role: "doctor" })}
            >
              Doctors ({summary.total_doctors})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={roleFilter === "nurse"}
              className={`tab-pill ${roleFilter === "nurse" ? "active" : ""}`}
              onClick={() => updateParams({ role: "nurse" })}
            >
              Nurses ({summary.total_nurses})
            </button>
          </div>
          <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>{filteredStaff.length} shown</span>
        </div>

        <div className="toolbar">
          <div style={{ position: "relative", flex: "1 1 200px", maxWidth: 260 }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: 11, color: "var(--text-muted)" }} />
            <input
              className="input"
              style={{ width: "100%", paddingLeft: 30 }}
              placeholder="Search staff ID or name..."
              value={searchTerm}
              onChange={(e) => updateParams({ q: e.target.value }, { replace: true })}
              aria-label="Search staff"
            />
          </div>

          <select
            className="select"
            value={unitFilter}
            onChange={(e) => updateParams({ unit: e.target.value })}
            aria-label="Unit filter"
          >
            <option value="ALL">All Units</option>
            {data.units.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </select>

          <select
            className="select"
            value={availabilityFilter}
            onChange={(e) => updateParams({ availability: e.target.value })}
            aria-label="Availability filter"
          >
            <option value="ALL">All Availability</option>
            <option value="active">Active Only</option>
            <option value="inactive">Off-Shift Only</option>
          </select>

          {hasFilters && (
            <button type="button" className="btn btn-sm" onClick={clearFilters}>
              <X size={13} /> Clear Filters
            </button>
          )}
        </div>

        {filteredStaff.length === 0 ? (
          <StateNotice
            kind="empty"
            title="No matching staff members"
            message="No clinicians match the active role, unit, availability, or search filters."
            action={
              hasFilters ? (
                <button type="button" className="btn btn-sm" onClick={clearFilters}>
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
                  <th>Staff ID</th>
                  <th>Name</th>
                  <th>Role</th>
                  <th>Assigned Unit</th>
                  <th>Availability</th>
                  <th>Workload</th>
                  <th>Capacity</th>
                  <th style={{ minWidth: 165 }}>Utilization</th>
                </tr>
              </thead>
              <tbody>
                {filteredStaff.map((member) => {
                  const pct = member.max_load > 0 ? Math.round((member.current_load / member.max_load) * 100) : 0;
                  const fillColor = !member.active
                    ? "var(--text-muted)"
                    : pct >= 90
                    ? "var(--critical)"
                    : pct >= 65
                    ? "var(--warning)"
                    : "var(--teal)";
                  return (
                    <tr
                      id={`staff-row-${member.id}`}
                      key={member.id}
                      className={highlightedStaffId === member.id ? "row-highlighted" : ""}
                      style={{ opacity: member.active ? 1 : 0.62 }}
                    >
                      <td className="cell-nowrap"><code>{member.id}</code></td>
                      <td><strong>{member.synthetic_name}</strong></td>
                      <td className="cell-nowrap">
                        <StatusBadge tone={member.role === "doctor" ? "navy" : "teal"}>
                          {member.role === "doctor" ? "Doctor" : "Nurse"}
                        </StatusBadge>
                      </td>
                      <td className="cell-nowrap">{member.unit_id}</td>
                      <td className="cell-nowrap">
                        <StatusBadge tone={member.active ? "success" : "critical"}>
                          {member.active ? `Active (${member.shift_label})` : "Off-Shift"}
                        </StatusBadge>
                      </td>
                      <td className="num cell-nowrap"><strong>{member.current_load}</strong></td>
                      <td className="num cell-nowrap">{member.max_load} max</td>
                      <td className="cell-nowrap">
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <div className="progress-track" style={{ height: 7 }}>
                            <div className="progress-fill" style={{ width: `${pct}%`, background: fillColor }} />
                          </div>
                          <span className="num" style={{ fontSize: "0.76rem", color: "var(--text-muted)", minWidth: 42, whiteSpace: "nowrap", textAlign: "right" }}>
                            {pct}%
                          </span>
                        </div>
                      </td>
                    </tr>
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
