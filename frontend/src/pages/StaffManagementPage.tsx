import { useMemo, useState } from "react";
import { Search, Users, X } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { useCareGrid } from "../context/CareGridContext";

export function StaffManagementPage() {
  const { data } = useCareGrid();
  const [roleFilter, setRoleFilter] = useState<"ALL" | "doctor" | "nurse">("ALL");
  const [unitFilter, setUnitFilter] = useState("ALL");
  const [availabilityFilter, setAvailabilityFilter] = useState<"ALL" | "active" | "inactive">("ALL");
  const [searchTerm, setSearchTerm] = useState("");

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
        <div className="card">Loading staff directory...</div>
      </CommandLayout>
    );
  }

  const { summary } = data;
  const hasFilters =
    roleFilter !== "ALL" || unitFilter !== "ALL" || availabilityFilter !== "ALL" || searchTerm.trim() !== "";

  const clearFilters = () => {
    setRoleFilter("ALL");
    setUnitFilter("ALL");
    setAvailabilityFilter("ALL");
    setSearchTerm("");
  };

  return (
    <CommandLayout title="Staff Management">
      <div className="page-subbar">
        <p className="page-oneliner">
          Directory of {summary.total_doctors} doctors and {summary.total_nurses} nurses with shift status and workload capacity.
        </p>
      </div>

      <section className="kpi-grid-4">
        <div className="kpi-card">
          <div className="kpi-label"><span>Doctors Active</span><Users size={15} color="var(--primary)" /></div>
          <div className="kpi-value">{summary.active_doctors} / {summary.total_doctors}</div>
          <div className="kpi-sub">{summary.total_doctors - summary.active_doctors} off-shift</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><span>Nurses Active</span><Users size={15} color="var(--teal)" /></div>
          <div className="kpi-value">{summary.active_nurses} / {summary.total_nurses}</div>
          <div className="kpi-sub">{summary.total_nurses - summary.active_nurses} off-shift</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><span>Open MD Slots</span><Users size={15} color="var(--success)" /></div>
          <div className="kpi-value">
            {data.staff
              .filter((s) => s.role === "doctor" && s.active)
              .reduce((acc, s) => acc + Math.max(0, s.max_load - s.current_load), 0)}
          </div>
          <div className="kpi-sub">Across active doctors</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label"><span>Open RN Slots</span><Users size={15} color="var(--success)" /></div>
          <div className="kpi-value">
            {data.staff
              .filter((s) => s.role === "nurse" && s.active)
              .reduce((acc, s) => acc + Math.max(0, s.max_load - s.current_load), 0)}
          </div>
          <div className="kpi-sub">Across active nurses</div>
        </div>
      </section>

      <section className="card">
        <div className="card-header">
          <div className="tabs-bar" role="tablist" aria-label="Role filter tabs">
            <button
              type="button"
              role="tab"
              aria-selected={roleFilter === "ALL"}
              className={`tab-pill ${roleFilter === "ALL" ? "active" : ""}`}
              onClick={() => setRoleFilter("ALL")}
            >
              All ({summary.total_doctors + summary.total_nurses})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={roleFilter === "doctor"}
              className={`tab-pill ${roleFilter === "doctor" ? "active" : ""}`}
              onClick={() => setRoleFilter("doctor")}
            >
              Doctors ({summary.total_doctors})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={roleFilter === "nurse"}
              className={`tab-pill ${roleFilter === "nurse" ? "active" : ""}`}
              onClick={() => setRoleFilter("nurse")}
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
              onChange={(e) => setSearchTerm(e.target.value)}
            />
          </div>

          <select className="select" value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)} aria-label="Unit filter">
            <option value="ALL">All Units</option>
            {data.units.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </select>

          <select
            className="select"
            value={availabilityFilter}
            onChange={(e) => setAvailabilityFilter(e.target.value as "ALL" | "active" | "inactive")}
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
          <p style={{ margin: 0, color: "var(--text-muted)" }}>No staff members match the active filters.</p>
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
                  <th style={{ minWidth: 140 }}>Utilization</th>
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
                    <tr key={member.id} style={{ opacity: member.active ? 1 : 0.62 }}>
                      <td><code>{member.id}</code></td>
                      <td><strong>{member.synthetic_name}</strong></td>
                      <td>
                        <span className={`badge ${member.role === "doctor" ? "badge-navy" : "badge-teal"}`}>
                          {member.role === "doctor" ? "Doctor" : "Nurse"}
                        </span>
                      </td>
                      <td>{member.unit_id}</td>
                      <td>
                        <span className={`badge ${member.active ? "badge-success" : "badge-critical"}`}>
                          {member.active ? `Active (${member.shift_label})` : "Off-Shift"}
                        </span>
                      </td>
                      <td><strong>{member.current_load}</strong></td>
                      <td>{member.max_load} max</td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <div className="progress-track" style={{ height: 7 }}>
                            <div className="progress-fill" style={{ width: `${pct}%`, background: fillColor }} />
                          </div>
                          <span style={{ fontSize: "0.76rem", color: "var(--text-muted)", minWidth: 32 }}>{pct}%</span>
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
