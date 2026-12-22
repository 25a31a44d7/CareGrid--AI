import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Eye, Search, X } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { DetailModal } from "../components/DetailModal";
import { SectionCard, StateNotice, StatusBadge } from "../components/ui";
import { useCareGrid } from "../context/CareGridContext";
import type { Patient } from "../types";

export function PatientFlowPage() {
  const { data } = useCareGrid();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);

  const unitFilter = searchParams.get("unit") || "ALL";
  const acuityFilter = searchParams.get("acuity") || "ALL";
  const statusFilter = searchParams.get("status") || "ALL";
  const searchTerm = searchParams.get("q") || "";
  const highlightedId = searchParams.get("highlight") || "";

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

  const filtered = useMemo(() => {
    if (!data) return [];
    return data.patients.filter((p) => {
      if (unitFilter !== "ALL" && p.target_unit !== unitFilter) return false;
      if (acuityFilter !== "ALL" && String(p.acuity_level) !== acuityFilter) return false;
      if (statusFilter !== "ALL" && p.status !== statusFilter) return false;
      if (
        searchTerm.trim() &&
        !`${p.id} ${p.synthetic_code} ${p.target_unit} ${p.arrival_type} ${p.assigned_bed_id || ""}`
          .toLowerCase()
          .includes(searchTerm.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [acuityFilter, data, searchTerm, statusFilter, unitFilter]);

  useEffect(() => {
    if (!highlightedId) return;
    const el = document.getElementById(`patient-row-${highlightedId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightedId]);

  if (!data) {
    return (
      <CommandLayout title="Patient Flow">
        <div className="card">
          <StateNotice kind="loading" message="Loading patient queue..." />
        </div>
      </CommandLayout>
    );
  }

  const hasFilters =
    unitFilter !== "ALL" || acuityFilter !== "ALL" || statusFilter !== "ALL" || searchTerm.trim() !== "";

  const clearFilters = () => {
    updateParams({ unit: null, acuity: null, status: null, q: null, highlight: null });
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

      <SectionCard title={`Incoming Patient Queue (${filtered.length} of ${data.patients.length})`}>

        <div className="toolbar">
          <div style={{ position: "relative", flex: "1 1 210px", maxWidth: 280 }}>
            <Search size={14} style={{ position: "absolute", left: 10, top: 11, color: "var(--text-muted)" }} />
            <input
              className="input"
              style={{ width: "100%", paddingLeft: 30 }}
              placeholder="Search synthetic ID or source..."
              value={searchTerm}
              onChange={(e) => updateParams({ q: e.target.value }, { replace: true })}
              aria-label="Search patients"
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
            value={acuityFilter}
            onChange={(e) => updateParams({ acuity: e.target.value })}
            aria-label="Acuity filter"
          >
            <option value="ALL">All Acuity Tiers</option>
            <option value="1">Tier 1 (Critical)</option>
            <option value="2">Tier 2 (High)</option>
            <option value="3">Tier 3 (Moderate)</option>
            <option value="4">Tier 4 (Standard)</option>
            <option value="5">Tier 5 (Low)</option>
          </select>

          <select
            className="select"
            value={statusFilter}
            onChange={(e) => updateParams({ status: e.target.value })}
            aria-label="Status filter"
          >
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
          <StateNotice
            kind="empty"
            title="No matching synthetic patients"
            message="No synthetic patient records match the active unit, acuity, status, or search filters."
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
                  <tr
                    id={`patient-row-${pt.id}`}
                    key={pt.id}
                    className={highlightedId === pt.id ? "row-highlighted" : ""}
                  >
                    <td><strong>{pt.synthetic_code}</strong></td>
                    <td>
                      <StatusBadge
                        tone={
                          pt.acuity_level <= 2
                            ? "critical"
                            : pt.acuity_level === 3
                            ? "warning"
                            : "navy"
                        }
                      >
                        Tier {pt.acuity_level}
                      </StatusBadge>
                    </td>
                    <td className="num"><strong>{pt.wait_minutes} min</strong></td>
                    <td><StatusBadge tone="teal">{pt.target_unit}</StatusBadge></td>
                    <td style={{ color: "var(--text-muted)" }}>{pt.arrival_type}</td>
                    <td>
                      <StatusBadge tone={pt.status === "admitted" ? "success" : "warning"}>
                        {pt.status === "admitted" ? "Admitted" : "Waiting"}
                      </StatusBadge>
                    </td>
                    <td>{pt.assigned_bed_id || "—"}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          updateParams({ highlight: pt.id });
                          setSelectedPatient(pt);
                        }}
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
      </SectionCard>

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
