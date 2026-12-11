import { useState } from "react";
import { AlertTriangle, Flame, ShieldCheck, X } from "lucide-react";
import { SurgeComparisonChart } from "../components/Charts";
import { CommandLayout } from "../components/CommandLayout";
import { useCareGrid } from "../context/CareGridContext";

export function EmergencySimulationPage() {
  const { data, simResult, busy, runSimulation, clearSimulation } = useCareGrid();
  const [additionalPatientsInput, setAdditionalPatientsInput] = useState("6");
  const [targetUnit, setTargetUnit] = useState("MIXED");
  const [acuityTier, setAcuityTier] = useState("MIXED");
  const [includeReadyDischarges, setIncludeReadyDischarges] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  if (!data) {
    return (
      <CommandLayout title="Emergency Simulation">
        <div className="card">Loading surge simulation...</div>
      </CommandLayout>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(additionalPatientsInput.trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 30) {
      setValidationError("Enter a whole number of additional incoming patients between 1 and 30.");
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
              Additional Incoming Patients (1&ndash;30)
            </label>
            <input
              id="sim-add"
              type="number"
              min={1}
              max={30}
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
            className="btn btn-navy"
            disabled={busy !== null}
            title="Run an isolated dry-run projection (does not modify live records)"
          >
            <Flame size={15} /> {busy === "simulating" ? "Running Simulation..." : "Run Simulation"}
          </button>
        </form>

        {validationError && (
          <div className="toast toast-error" role="alert" style={{ marginTop: 12, marginBottom: 0 }}>
            <span>{validationError}</span>
          </div>
        )}
      </section>

      {/* Dry-Run Results Panel */}
      {simResult ? (
        <section className="card card-dryrun">
          <div className="card-header">
            <h2 className="card-title">Dry-Run Projected Outcomes</h2>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span className="badge badge-warning">DRY RUN &middot; LIVE RECORDS UNCHANGED</span>
              <button type="button" className="btn btn-sm" onClick={clearSimulation} title="Clear dry-run projection results">
                <X size={13} /> Clear Results
              </button>
            </div>
          </div>

          <section className="kpi-grid-4">
            <div className="kpi-card" style={{ background: "var(--bg-subtle)" }}>
              <div className="kpi-label"><span>Current Live Occupancy</span></div>
              <div className="kpi-value">{simResult.overall_current_occupancy_pct}%</div>
              <div className="kpi-sub">Unchanged live hospital state</div>
            </div>
            <div className="kpi-card" style={{ background: "var(--bg-subtle)" }}>
              <div className="kpi-label"><span>Projected Occupancy</span></div>
              <div className="kpi-value" style={{ color: "var(--teal)" }}>
                {simResult.overall_projected_occupancy_pct}%
              </div>
              <div className="kpi-sub">Dry-run (+{simResult.additional_patients_requested} arrivals)</div>
            </div>
            <div className="kpi-card" style={{ background: "var(--bg-subtle)" }}>
              <div className="kpi-label"><span>Projected Placements</span></div>
              <div className="kpi-value" style={{ color: "var(--success)" }}>
                {simResult.projected_placements_count}
              </div>
              <div className="kpi-sub">Of {simResult.total_waiting_considered} total evaluated</div>
            </div>
            <div className="kpi-card" style={{ background: "var(--bg-subtle)" }}>
              <div className="kpi-label"><span>Unmet Demand</span></div>
              <div
                className="kpi-value"
                style={{ color: simResult.unmet_demand_count > 0 ? "var(--critical)" : "var(--success)" }}
              >
                {simResult.unmet_demand_count}
              </div>
              <div className="kpi-sub">Capacity / staffing shortfall</div>
            </div>
          </section>

          <div className="alert-row alert-info" style={{ marginBottom: 16 }}>
            <ShieldCheck size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>{simResult.summary_text}</div>
          </div>

          <div className="grid-2" style={{ marginBottom: 18 }}>
            <div className="card">
              <div className="card-header">
                <h3 className="card-title">Live vs. Projected Unit Occupancy</h3>
              </div>
              <SurgeComparisonChart outcomes={simResult.unit_outcomes} />
            </div>

            <div className="card">
              <div className="card-header">
                <h3 className="card-title">Unit-Wise Capacity (Dry Run)</h3>
              </div>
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
                        <td>{uo.current_occupied}/{uo.total_beds} ({uo.current_occupancy_pct}%)</td>
                        <td><strong>{uo.projected_occupied}/{uo.total_beds} ({uo.projected_occupancy_pct}%)</strong></td>
                        <td>{uo.projected_available}</td>
                        <td>
                          {uo.projected_unmet > 0 ? (
                            <span className="badge badge-critical">{uo.projected_unmet}</span>
                          ) : (
                            <span className="badge badge-success">0</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header">
              <h3 className="card-title">Projected Placements &amp; Unmet Demand ({simResult.placements.length})</h3>
            </div>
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
                        <span className={`badge ${pl.is_surge_synthetic ? "badge-warning" : "badge-navy"}`}>
                          {pl.is_surge_synthetic ? "Surge" : "Live Queue"}
                        </span>
                      </td>
                      <td>Tier {pl.acuity_level}</td>
                      <td>{pl.target_unit}</td>
                      <td>
                        <span className={`badge ${pl.status === "projected_placed" ? "badge-success" : "badge-critical"}`}>
                          {pl.status === "projected_placed" ? "Projected Placed" : "Unmet Demand"}
                        </span>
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
          </div>
        </section>
      ) : (
        <section className="card">
          <div style={{ display: "flex", alignItems: "center", gap: 10, color: "var(--text-muted)" }}>
            <AlertTriangle size={17} color="var(--teal)" />
            <span>Configure parameters above and click <strong>Run Simulation</strong> to view projected outcomes.</span>
          </div>
        </section>
      )}
    </CommandLayout>
  );
}
