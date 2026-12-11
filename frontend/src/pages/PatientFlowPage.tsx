import { useMemo, useState } from "react";
import { Eye, Search, X } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { DetailModal } from "../components/DetailModal";
import { useCareGrid } from "../context/CareGridContext";
import type { Patient } from "../types";

export function PatientFlowPage() {
  const { data } = useCareGrid();
  const [unitFilter, setUnitFilter] = useState("ALL");
  const [acuityFilter, setAcuityFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);

  const filtered = useMemo(() => {
    if (!data) return [];
    return data.patients.filter((p) => {
      if (unitFilter !== "ALL" && p.target_unit !== unitFilter) return false;
      if (acuityFilter !== "ALL" && String(p.acuity_level) !== acuityFilter) return false;
      if (statusFilter !== "ALL" && p.status !== statusFilter) return false;
      if (
        searchTerm.trim() &&
        !`${p.synthetic_code} ${p.target_unit} ${p.arrival_type} ${p.assigned_bed_id || ""}`
          .toLowerCase()
          .includes(searchTerm.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [acuityFilter, data, searchTerm, statusFilter, unitFilter]);

  if (!data) {
    return (
      <CommandLayout title="Patient Flow">
        <div className="card">Loading patient queue...</div>
      </CommandLayout>
    );
  }

  const hasFilters =
    unitFilter !== "ALL" || acuityFilter !== "ALL" || statusFilter !== "ALL" || searchTerm.trim() !== "";

  const clearFilters = () => {
    setUnitFilter("ALL");
    setAcuityFilter("ALL");
    setStatusFilter("ALL");
    setSearchTerm("");
  };

  const assignedDoc = selectedPatient?.assigned_doctor_id
    ? data.staff.find((s) => s.id === selectedPatient.assigned_doctor_id)?.synthetic_name
    : null;
  const assignedNurse = selectedPatient?.assigned_nurse_id
    ? data.staff.find((s) => s.id === selectedPatient.assigned_nurse_id)?.synthetic_name
    : null;

  return (
    <CommandLayout title="Patient Flow">
      <div className="page-subbar">
        <p className="page-oneliner">
          Incoming synthetic patient queue prioritized strictly by acuity tier and waiting time.
        </p>
      </div>

      <section className="card">
        <div className="card-header">
          <h2 className="card-title">Incoming Patient Queue ({filtered.length} of {data.patients.length})</h2>
        </div>

        <div className="toolbar">
          <div style={{ position: "relative", flex: "1 1 210px", maxWidth: 280 }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: 11, color: "var(--text-muted)" }} />
            <input
              className="input"
              style={{ width: "100%", paddingLeft: 30 }}
              placeholder="Search synthetic ID or source..."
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

          <select className="select" value={acuityFilter} onChange={(e) => setAcuityFilter(e.target.value)} aria-label="Acuity filter">
            <option value="ALL">All Acuity Tiers</option>
            <option value="1">Tier 1 (Critical)</option>
            <option value="2">Tier 2 (High)</option>
            <option value="3">Tier 3 (Moderate)</option>
            <option value="4">Tier 4 (Standard)</option>
            <option value="5">Tier 5 (Low)</option>
          </select>

          <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Status filter">
            <option value="ALL">All Statuses</option>
            <option value="waiting">Waiting</option>
            <option value="admitted">Admitted</option>
          </select>

          {hasFilters && (
            <button type="button" className="btn btn-sm" onClick={clearFilters}>
              <X size={13} /> Clear Filters
            </button>
          )}
        </div>

        {filtered.length === 0 ? (
          <p style={{ margin: 0, color: "var(--text-muted)" }}>No synthetic patient records match the active filters.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Patient ID</th>
                  <th>Acuity Tier</th>
                  <th>Wait Time</th>
                  <th>Target Unit</th>
                  <th>Arrival Source</th>
                  <th>Status</th>
                  <th>Assigned Bed</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((pt) => (
                  <tr key={pt.id}>
                    <td><strong>{pt.synthetic_code}</strong></td>
                    <td>
                      <span
                        className={`badge ${
                          pt.acuity_level <= 2
                            ? "badge-critical"
                            : pt.acuity_level === 3
                            ? "badge-warning"
                            : "badge-navy"
                        }`}
                      >
                        Tier {pt.acuity_level}
                      </span>
                    </td>
                    <td><strong>{pt.wait_minutes} min</strong></td>
                    <td><span className="badge badge-teal">{pt.target_unit}</span></td>
                    <td style={{ color: "var(--text-muted)" }}>{pt.arrival_type}</td>
                    <td>
                      <span className={`badge ${pt.status === "admitted" ? "badge-success" : "badge-warning"}`}>
                        {pt.status === "admitted" ? "Admitted" : "Waiting"}
                      </span>
                    </td>
                    <td>{pt.assigned_bed_id || "—"}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setSelectedPatient(pt)}
                      >
                        <Eye size={13} /> View Details
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <DetailModal
        open={selectedPatient !== null}
        title={selectedPatient ? selectedPatient.synthetic_code : "Patient Record"}
        badge={selectedPatient?.status.toUpperCase()}
        rows={
          selectedPatient
            ? [
                { label: "Record ID", value: selectedPatient.id },
                { label: "Synthetic Patient ID", value: selectedPatient.synthetic_code },
                { label: "Synthetic Acuity", value: selectedPatient.acuity_label },
                { label: "Waiting Time", value: `${selectedPatient.wait_minutes} minutes` },
                { label: "Target Unit", value: selectedPatient.target_unit },
                { label: "Arrival Source", value: selectedPatient.arrival_type },
                { label: "Assigned Bed", value: selectedPatient.assigned_bed_id || "Unassigned" },
                { label: "Assigned Doctor", value: assignedDoc || "Unassigned" },
                { label: "Assigned Nurse", value: assignedNurse || "Unassigned" },
              ]
            : []
        }
        note={selectedPatient?.operational_note}
        onClose={() => setSelectedPatient(null)}
      />
    </CommandLayout>
  );
}
