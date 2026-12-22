import { useEffect, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { BedDouble, Info, Search, ShieldCheck, X } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { SectionCard, StateNotice, StatusBadge } from "../components/ui";
import { useCareGrid } from "../context/CareGridContext";
import type { Bed } from "../types";

export function BedManagementPage() {
  const { data } = useCareGrid();
  const [searchParams, setSearchParams] = useSearchParams();

  const unitFilter = searchParams.get("unit") || "ALL";
  const statusFilter = searchParams.get("status") || "ALL";
  const searchTerm = searchParams.get("q") || "";
  const highlightedBedId = searchParams.get("highlight") || "";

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

  const visibleUnits = useMemo(() => {
    if (!data) return [];
    return unitFilter === "ALL" ? data.units : data.units.filter((u) => u.id === unitFilter);
  }, [data, unitFilter]);

  const queryLower = searchTerm.trim().toLowerCase();

  const matchingBeds = useMemo(() => {
    if (!data) return [];
    const allowedUnitIds = new Set(visibleUnits.map((u) => u.id));
    return data.beds.filter((b) => {
      if (!allowedUnitIds.has(b.unit_id)) return false;
      if (statusFilter !== "ALL" && b.status !== statusFilter) return false;
      if (
        queryLower &&
        !`${b.id} ${b.label} ${b.unit_id} ${b.patient_code || ""} ${b.notes || ""}`
          .toLowerCase()
          .includes(queryLower)
      ) {
        return false;
      }
      return true;
    });
  }, [data, queryLower, statusFilter, visibleUnits]);

  useEffect(() => {
    if (!highlightedBedId) return;
    const el = document.getElementById(`bed-tile-${highlightedBedId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightedBedId]);

  if (!data) {
    return (
      <CommandLayout title="Bed Management">
        <div className="card">
          <StateNotice kind="loading" message="Loading bed layout..." />
        </div>
      </CommandLayout>
    );
  }

  const { summary } = data;
  const activeBed: Bed | undefined =
    (highlightedBedId ? data.beds.find((b) => b.id === highlightedBedId) : undefined) ||
    matchingBeds[0] ||
    data.beds[0];
  const activeUnit = activeBed ? data.units.find((u) => u.id === activeBed.unit_id) : undefined;
  const hasFilters = unitFilter !== "ALL" || statusFilter !== "ALL" || searchTerm.trim() !== "";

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
          Visual bed layout across all {summary.total_beds} beds ({summary.emergency_beds} ED bays). Search, filter, or click any tile to inspect constraints.
        </p>
      </div>

      <div className="grid-2-main">
        {/* Visual Bed Grid grouped by Hospital Unit */}
        <SectionCard
          title={`Hospital Units & Beds (${matchingBeds.length} shown)`}
          icon={<BedDouble size={16} color="var(--teal)" />}
          actions={
            <>
              <StatusBadge tone="success">Available</StatusBadge>
              <StatusBadge tone="occupied">Occupied</StatusBadge>
              <StatusBadge tone="warning">Cleaning</StatusBadge>
              <StatusBadge tone="critical">Blocked</StatusBadge>
            </>
          }
        >

          <div className="toolbar">
            <div style={{ position: "relative", flex: "1 1 200px", maxWidth: 260 }}>
              <Search size={14} style={{ position: "absolute", left: 10, top: 11, color: "var(--text-muted)" }} />
              <input
                className="input"
                style={{ width: "100%", paddingLeft: 30 }}
                placeholder="Search bed ID, occupant, or notes..."
                value={searchTerm}
                onChange={(e) => updateParams({ q: e.target.value }, { replace: true })}
                aria-label="Search beds"
              />
            </div>

            <select
              className="select"
              value={unitFilter}
              onChange={(e) => updateParams({ unit: e.target.value })}
              aria-label="Unit filter"
            >
              <option value="ALL">All Units ({summary.total_beds})</option>
              {data.units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.total_beds})
                </option>
              ))}
            </select>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {statusButtons.map((sb) => (
                <button
                  key={sb.value}
                  type="button"
                  className={`btn btn-sm ${statusFilter === sb.value ? "btn-navy" : ""}`}
                  onClick={() => updateParams({ status: sb.value })}
                >
                  {sb.label}
                </button>
              ))}
            </div>

            {hasFilters && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => updateParams({ unit: null, status: null, q: null, highlight: null })}
              >
                <X size={13} /> Clear Filters
              </button>
            )}
          </div>

          {matchingBeds.length === 0 ? (
            <StateNotice
              kind="empty"
              title="No matching beds"
              message="No synthetic beds match the selected unit, status, or search filter."
              action={
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => updateParams({ unit: null, status: null, q: null, highlight: null })}
                >
                  Clear Filters
                </button>
              }
            />
          ) : (
            <div className="stack" style={{ gap: 16 }}>
              {visibleUnits.map((unit) => {
                const unitBeds = matchingBeds.filter((b) => b.unit_id === unit.id);
                if (unitBeds.length === 0 && (queryLower !== "" || statusFilter !== "ALL")) {
                  return null;
                }
                return (
                  <div key={unit.id}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                        <strong style={{ color: "var(--text-main)" }}>{unit.name}</strong>
                        {unit.is_emergency && <StatusBadge tone="critical">ED</StatusBadge>}
                        <StatusBadge>
                          Acuity Tier {unit.compatible_acuity_min}&ndash;{unit.compatible_acuity_max}
                        </StatusBadge>
                      </div>
                      <span style={{ fontSize: "0.78rem", color: "var(--text-muted)", fontWeight: 600 }}>
                        {unit.available_beds} free / {unit.total_beds}
                      </span>
                    </div>

                    {unitBeds.length === 0 ? (
                      <p style={{ margin: 0, fontSize: "0.82rem", color: "var(--text-muted)" }}>
                        No beds match the active filters in {unit.name}.
                      </p>
                    ) : (
                      <div className="bed-grid">
                        {unitBeds.map((bed) => (
                          <button
                            id={`bed-tile-${bed.id}`}
                            key={bed.id}
                            type="button"
                            onClick={() => updateParams({ highlight: bed.id })}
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
          )}
        </SectionCard>

        {/* Selected Bed Details Panel */}
        <SectionCard
          title="Bed Details"
          className="sticky-panel"
          actions={activeBed ? <StatusBadge tone="navy">{activeBed.id}</StatusBadge> : undefined}
        >

          {activeBed ? (
            <div className="stack" style={{ gap: 11, fontSize: "0.86rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                <span style={{ color: "var(--text-muted)" }}>Bed Label</span>
                <strong style={{ textAlign: "right" }}>{activeBed.label}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                <span style={{ color: "var(--text-muted)" }}>Hospital Unit</span>
                <strong style={{ textAlign: "right" }}>{activeUnit?.name} ({activeBed.unit_id})</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <span style={{ color: "var(--text-muted)" }}>Current Status</span>
                <StatusBadge
                  tone={
                    activeBed.status === "available"
                      ? "success"
                      : activeBed.status === "occupied"
                      ? "occupied"
                      : activeBed.status === "cleaning"
                      ? "warning"
                      : "critical"
                  }
                >
                  {activeBed.status.toUpperCase()}
                </StatusBadge>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                <span style={{ color: "var(--text-muted)" }}>Occupant</span>
                <strong style={{ textAlign: "right" }}>{activeBed.patient_code || "Unoccupied"}</strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                <span style={{ color: "var(--text-muted)" }}>Acuity Compatibility</span>
                <strong style={{ textAlign: "right" }}>
                  Tier {activeUnit?.compatible_acuity_min} &ndash; Tier {activeUnit?.compatible_acuity_max}
                </strong>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <span style={{ color: "var(--text-muted)" }}>Assignment Eligibility</span>
                <StatusBadge tone={activeBed.status === "available" ? "success" : "critical"}>
                  <ShieldCheck size={12} />
                  {activeBed.status === "available" ? "Eligible" : `Blocked (${activeBed.status})`}
                </StatusBadge>
              </div>
              <div style={{ paddingTop: 10, borderTop: "1px solid var(--border)" }}>
                <div style={{ fontSize: "0.74rem", fontWeight: 600, color: "var(--text-muted)", marginBottom: 3 }}>
                  Operational Note
                </div>
                <div style={{ overflowWrap: "anywhere" }}>{activeBed.notes || "No active notes."}</div>
              </div>
              <div className="alert-row alert-info" style={{ fontSize: "0.78rem", marginTop: 4 }}>
                <Info size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>Why manual status editing is unavailable:</strong> Direct bed-status toggling is disabled by
                  design so beds cannot be modified arbitrarily or bypass constraint checks. Bed status changes only
                  after an authorized operator approves a Patient Placement or Discharge Clearance proposal.
                </div>
              </div>
            </div>
          ) : (
            <StateNotice kind="empty" message="Select a bed tile to inspect details." />
          )}
        </SectionCard>
      </div>
    </CommandLayout>
  );
}
