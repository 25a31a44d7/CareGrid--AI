import { useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  Bed,
  Patient,
  StaffMember,
  SummaryStats,
  SurgeSimulationResult,
  Unit,
} from "../types";
import { StateNotice, StatusBadge } from "./ui";

export function HospitalOccupancyOverview({ summary }: { summary: SummaryStats }) {
  const total = Math.max(1, summary.total_beds);
  const occupiedPct = Math.round((summary.occupied_beds / total) * 1000) / 10;
  const availablePct = Math.round((summary.available_beds / total) * 1000) / 10;
  const cleaningPct = Math.round((summary.cleaning_beds / total) * 1000) / 10;
  const blockedPct = Math.round((summary.blocked_beds / total) * 1000) / 10;

  const r = 56;
  const c = 2 * Math.PI * r;
  const segments = [
    { key: "occupied", label: "Occupied", count: summary.occupied_beds, pct: occupiedPct, color: "var(--occupied)" },
    { key: "available", label: "Available", count: summary.available_beds, pct: availablePct, color: "var(--success)" },
    { key: "cleaning", label: "Cleaning / Turnover", count: summary.cleaning_beds, pct: cleaningPct, color: "var(--warning)" },
    { key: "blocked", label: "Blocked / Maintenance", count: summary.blocked_beds, pct: blockedPct, color: "var(--critical)" },
  ];

  let cumulativeOffset = 0;

  return (
    <div>
      <div className="occupancy-overview-box">
        <div style={{ display: "flex", justifyContent: "center" }}>
          <svg width="144" height="144" viewBox="0 0 144 144" role="img" aria-label={`Hospital bed occupancy ${summary.overall_occupancy_pct}%`}>
            <circle cx="72" cy="72" r={r} fill="none" stroke="var(--bg-page)" strokeWidth="16" />
            {segments.map((seg) => {
              const frac = seg.count / total;
              const dash = frac * c;
              const offset = -cumulativeOffset;
              cumulativeOffset += dash;
              if (seg.count <= 0) return null;
              return (
                <circle
                  key={seg.key}
                  cx="72"
                  cy="72"
                  r={r}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth="16"
                  strokeDasharray={`${dash} ${c - dash}`}
                  strokeDashoffset={offset}
                  transform="rotate(-90 72 72)"
                />
              );
            })}
            <text x="72" y="68" textAnchor="middle" fontSize="21" fontWeight="700" fill="var(--primary)">
              {summary.overall_occupancy_pct}%
            </text>
            <text x="72" y="86" textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text-muted)">
              {summary.occupied_beds} / {summary.total_beds} beds
            </text>
          </svg>
        </div>

        <div className="occupancy-legend-grid">
          {segments.map((seg) => (
            <div key={seg.key} className="occupancy-legend-item">
              <span style={{ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 600 }}>
                <span style={{ width: 10, height: 10, borderRadius: 2, background: seg.color }} />
                <span>{seg.label}</span>
              </span>
              <span style={{ color: "var(--text-muted)", fontWeight: 600 }}>
                <strong style={{ color: "var(--text-main)" }}>{seg.count}</strong> ({seg.pct}%)
              </span>
            </div>
          ))}
        </div>
      </div>

      <p style={{ margin: "0 0 12px", fontSize: "0.79rem", color: "var(--text-muted)" }}>
        Hospital-wide capacity across {summary.total_beds} synthetic beds ({summary.emergency_beds} Emergency Department).{" "}
        {summary.available_beds} bed{summary.available_beds === 1 ? " is" : "s are"} currently ready for placement;{" "}
        {summary.cleaning_beds + summary.blocked_beds} bed{summary.cleaning_beds + summary.blocked_beds === 1 ? " is" : "s are"} offline in cleaning or blocked status.
      </p>
    </div>
  );
}

interface UnitCapacityRow {
  unit_id: string;
  name: string;
  shortName: string;
  total_beds: number;
  occupied: number;
  available: number;
  cleaning: number;
  blocked: number;
  occupancy_pct: number;
}

function UnitCapacityTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload?: UnitCapacityRow }[];
}) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const row = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-title">
        {row.name} ({row.occupancy_pct}%)
      </div>
      <div className="chart-tooltip-row">
        <span style={{ color: "var(--occupied)", fontWeight: 600 }}>Occupied</span>
        <strong className="num">{row.occupied}</strong>
      </div>
      <div className="chart-tooltip-row">
        <span style={{ color: "var(--success)", fontWeight: 600 }}>Available</span>
        <strong className="num">{row.available}</strong>
      </div>
      <div className="chart-tooltip-row">
        <span style={{ color: "var(--warning)", fontWeight: 600 }}>Cleaning</span>
        <strong className="num">{row.cleaning}</strong>
      </div>
      <div className="chart-tooltip-row">
        <span style={{ color: "var(--critical)", fontWeight: 600 }}>Blocked</span>
        <strong className="num">{row.blocked}</strong>
      </div>
      <div
        className="chart-tooltip-row"
        style={{ marginTop: 4, paddingTop: 4, borderTop: "1px solid var(--border)" }}
      >
        <span style={{ color: "var(--text-muted)" }}>Total Beds</span>
        <strong className="num">{row.total_beds}</strong>
      </div>
    </div>
  );
}

const SHORT_UNIT_LABELS: Record<string, string> = {
  ED: "ED",
  ICU: "ICU",
  STEP_DOWN: "Step-Down",
  TELEMETRY: "Telemetry",
  MED_SURG: "Med-Surg",
};

interface UnitCapacityChartProps {
  units: Unit[];
  beds: Bed[];
  loading?: boolean;
  error?: string | null;
  onSelectUnit: (unitId: string) => void;
}

export function UnitCapacityChart({
  units,
  beds,
  loading = false,
  error = null,
  onSelectUnit,
}: UnitCapacityChartProps) {
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart");

  if (loading && units.length === 0) {
    return <StateNotice kind="loading" message="Loading unit bed capacity..." />;
  }
  if (error && units.length === 0) {
    return <StateNotice kind="error" title="Unable to load unit capacity" message={error} />;
  }
  if (units.length === 0 || beds.length === 0) {
    return (
      <StateNotice
        kind="empty"
        title="No bed records available"
        message="Unit bed capacity will appear once synthetic units and beds are present."
      />
    );
  }

  const rows: UnitCapacityRow[] = units.map((u) => {
    const unitBeds = beds.filter((b) => b.unit_id === u.id);
    const occupied = unitBeds.filter((b) => b.status === "occupied").length;
    const available = unitBeds.filter((b) => b.status === "available").length;
    const cleaning = unitBeds.filter((b) => b.status === "cleaning").length;
    const blocked = unitBeds.filter((b) => b.status === "blocked").length;
    const total = unitBeds.length;
    return {
      unit_id: u.id,
      name: u.name,
      shortName: SHORT_UNIT_LABELS[u.id] || u.id,
      total_beds: total,
      occupied,
      available,
      cleaning,
      blocked,
      occupancy_pct: total > 0 ? Math.round((occupied / total) * 1000) / 10 : 0,
    };
  });

  const totals = rows.reduce(
    (acc, r) => ({
      total: acc.total + r.total_beds,
      occupied: acc.occupied + r.occupied,
      available: acc.available + r.available,
      cleaning: acc.cleaning + r.cleaning,
      blocked: acc.blocked + r.blocked,
    }),
    { total: 0, occupied: 0, available: 0, cleaning: 0, blocked: 0 }
  );

  const handleBarClick = (entry: unknown) => {
    const item = entry as { payload?: { unit_id?: string } } | null;
    const unitId = item?.payload?.unit_id;
    if (unitId) {
      onSelectUnit(unitId);
    }
  };

  return (
    <div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          marginBottom: 10,
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: "0.86rem", fontWeight: 700, color: "var(--text-main)" }}>
            Unit Bed Capacity Breakdown
          </h3>
          <p style={{ margin: "2px 0 0", fontSize: "0.76rem", color: "var(--text-muted)" }}>
            Stacked bed counts from real bed records; click any unit bar or row to filter Bed Management.
          </p>
        </div>

        <div className="tabs-bar" role="tablist" aria-label="Unit capacity view mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "chart"}
            className={`tab-pill ${viewMode === "chart" ? "active" : ""}`}
            onClick={() => setViewMode("chart")}
          >
            Chart
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "table"}
            className={`tab-pill ${viewMode === "table" ? "active" : ""}`}
            onClick={() => setViewMode("table")}
          >
            Table
          </button>
        </div>
      </div>

      {viewMode === "chart" ? (
        <div
          style={{ width: "100%", height: 245 }}
          role="region"
          aria-label="Unit bed capacity stacked bar chart"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={rows}
              margin={{ top: 8, right: 8, left: -16, bottom: 2 }}
              onClick={(state) => {
                const label = state?.activeLabel;
                const matched = rows.find((r) => r.shortName === label || r.unit_id === label);
                if (matched) onSelectUnit(matched.unit_id);
              }}
            >
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="shortName"
                tick={{ fill: "var(--text-muted)", fontSize: 12 }}
                axisLine={{ stroke: "var(--border)" }}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: "var(--text-muted)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<UnitCapacityTooltip />} cursor={{ fill: "var(--bg-subtle)" }} />
              <Legend wrapperStyle={{ fontSize: "0.76rem", paddingTop: 4 }} />
              <Bar
                dataKey="occupied"
                name="Occupied"
                stackId="beds"
                fill="var(--occupied)"
                cursor="pointer"
                isAnimationActive={false}
                onClick={handleBarClick}
              />
              <Bar
                dataKey="available"
                name="Available"
                stackId="beds"
                fill="var(--success)"
                cursor="pointer"
                isAnimationActive={false}
                onClick={handleBarClick}
              />
              <Bar
                dataKey="cleaning"
                name="Cleaning"
                stackId="beds"
                fill="var(--warning)"
                cursor="pointer"
                isAnimationActive={false}
                onClick={handleBarClick}
              />
              <Bar
                dataKey="blocked"
                name="Blocked"
                stackId="beds"
                fill="var(--critical)"
                radius={[4, 4, 0, 0]}
                cursor="pointer"
                isAnimationActive={false}
                onClick={handleBarClick}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Unit</th>
                <th>Occupied</th>
                <th>Available</th>
                <th>Cleaning</th>
                <th>Blocked</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.unit_id}>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onSelectUnit(r.unit_id)}
                      title={`Filter Bed Management by ${r.name}`}
                    >
                      {r.name}
                    </button>
                  </td>
                  <td className="num">{r.occupied}</td>
                  <td className="num"><strong>{r.available}</strong></td>
                  <td className="num">{r.cleaning}</td>
                  <td className="num">{r.blocked}</td>
                  <td className="num">{r.total_beds}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="chart-summary-line">
        Summary ({rows.length} units, {totals.total} beds): {totals.occupied} occupied, {totals.available} available,{" "}
        {totals.cleaning} cleaning, {totals.blocked} blocked.
      </p>
      <div className="sr-only">
        {rows.map(
          (r) =>
            `${r.name}: ${r.occupied} occupied, ${r.available} available, ${r.cleaning} cleaning, ${r.blocked} blocked.`
        ).join(" ")}
      </div>
    </div>
  );
}

interface PatientFlowRow {
  tier: number;
  label: string;
  waiting: number;
  assigned: number;
  admitted: number;
  total: number;
}

function PatientFlowTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload?: PatientFlowRow }[];
}) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const row = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-title">Acuity {row.label}</div>
      <div className="chart-tooltip-row">
        <span style={{ color: "var(--warning)", fontWeight: 600 }}>Waiting</span>
        <strong className="num">{row.waiting}</strong>
      </div>
      {row.assigned > 0 && (
        <div className="chart-tooltip-row">
          <span style={{ color: "var(--teal)", fontWeight: 600 }}>Assigned</span>
          <strong className="num">{row.assigned}</strong>
        </div>
      )}
      <div className="chart-tooltip-row">
        <span style={{ color: "var(--occupied)", fontWeight: 600 }}>Admitted</span>
        <strong className="num">{row.admitted}</strong>
      </div>
      <div
        className="chart-tooltip-row"
        style={{ marginTop: 4, paddingTop: 4, borderTop: "1px solid var(--border)" }}
      >
        <span style={{ color: "var(--text-muted)" }}>Tier Total</span>
        <strong className="num">{row.total}</strong>
      </div>
    </div>
  );
}

interface PatientFlowChartProps {
  patients: Patient[];
  loading?: boolean;
  error?: string | null;
  onSelectFlow: (acuity: number, status?: string) => void;
}

export function PatientFlowChart({
  patients,
  loading = false,
  error = null,
  onSelectFlow,
}: PatientFlowChartProps) {
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart");
  const barHandledRef = useRef(false);

  if (loading && patients.length === 0) {
    return <StateNotice kind="loading" message="Loading patient queue distribution..." />;
  }
  if (error && patients.length === 0) {
    return <StateNotice kind="error" title="Unable to load patient flow" message={error} />;
  }
  if (patients.length === 0) {
    return (
      <StateNotice
        kind="empty"
        title="No incoming patient records"
        message="Patient queue counts will appear once synthetic arrival records are present."
      />
    );
  }

  const rows: PatientFlowRow[] = [1, 2, 3, 4, 5].map((tier) => {
    const tierPatients = patients.filter((p) => p.acuity_level === tier);
    const waiting = tierPatients.filter((p) => p.status === "waiting").length;
    const assigned = tierPatients.filter((p) => p.status === "assigned").length;
    const admitted = tierPatients.filter((p) => p.status === "admitted").length;
    return {
      tier,
      label: `Tier ${tier}`,
      waiting,
      assigned,
      admitted,
      total: tierPatients.length,
    };
  });

  const totals = rows.reduce(
    (acc, r) => ({
      waiting: acc.waiting + r.waiting,
      assigned: acc.assigned + r.assigned,
      admitted: acc.admitted + r.admitted,
      total: acc.total + r.total,
    }),
    { waiting: 0, assigned: 0, admitted: 0, total: 0 }
  );

  const hasAssigned = totals.assigned > 0;

  return (
    <div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          marginBottom: 10,
        }}
      >
        <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--text-muted)" }}>
          Incoming arrivals grouped by synthetic acuity tier and queue status; click a bar segment to filter Patient Flow.
        </p>

        <div className="tabs-bar" role="tablist" aria-label="Patient flow view mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "chart"}
            className={`tab-pill ${viewMode === "chart" ? "active" : ""}`}
            onClick={() => setViewMode("chart")}
          >
            Chart
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "table"}
            className={`tab-pill ${viewMode === "table" ? "active" : ""}`}
            onClick={() => setViewMode("table")}
          >
            Table
          </button>
        </div>
      </div>

      {viewMode === "chart" ? (
        <div
          style={{ width: "100%", height: 240 }}
          role="region"
          aria-label="Patient flow acuity and status bar chart"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={rows}
              margin={{ top: 8, right: 8, left: -16, bottom: 2 }}
              onClick={(state) => {
                if (barHandledRef.current) {
                  barHandledRef.current = false;
                  return;
                }
                const matched = rows.find((r) => r.label === state?.activeLabel);
                if (matched) onSelectFlow(matched.tier);
              }}
            >
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: "var(--text-muted)", fontSize: 12 }}
                axisLine={{ stroke: "var(--border)" }}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: "var(--text-muted)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<PatientFlowTooltip />} cursor={{ fill: "var(--bg-subtle)" }} />
              <Legend wrapperStyle={{ fontSize: "0.76rem", paddingTop: 4 }} />
              <Bar
                dataKey="waiting"
                name="Waiting"
                stackId="patients"
                fill="var(--warning)"
                cursor="pointer"
                isAnimationActive={false}
                onClick={(entry) => {
                  barHandledRef.current = true;
                  window.setTimeout(() => { barHandledRef.current = false; }, 0);
                  const tier = (entry as { payload?: { tier?: number } } | null)?.payload?.tier;
                  if (tier) onSelectFlow(tier, "waiting");
                }}
              />
              {hasAssigned && (
                <Bar
                  dataKey="assigned"
                  name="Assigned"
                  stackId="patients"
                  fill="var(--teal)"
                  cursor="pointer"
                  isAnimationActive={false}
                  onClick={(entry) => {
                    barHandledRef.current = true;
                    window.setTimeout(() => { barHandledRef.current = false; }, 0);
                    const tier = (entry as { payload?: { tier?: number } } | null)?.payload?.tier;
                    if (tier) onSelectFlow(tier, "assigned");
                  }}
                />
              )}
              <Bar
                dataKey="admitted"
                name="Admitted"
                stackId="patients"
                fill="var(--occupied)"
                radius={[4, 4, 0, 0]}
                cursor="pointer"
                isAnimationActive={false}
                onClick={(entry) => {
                  barHandledRef.current = true;
                  window.setTimeout(() => { barHandledRef.current = false; }, 0);
                  const tier = (entry as { payload?: { tier?: number } } | null)?.payload?.tier;
                  if (tier) onSelectFlow(tier, "admitted");
                }}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Acuity</th>
                <th>Waiting</th>
                {hasAssigned && <th>Assigned</th>}
                <th>Admitted</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.tier}>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onSelectFlow(r.tier)}
                      title={`Filter Patient Flow by Acuity Tier ${r.tier}`}
                    >
                      {r.label}
                    </button>
                  </td>
                  <td className="num">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onSelectFlow(r.tier, "waiting")}
                      disabled={r.waiting === 0}
                    >
                      {r.waiting}
                    </button>
                  </td>
                  {hasAssigned && <td className="num">{r.assigned}</td>}
                  <td className="num">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onSelectFlow(r.tier, "admitted")}
                      disabled={r.admitted === 0}
                    >
                      {r.admitted}
                    </button>
                  </td>
                  <td className="num"><strong>{r.total}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="chart-summary-line">
        Summary ({totals.total} synthetic arrivals): {totals.waiting} waiting
        {hasAssigned ? `, ${totals.assigned} assigned` : ""}, {totals.admitted} admitted.
      </p>
      <div className="sr-only">
        {rows.map((r) => `${r.label}: ${r.waiting} waiting, ${r.admitted} admitted, ${r.total} total.`).join(" ")}
      </div>
    </div>
  );
}

interface StaffWorkloadRow {
  unit_id: string;
  name: string;
  shortName: string;
  docCurrent: number;
  docMax: number;
  docPct: number;
  nurseCurrent: number;
  nurseMax: number;
  nursePct: number;
}

function StaffWorkloadTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload?: StaffWorkloadRow }[];
}) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const row = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-title">{row.name} (Active Only)</div>
      <div className="chart-tooltip-row">
        <span style={{ color: "var(--primary)", fontWeight: 600 }}>Doctors</span>
        <strong className="num">
          {row.docCurrent}/{row.docMax} ({row.docPct}%)
        </strong>
      </div>
      <div className="chart-tooltip-row">
        <span style={{ color: "var(--teal)", fontWeight: 600 }}>Nurses</span>
        <strong className="num">
          {row.nurseCurrent}/{row.nurseMax} ({row.nursePct}%)
        </strong>
      </div>
    </div>
  );
}

interface StaffWorkloadChartProps {
  units: Unit[];
  staff: StaffMember[];
  loading?: boolean;
  error?: string | null;
  onSelectStaffFilter: (unitId: string, role?: "doctor" | "nurse") => void;
}

export function StaffWorkloadChart({
  units,
  staff,
  loading = false,
  error = null,
  onSelectStaffFilter,
}: StaffWorkloadChartProps) {
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart");
  const barHandledRef = useRef(false);

  const activeStaff = staff.filter((s) => s.active);

  if (loading && staff.length === 0) {
    return <StateNotice kind="loading" message="Loading configured workload capacity..." />;
  }
  if (error && staff.length === 0) {
    return <StateNotice kind="error" title="Unable to load staff workload" message={error} />;
  }
  if (units.length === 0 || activeStaff.length === 0) {
    return (
      <StateNotice
        kind="empty"
        title="No active staff workload records"
        message="Configured workload capacity requires at least one active staff record."
      />
    );
  }

  const rows: StaffWorkloadRow[] = units.map((u) => {
    const unitActive = activeStaff.filter((s) => s.unit_id === u.id);
    const docs = unitActive.filter((s) => s.role === "doctor");
    const nurses = unitActive.filter((s) => s.role === "nurse");
    const docCurrent = docs.reduce((acc, s) => acc + s.current_load, 0);
    const docMax = docs.reduce((acc, s) => acc + s.max_load, 0);
    const nurseCurrent = nurses.reduce((acc, s) => acc + s.current_load, 0);
    const nurseMax = nurses.reduce((acc, s) => acc + s.max_load, 0);
    return {
      unit_id: u.id,
      name: u.name,
      shortName: SHORT_UNIT_LABELS[u.id] || u.id,
      docCurrent,
      docMax,
      docPct: docMax > 0 ? Math.round((docCurrent / docMax) * 1000) / 10 : 0,
      nurseCurrent,
      nurseMax,
      nursePct: nurseMax > 0 ? Math.round((nurseCurrent / nurseMax) * 1000) / 10 : 0,
    };
  });

  const totalDocCur = rows.reduce((a, r) => a + r.docCurrent, 0);
  const totalDocMax = rows.reduce((a, r) => a + r.docMax, 0);
  const totalRnCur = rows.reduce((a, r) => a + r.nurseCurrent, 0);
  const totalRnMax = rows.reduce((a, r) => a + r.nurseMax, 0);

  return (
    <div>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          marginBottom: 8,
        }}
      >
        <p style={{ margin: 0, fontSize: "0.78rem", color: "var(--text-muted)" }}>
          Configured workload capacity for active on-shift staff; click any bar to filter Staff Management.
        </p>

        <div className="tabs-bar" role="tablist" aria-label="Staff workload view mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "chart"}
            className={`tab-pill ${viewMode === "chart" ? "active" : ""}`}
            onClick={() => setViewMode("chart")}
          >
            Chart
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "table"}
            className={`tab-pill ${viewMode === "table" ? "active" : ""}`}
            onClick={() => setViewMode("table")}
          >
            Table
          </button>
        </div>
      </div>

      <div
        style={{
          fontSize: "0.75rem",
          color: "var(--text-muted)",
          background: "var(--bg-subtle)",
          border: "1px solid var(--border)",
          borderRadius: "var(--radius-sm)",
          padding: "7px 10px",
          marginBottom: 10,
        }}
      >
        <strong>Formula (active staff only):</strong>{" "}
        <code>sum(current_load) / sum(max_load)</code> per unit and role &mdash; measures{" "}
        <strong>configured workload capacity</strong> against synthetic shift limits, not clinical staffing adequacy.
      </div>

      {viewMode === "chart" ? (
        <div
          style={{ width: "100%", height: 225 }}
          role="region"
          aria-label="Configured workload capacity bar chart"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={rows}
              margin={{ top: 8, right: 8, left: -12, bottom: 2 }}
              onClick={(state) => {
                if (barHandledRef.current) {
                  barHandledRef.current = false;
                  return;
                }
                const matched = rows.find((r) => r.shortName === state?.activeLabel);
                if (matched) onSelectStaffFilter(matched.unit_id);
              }}
            >
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="shortName"
                tick={{ fill: "var(--text-muted)", fontSize: 12 }}
                axisLine={{ stroke: "var(--border)" }}
                tickLine={false}
              />
              <YAxis
                domain={[0, 100]}
                unit="%"
                tick={{ fill: "var(--text-muted)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<StaffWorkloadTooltip />} cursor={{ fill: "var(--bg-subtle)" }} />
              <Legend wrapperStyle={{ fontSize: "0.76rem", paddingTop: 4 }} />
              <Bar
                dataKey="docPct"
                name="Doctors (%)"
                fill="var(--primary)"
                radius={[4, 4, 0, 0]}
                cursor="pointer"
                isAnimationActive={false}
                onClick={(entry) => {
                  barHandledRef.current = true;
                  window.setTimeout(() => { barHandledRef.current = false; }, 0);
                  const uid = (entry as { payload?: { unit_id?: string } } | null)?.payload?.unit_id;
                  if (uid) onSelectStaffFilter(uid, "doctor");
                }}
              />
              <Bar
                dataKey="nursePct"
                name="Nurses (%)"
                fill="var(--teal)"
                radius={[4, 4, 0, 0]}
                cursor="pointer"
                isAnimationActive={false}
                onClick={(entry) => {
                  barHandledRef.current = true;
                  window.setTimeout(() => { barHandledRef.current = false; }, 0);
                  const uid = (entry as { payload?: { unit_id?: string } } | null)?.payload?.unit_id;
                  if (uid) onSelectStaffFilter(uid, "nurse");
                }}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Unit</th>
                <th>Active Doctors</th>
                <th>Active Nurses</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.unit_id}>
                  <td><strong>{r.name}</strong></td>
                  <td className="num">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onSelectStaffFilter(r.unit_id, "doctor")}
                      title={`Filter active Doctors in ${r.name}`}
                    >
                      {r.docCurrent}/{r.docMax} ({r.docPct}%)
                    </button>
                  </td>
                  <td className="num">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onSelectStaffFilter(r.unit_id, "nurse")}
                      title={`Filter active Nurses in ${r.name}`}
                    >
                      {r.nurseCurrent}/{r.nurseMax} ({r.nursePct}%)
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="chart-summary-line">
        Active totals: Doctors {totalDocCur}/{totalDocMax} (
        {totalDocMax > 0 ? Math.round((totalDocCur / totalDocMax) * 1000) / 10 : 0}%) &middot; Nurses{" "}
        {totalRnCur}/{totalRnMax} (
        {totalRnMax > 0 ? Math.round((totalRnCur / totalRnMax) * 1000) / 10 : 0}%).
      </p>
      <div className="sr-only">
        {rows
          .map(
            (r) =>
              `${r.name}: active doctors configured workload capacity ${r.docCurrent} of ${r.docMax} (${r.docPct}%), active nurses ${r.nurseCurrent} of ${r.nurseMax} (${r.nursePct}%).`
          )
          .join(" ")}
      </div>
    </div>
  );
}

export function UnitOccupancyChart({ units }: { units: Unit[] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {units.map((u) => {
        const total = Math.max(1, u.total_beds);
        const occW = (u.occupied_beds / total) * 100;
        const cleanW = (u.cleaning_beds / total) * 100;
        const blockW = (u.blocked_beds / total) * 100;
        const availW = (u.available_beds / total) * 100;

        return (
          <div key={u.id}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: "0.84rem",
                marginBottom: 5,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <strong style={{ color: "var(--text-main)" }}>{u.name}</strong>
                {u.is_emergency && <span className="badge badge-critical">ED ({u.total_beds})</span>}
              </div>
              <span style={{ color: "var(--text-muted)", fontWeight: 600 }}>
                {u.occupancy_pct}% &middot; <strong style={{ color: "var(--success)" }}>{u.available_beds} free</strong> / {u.total_beds}
              </span>
            </div>
            <div
              style={{
                display: "flex",
                height: 10,
                borderRadius: 999,
                overflow: "hidden",
                background: "var(--bg-page)",
                border: "1px solid var(--border)",
              }}
              title={`${u.name}: ${u.occupied_beds} occupied, ${u.available_beds} available, ${u.cleaning_beds} cleaning, ${u.blocked_beds} blocked`}
            >
              <div style={{ width: `${occW}%`, background: "var(--occupied)" }} />
              <div style={{ width: `${cleanW}%`, background: "var(--warning)" }} />
              <div style={{ width: `${blockW}%`, background: "var(--critical)" }} />
              <div style={{ width: `${availW}%`, background: "var(--success)" }} />
            </div>
          </div>
        );
      })}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontSize: "0.75rem", color: "var(--text-muted)", marginTop: 2 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: "var(--occupied)" }} /> Occupied
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: "var(--success)" }} /> Available
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: "var(--warning)" }} /> Cleaning
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: "var(--critical)" }} /> Blocked
        </span>
      </div>
    </div>
  );
}

interface SurgeComparisonRow {
  unit_id: string;
  unit_name: string;
  shortName: string;
  total_beds: number;
  current_occupied: number;
  current_available: number;
  projected_new_placements: number;
  projected_occupied: number;
  projected_available: number;
  projected_unmet: number;
  current_occupancy_pct: number;
  projected_occupancy_pct: number;
}

function SurgeComparisonTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: { payload?: SurgeComparisonRow }[];
}) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const row = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-title">
        {row.unit_name} ({row.current_occupancy_pct}% &rarr; {row.projected_occupancy_pct}%)
      </div>
      <div className="chart-tooltip-row">
        <span style={{ color: "var(--success)", fontWeight: 600 }}>Available Beds Before</span>
        <strong className="num">{row.current_available}</strong>
      </div>
      <div className="chart-tooltip-row">
        <span style={{ color: "var(--teal)", fontWeight: 600 }}>Projected Placements</span>
        <strong className="num">{row.projected_new_placements}</strong>
      </div>
      <div className="chart-tooltip-row">
        <span style={{ color: "var(--critical)", fontWeight: 600 }}>Unmet Demand</span>
        <strong className="num">{row.projected_unmet}</strong>
      </div>
      <div
        className="chart-tooltip-row"
        style={{ marginTop: 4, paddingTop: 4, borderTop: "1px solid var(--border)" }}
      >
        <span style={{ color: "var(--text-muted)" }}>Projected Occupied / Total</span>
        <strong className="num">
          {row.projected_occupied}/{row.total_beds} ({row.projected_available} free)
        </strong>
      </div>
    </div>
  );
}

interface SurgeComparisonChartProps {
  simResult: SurgeSimulationResult | null;
  loading?: boolean;
  error?: string | null;
}

export function SurgeComparisonChart({
  simResult,
  loading = false,
  error = null,
}: SurgeComparisonChartProps) {
  const [viewMode, setViewMode] = useState<"chart" | "table">("chart");

  if (loading && !simResult) {
    return (
      <div>
        <div style={{ marginBottom: 10 }}>
          <StatusBadge tone="warning">Dry run - no live data changed</StatusBadge>
        </div>
        <StateNotice kind="loading" message="Running dry-run surge simulation..." />
      </div>
    );
  }

  if (error && !simResult) {
    return (
      <div>
        <div style={{ marginBottom: 10 }}>
          <StatusBadge tone="warning">Dry run - no live data changed</StatusBadge>
        </div>
        <StateNotice kind="error" title="Surge simulation failed" message={error} />
      </div>
    );
  }

  if (!simResult || simResult.unit_outcomes.length === 0) {
    return (
      <div>
        <div style={{ marginBottom: 10 }}>
          <StatusBadge tone="warning">Dry run - no live data changed</StatusBadge>
        </div>
        <StateNotice
          kind="empty"
          title="No surge projection in this session"
          message="Run a surge simulation to compare current capacity with simulated demand"
        />
      </div>
    );
  }

  const rows: SurgeComparisonRow[] = simResult.unit_outcomes.map((uo) => ({
    unit_id: uo.unit_id,
    unit_name: uo.unit_name,
    shortName: SHORT_UNIT_LABELS[uo.unit_id] || uo.unit_id,
    total_beds: uo.total_beds,
    current_occupied: uo.current_occupied,
    current_available: uo.current_available,
    projected_new_placements: uo.projected_new_placements,
    projected_occupied: uo.projected_occupied,
    projected_available: uo.projected_available,
    projected_unmet: uo.projected_unmet,
    current_occupancy_pct: uo.current_occupancy_pct,
    projected_occupancy_pct: uo.projected_occupancy_pct,
  }));

  return (
    <div>
      {error && (
        <div style={{ marginBottom: 10 }}>
          <StateNotice kind="error" title="Latest simulation attempt failed" message={error} />
        </div>
      )}

      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 10,
          marginBottom: 10,
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: "0.86rem", fontWeight: 700, color: "var(--text-main)" }}>
            Available Capacity vs. Simulated Surge Demand
          </h3>
          <p style={{ margin: "2px 0 0", fontSize: "0.76rem", color: "var(--text-muted)" }}>
            Compares available beds before the surge against projected placements and unmet demand per unit.
          </p>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <StatusBadge tone="warning">Dry run - no live data changed</StatusBadge>
          <div className="tabs-bar" role="tablist" aria-label="Surge comparison view mode">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "chart"}
              className={`tab-pill ${viewMode === "chart" ? "active" : ""}`}
              onClick={() => setViewMode("chart")}
            >
              Chart
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "table"}
              className={`tab-pill ${viewMode === "table" ? "active" : ""}`}
              onClick={() => setViewMode("table")}
            >
              Table
            </button>
          </div>
        </div>
      </div>

      {viewMode === "chart" ? (
        <div
          style={{ width: "100%", height: 255 }}
          role="region"
          aria-label="Current capacity versus simulated demand bar chart"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 8, right: 8, left: -16, bottom: 2 }}>
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="shortName"
                tick={{ fill: "var(--text-muted)", fontSize: 12 }}
                axisLine={{ stroke: "var(--border)" }}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fill: "var(--text-muted)", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<SurgeComparisonTooltip />} cursor={{ fill: "var(--bg-subtle)" }} />
              <Legend wrapperStyle={{ fontSize: "0.76rem", paddingTop: 4 }} />
              <Bar
                dataKey="current_available"
                name="Available Beds Before"
                fill="var(--success)"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
              <Bar
                dataKey="projected_new_placements"
                name="Projected Placements"
                stackId="demand"
                fill="var(--teal)"
                isAnimationActive={false}
              />
              <Bar
                dataKey="projected_unmet"
                name="Unmet Demand"
                stackId="demand"
                fill="var(--critical)"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Unit</th>
                <th>Available Before</th>
                <th>Projected Placements</th>
                <th>Unmet Demand</th>
                <th>Occupancy (Live &rarr; Dry Run)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.unit_id}>
                  <td><strong>{r.unit_name}</strong></td>
                  <td className="num">{r.current_available} / {r.total_beds}</td>
                  <td className="num">{r.projected_new_placements}</td>
                  <td className="num">
                    <StatusBadge tone={r.projected_unmet > 0 ? "critical" : "success"}>
                      {r.projected_unmet}
                    </StatusBadge>
                  </td>
                  <td className="num">
                    {r.current_occupancy_pct}% &rarr; <strong>{r.projected_occupancy_pct}%</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="chart-summary-line">
        Dry-run (+{simResult.additional_patients_requested} synthetic arrivals, {simResult.optimizer_mode}):{" "}
        {simResult.projected_placements_count} placed, {simResult.unmet_demand_count} unmet out of{" "}
        {simResult.total_waiting_considered} evaluated; overall occupancy{" "}
        {simResult.overall_current_occupancy_pct}% &rarr; {simResult.overall_projected_occupancy_pct}%.
      </p>
      <div className="sr-only">
        {rows
          .map(
            (r) =>
              `${r.unit_name}: ${r.current_available} available beds before, ${r.projected_new_placements} projected placements, ${r.projected_unmet} unmet demand.`
          )
          .join(" ")}
      </div>
    </div>
  );
}
