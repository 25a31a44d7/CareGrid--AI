import { useState } from "react";
import { Flame, Lock, ShieldCheck, X } from "lucide-react";
import { SurgeComparisonChart } from "../components/Charts";
import { CommandLayout } from "../components/CommandLayout";
import { KpiCard, SectionCard, StateNotice, StatusBadge } from "../components/ui";
import { useCareGrid } from "../context/CareGridContext";
import { getCoordinatorActionDisabledReason } from "../utils/operationFeedback";

export function EmergencySimulationPage() {
  const { data, simResult, simError, busy, isPublicDemo, canSimulate, runSimulation, clearSimulation } = useCareGrid();
  const [additionalPatientsInput, setAdditionalPatientsInput] = useState("6");
  const [targetUnit, setTargetUnit] = useState("MIXED");
  const [acuityTier, setAcuityTier] = useState("MIXED");
  const [includeReadyDischarges, setIncludeReadyDischarges] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  if (!data) {
    return (
      <CommandLayout title="Emergency Simulation">
        <div className="card">
          <StateNotice kind="loading" message="Loading surge simulation..." />
        </div>
      </CommandLayout>
    );
  }

  const maxAdditionalPatients = isPublicDemo ? 20 : 30;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(additionalPatientsInput.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > maxAdditionalPatients) {
      setValidationError(
        `Enter a whole number of additional incoming patients between 1 and ${maxAdditionalPatients}.`
      );
      return;
    }
    setValidationError(null);
    await runSimulation({
      additional_patients: parsed,
      target_unit: targetUnit,
      acuity_tier: acuityTier === "MIXED" ? "MIXED" : Number(acuityTier),
      include_ready_discharges: includeReadyDischarges,
    });
  };

  return (
    <CommandLayout title="Emergency Simulation">
      <div className="page-subbar">
        <p className="page-oneliner">
          Isolated what-if surge forecasting. Live hospital beds, queues, and staff remain unchanged.
        </p>
        <span className="badge badge-navy">Current Live Occupancy: {data.summary.overall_occupancy_pct}%</span>
      </div>

      {/* Simulation Controls */}
      <section className="card" style={{ marginBottom: 18 }}>
        <div className="card-header">
          <h2 className="card-title">
            <Flame size={16} color="var(--teal)" /> Surge Scenario Controls
          </h2>
          <span className="badge badge-warning">DRY RUN ONLY</span>
        </div>

        <form
          onSubmit={(e) => void handleSubmit(e)}
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
            gap: 12,
            alignItems: "end",
          }}
        >
          <div>
            <label htmlFor="sim-add" style={{ display: "block", fontSize: "0.76rem", fontWeight: 600, marginBottom: 4 }}>
              Additional Incoming Patients (1&ndash;{maxAdditionalPatients})
            </label>
            <input
              id="sim-add"
              type="number"
              min={1}
              max={maxAdditionalPatients}
              className="input"
              style={{ width: "100%" }}
              value={additionalPatientsInput}
              onChange={(e) => {
                setAdditionalPatientsInput(e.target.value);
                if (validationError) setValidationError(null);
              }}
            />
          </div>

          <div>
            <label htmlFor="sim-unit" style={{ display: "block", fontSize: "0.76rem", fontWeight: 600, marginBottom: 4 }}>
              Target Unit
            </label>
            <select id="sim-unit" className="select" style={{ width: "100%" }} value={targetUnit} onChange={(e) => setTargetUnit(e.target.value)}>
              <option value="MIXED">Mixed Units</option>
              {data.units.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sim-acuity" style={{ display: "block", fontSize: "0.76rem", fontWeight: 600, marginBottom: 4 }}>
              Synthetic Acuity Tier
            </label>
            <select id="sim-acuity" className="select" style={{ width: "100%" }} value={acuityTier} onChange={(e) => setAcuityTier(e.target.value)}>
              <option value="MIXED">Mixed Tiers</option>
              <option value="1">Tier 1 (Critical)</option>
              <option value="2">Tier 2 (High)</option>
              <option value="3">Tier 3 (Moderate)</option>
              <option value="4">Tier 4 (Standard)</option>
              <option value="5">Tier 5 (Low)</option>
            </select>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 7, fontSize: "0.83rem", height: 36, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={includeReadyDischarges}
              onChange={(e) => setIncludeReadyDischarges(e.target.checked)}
            />
            Include ready discharges
          </label>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={busy !== null || !canSimulate}
            title={
              canSimulate
                ? "Run an isolated dry-run projection (does not modify live records)"
                : getCoordinatorActionDisabledReason(canSimulate) || undefined
            }
          >
            <Flame size={15} /> {busy === "simulating" ? "Running Simulation..." : "Run Simulation"}
          </button>
        </form>

        {!canSimulate && (
          <div className="inline-disabled-reason" style={{ marginTop: 10 }}>
            <Lock size={12} /> {getCoordinatorActionDisabledReason(canSimulate)}
          </div>
        )}

        {validationError && (
          <div className="toast toast-error" role="alert" style={{ marginTop: 12, marginBottom: 0 }}>
            <span>{validationError}</span>
          </div>
        )}
      </section>

      {/* Surge Comparison Chart (present before and after dry run; empty state before first run) */}
      <div className="dashboard-section" aria-label="Surge Capacity vs. Demand Comparison">
        <SectionCard
          title="Current Capacity vs. Simulated Demand"
          icon={<Flame size={16} color="var(--teal)" />}
          actions={
            simResult ? (
              <button type="button" className="btn btn-sm" onClick={clearSimulation} title="Clear dry-run projection results">
                <X size={13} /> Clear Results
              </button>
            ) : undefined
          }
        >
          <SurgeComparisonChart
            simResult={simResult}
            loading={busy === "simulating"}
            error={simError}
          />
        </SectionCard>
      </div>

      {/* Dry-Run Results (flat top-level sections, zero nested card-in-card) */}
      {simResult ? (
        <div className="stack" aria-label="Dry-Run Projected Outcomes">
          <div className="alert-row alert-info" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ display: "flex", alignItems: "flex-start", gap: 9 }}>
              <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>Dry-Run Projection Only (Live Hospital Data Unchanged):</strong> {simResult.summary_text}
              </div>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <StatusBadge tone="warning">DRY RUN</StatusBadge>
            </div>
          </div>

          <section className="kpi-grid-4">
            <KpiCard
              label="Current Live Occupancy"
              value={`${simResult.overall_current_occupancy_pct}%`}
              description="Unchanged live hospital state."
              accent="navy"
            />
            <KpiCard
              label="Projected Occupancy"
              value={`${simResult.overall_projected_occupancy_pct}%`}
              description={`Dry-run (+${simResult.additional_patients_requested} arrivals).`}
              accent="teal"
              valueColor="var(--teal)"
            />
            <KpiCard
              label="Projected Placements"
              value={simResult.projected_placements_count}
              description={`Of ${simResult.total_waiting_considered} total evaluated.`}
              accent="success"
              valueColor="var(--success)"
            />
            <KpiCard
              label="Unmet Demand"
              value={simResult.unmet_demand_count}
              description="Projected capacity or staffing shortfall."
              accent={simResult.unmet_demand_count > 0 ? "critical" : "success"}
              valueColor={simResult.unmet_demand_count > 0 ? "var(--critical)" : "var(--success)"}
            />
          </section>

          <SectionCard title="Unit-Wise Capacity (Dry Run)">
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Unit</th>
                    <th>Live</th>
                    <th>Projected</th>
                    <th>Free</th>
                    <th>Unmet</th>
                  </tr>
                </thead>
                <tbody>
                  {simResult.unit_outcomes.map((uo) => (
                    <tr key={uo.unit_id}>
                      <td><strong>{uo.unit_name}</strong></td>
                      <td className="num">{uo.current_occupied}/{uo.total_beds} ({uo.current_occupancy_pct}%)</td>
                      <td className="num"><strong>{uo.projected_occupied}/{uo.total_beds} ({uo.projected_occupancy_pct}%)</strong></td>
                      <td className="num">{uo.projected_available}</td>
                      <td className="num">
                        <StatusBadge tone={uo.projected_unmet > 0 ? "critical" : "success"}>
                          {uo.projected_unmet}
                        </StatusBadge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>

          <SectionCard title={`Projected Placements & Unmet Demand (${simResult.placements.length})`}>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Entry</th>
                    <th>Source</th>
                    <th>Acuity</th>
                    <th>Unit</th>
                    <th>Outcome</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {simResult.placements.map((pl) => (
                    <tr key={pl.patient_code}>
                      <td><strong>{pl.patient_code}</strong></td>
                      <td>
                        <StatusBadge tone={pl.is_surge_synthetic ? "warning" : "navy"}>
                          {pl.is_surge_synthetic ? "Surge" : "Live Queue"}
                        </StatusBadge>
                      </td>
                      <td>Tier {pl.acuity_level}</td>
                      <td>{pl.target_unit}</td>
                      <td>
                        <StatusBadge tone={pl.status === "projected_placed" ? "success" : "critical"}>
                          {pl.status === "projected_placed" ? "Projected Placed" : "Unmet Demand"}
                        </StatusBadge>
                      </td>
                      <td style={{ fontSize: "0.81rem", color: "var(--text-muted)" }}>
                        {pl.projected_bed_id
                          ? `${pl.projected_bed_id} · ${pl.projected_doctor} & ${pl.projected_nurse}`
                          : pl.reason}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      ) : null}
    </CommandLayout>
  );
}
