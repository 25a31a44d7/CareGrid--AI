import type { ProjectedUnitOutcome, Unit } from "../types";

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

export function SurgeComparisonChart({ outcomes }: { outcomes: ProjectedUnitOutcome[] }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {outcomes.map((uo) => (
        <div key={uo.unit_id}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: "0.83rem",
              marginBottom: 4,
            }}
          >
            <strong style={{ color: "var(--text-main)" }}>{uo.unit_name}</strong>
            <span style={{ color: "var(--text-muted)", fontWeight: 600 }}>
              {uo.current_occupancy_pct}% &rarr;{" "}
              <strong style={{ color: uo.projected_unmet > 0 ? "var(--critical)" : "var(--teal)" }}>
                {uo.projected_occupancy_pct}%
              </strong>
              {uo.projected_unmet > 0 ? ` (${uo.projected_unmet} unmet)` : ""}
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <div className="progress-track" style={{ height: 7 }} title={`Live: ${uo.current_occupancy_pct}%`}>
              <div className="progress-fill" style={{ width: `${uo.current_occupancy_pct}%`, background: "var(--primary)" }} />
            </div>
            <div className="progress-track" style={{ height: 7 }} title={`Projected (Dry Run): ${uo.projected_occupancy_pct}%`}>
              <div
                className="progress-fill"
                style={{
                  width: `${Math.min(100, uo.projected_occupancy_pct)}%`,
                  background: uo.projected_unmet > 0 ? "var(--critical)" : "var(--teal)",
                }}
              />
            </div>
          </div>
        </div>
      ))}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontSize: "0.75rem", color: "var(--text-muted)", marginTop: 2 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: "var(--primary)" }} /> Current Live
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: "var(--teal)" }} /> Projected (Dry Run)
        </span>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
          <span style={{ width: 9, height: 9, borderRadius: 2, background: "var(--critical)" }} /> Saturated / Unmet
        </span>
      </div>
    </div>
  );
}
