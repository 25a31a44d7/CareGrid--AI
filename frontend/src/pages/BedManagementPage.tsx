import { useMemo, useState } from "react";
import { BedDouble, ShieldCheck, X } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { useCareGrid } from "../context/CareGridContext";
import type { Bed } from "../types";

export function BedManagementPage() {
  const { data } = useCareGrid();
  const [unitFilter, setUnitFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [selectedBedId, setSelectedBedId] = useState<string | null>(null);

  const visibleUnits = useMemo(() => {
    if (!data) return [];
    return unitFilter === "ALL" ? data.units : data.units.filter((u) => u.id === unitFilter);
  }, [data, unitFilter]);

  if (!data) {
    return (
      <CommandLayout title="Bed Management">
        <div className="card">Loading bed layout...</div>
      </CommandLayout>
    );
  }

  const { summary } = data;
  const firstVisibleBed = visibleUnits
    .flatMap((u) => data.beds.filter((b) => b.unit_id === u.id && (statusFilter === "ALL" || b.status === statusFilter)))[0];
  const activeBed: Bed | undefined =
    (selectedBedId ? data.beds.find((b) => b.id === selectedBedId) : undefined) || firstVisibleBed || data.beds[0];
  const activeUnit = activeBed ? data.units.find((u) => u.id === activeBed.unit_id) : undefined;
  const hasFilters = unitFilter !== "ALL" || statusFilter !== "ALL";

  const statusButtons: { value: string; label: string }[] = [
    { value: "ALL", label: `All (${summary.total_beds})` },
    { value: "available", label: `Available (${summary.available_beds})` },
    { value: "occupied", label: `Occupied (${summary.occupied_beds})` },
    { value: "cleaning", label: `Cleaning (${summary.cleaning_beds})` },
    { value: "blocked", label: `Blocked (${summary.blocked_beds})` },
  ];

  return (
    <CommandLayout title="Bed Management">
      <div className="page-subbar">
        <p className="page-oneliner">
          Visual bed layout across all {summary.total_beds} beds ({summary.emergency_beds} ED bays). Click any tile to inspect constraints.
        </p>
      </div>

      <div className="grid-2-main">
        {/* Visual Bed Grid grouped by Hospital Unit */}
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <BedDouble size={16} color="var(--teal)" /> Hospital Units &amp; Beds
            </h2>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <span className="badge badge-success">Available</span>
              <span className="badge badge-occupied">Occupied</span>
              <span className="badge badge-warning">Cleaning</span>
              <span className="badge badge-critical">Blocked</span>
            </div>
          </div>

          <div className="toolbar">
            <select className="select" value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)} aria-label="Unit filter">
              <option value="ALL">All Units (30)</option>
              {data.units.map((u) => (
                <option key={u.id} value={u.id}>{u.name} ({u.total_beds})</option>
              ))}
            </select>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {statusButtons.map((sb) => (
                <button
                  key={sb.value}
                  type="button"
                  className={`btn btn-sm ${statusFilter === sb.value ? "btn-navy" : ""}`}
                  onClick={() => setStatusFilter(sb.value)}
                >
                  {sb.label}
                </button>
              ))}
            </div>

            {hasFilters && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setUnitFilter("ALL");
                  setStatusFilter("ALL");
                }}
              >
                <X size={13} /> Clear Filters
              </button>
            )}
          </div>

          <div className="stack" style={{ gap: 16 }}>
            {visibleUnits.map((unit) => {
              const unitBeds = data.beds.filter(
                (b) => b.unit_id === unit.id && (statusFilter === "ALL" || b.status === statusFilter)
              );
              return (
                <div key={unit.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                      <strong style={{ color: "var(--text-main)" }}>{unit.name}</strong>
                      {unit.is_emergency && <span className="badge badge-critical">ED</span>}
                      <span className="badge">Acuity Tier {unit.compatible_acuity_min}&ndash;{unit.compatible_acuity_max}</span>
                    </div>
                    <span style={{ fontSize: "0.78rem", color: "var(--text-muted)", fontWeight: 600 }}>
                      {unit.available_beds} free / {unit.total_beds}
                    </span>
                  </div>

                  {unitBeds.length === 0 ? (
                    <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--text-muted)" }}>
                      No beds match status &ldquo;{statusFilter}&rdquo; in {unit.name}.
                    </p>
                  ) : (
                    <div className="bed-grid">
                      {unitBeds.map((bed) => (
                        <button
                          key={bed.id}
                          type="button"
                          onClick={() => setSelectedBedId(bed.id)}
                          className={`bed-tile bed-tile-${bed.status} ${
                            activeBed?.id === bed.id ? "selected" : ""
                          }`}
                        >
                          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 4 }}>
                            <strong style={{ fontSize: "0.85rem", color: "var(--text-main)" }}>{bed.id}</strong>
                            <span style={{ fontSize: "0.7rem", fontWeight: 700, textTransform: "uppercase", color: "var(--text-muted)" }}>
                              {bed.status}
                            </span>
                          </div>
                          <div style={{ fontSize: "0.75rem", color: "var(--text-muted)", marginTop: 3 }}>
                            {bed.unit_id}{bed.patient_code ? ` · ${bed.patient_code}` : ""}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Selected Bed Details Panel */}
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">Bed Details</h2>
            {activeBed && <span className="badge badge-navy">{activeBed.id}</span>}
          </div>

          {activeBed ? (
            <div className="stack" style={{ gap: 11, fontSize: "0.86rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-muted)" }}>Bed Label</span>
                <strong>{activeBed.label}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-muted)" }}>Hospital Unit</span>
                <strong>{activeUnit?.name} ({activeBed.unit_id})</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ color: "var(--text-muted)" }}>Current Status</span>
                <span
                  className={`badge ${
                    activeBed.status === "available"
                      ? "badge-success"
                      : activeBed.status === "occupied"
                      ? "badge-occupied"
                      : activeBed.status === "cleaning"
                      ? "badge-warning"
                      : "badge-critical"
                  }`}
                >
                  {activeBed.status.toUpperCase()}
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-muted)" }}>Occupant</span>
                <strong>{activeBed.patient_code || "Unoccupied"}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between" }}>
                <span style={{ color: "var(--text-muted)" }}>Acuity Compatibility</span>
                <strong>
                  Tier {activeUnit?.compatible_acuity_min} &ndash; Tier {activeUnit?.compatible_acuity_max}
                </strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ color: "var(--text-muted)" }}>Assignment Eligibility</span>
                <span className={`badge ${activeBed.status === "available" ? "badge-success" : "badge-critical"}`}>
                  <ShieldCheck size={12} />
                  {activeBed.status === "available" ? "Eligible" : `Blocked (${activeBed.status})`}
                </span>
              </div>
              <div style={{ paddingTop: 10, borderTop: "1px solid var(--border)" }}>
                <div style={{ fontSize: "0.74rem", fontWeight: 600, color: "var(--text-muted)", marginBottom: 3 }}>
                  Operational Note
                </div>
                <div>{activeBed.notes || "No active notes."}</div>
              </div>
            </div>
          ) : (
            <p style={{ margin: 0, color: "var(--text-muted)" }}>Select a bed tile to inspect details.</p>
          )}
        </section>
      </div>
    </CommandLayout>
  );
}
