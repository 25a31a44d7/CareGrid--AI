import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Activity, ArrowRight, BedDouble, Search, Users, X } from "lucide-react";
import { useCareGrid } from "../context/CareGridContext";
import { StateNotice, StatusBadge } from "./ui";

interface GlobalQuickSearchProps {
  open: boolean;
  onClose: () => void;
}

export function GlobalQuickSearch({ open, onClose }: GlobalQuickSearchProps) {
  const { data } = useCareGrid();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose, open]);

  const trimmed = query.trim().toLowerCase();

  const matches = useMemo(() => {
    if (!data || !trimmed) {
      return { patients: [], beds: [], staff: [], total: 0 };
    }
    const patients = data.patients.filter((p) =>
      `${p.id} ${p.synthetic_code} ${p.target_unit} ${p.status} ${p.assigned_bed_id || ""} ${p.arrival_type}`
        .toLowerCase()
        .includes(trimmed)
    );
    const beds = data.beds.filter((b) =>
      `${b.id} ${b.label} ${b.unit_id} ${b.status} ${b.patient_code || ""} ${b.notes || ""}`
        .toLowerCase()
        .includes(trimmed)
    );
    const staff = data.staff.filter((s) =>
      `${s.id} ${s.synthetic_name} ${s.unit_id} ${s.role} ${s.shift_label}`
        .toLowerCase()
        .includes(trimmed)
    );
    return {
      patients,
      beds,
      staff,
      total: patients.length + beds.length + staff.length,
    };
  }, [data, trimmed]);

  if (!open) return null;

  const goTo = (url: string) => {
    navigate(url);
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-search-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-card" style={{ maxWidth: 620 }}>
        <div className="card-header" style={{ marginBottom: 10 }}>
          <h3 id="quick-search-title" className="card-title">
            <Search size={17} color="var(--teal)" /> Global Operational Quick Search
          </h3>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close quick search">
            <X size={14} />
          </button>
        </div>

        <div style={{ position: "relative", marginBottom: 14 }}>
          <Search size={15} style={{ position: "absolute", left: 11, top: 11, color: "var(--text-muted)" }} />
          <input
            ref={inputRef}
            className="input"
            style={{ width: "100%", paddingLeft: 34, paddingRight: query ? 34 : 12 }}
            placeholder="Search partial ID, unit, or name (e.g. SYN-PT-10, ICU-05, DOC)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Global operational search input"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search query"
              style={{
                position: "absolute",
                right: 8,
                top: 8,
                background: "transparent",
                border: "none",
                cursor: "pointer",
                color: "var(--text-muted)",
              }}
            >
              <X size={15} />
            </button>
          )}
        </div>

        {!data ? (
          <StateNotice kind="loading" message="Operational records are still loading..." />
        ) : !trimmed ? (
          <StateNotice
            kind="empty"
            title="Search synthetic hospital records"
            message="Enter a partial patient code, bed ID, or clinician ID/name to jump directly to the corresponding operational page and highlight the record."
          />
        ) : matches.total === 0 ? (
          <StateNotice
            kind="empty"
            title="No matching operational records"
            message={`No synthetic patients, beds, or staff members match "${query.trim()}". Try a partial ID like "SYN-PT", "ICU", or "RN".`}
            action={
              <button type="button" className="btn btn-sm" onClick={() => setQuery("")}>
                Clear Query
              </button>
            }
          />
        ) : (
          <div className="quick-search-list">
            {matches.patients.length > 0 && (
              <div>
                <div className="quick-search-group-title">
                  Patients ({matches.patients.length})
                </div>
                <div className="stack" style={{ gap: 6 }}>
                  {matches.patients.slice(0, 6).map((pt) => (
                    <button
                      key={pt.id}
                      type="button"
                      className="quick-search-item"
                      onClick={() =>
                        goTo(`/patient-flow?unit=${encodeURIComponent(pt.target_unit)}&highlight=${encodeURIComponent(pt.id)}`)
                      }
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <Activity size={14} color="var(--teal)" />
                        <strong>{pt.synthetic_code}</strong>
                        <StatusBadge tone={pt.status === "admitted" ? "success" : "warning"}>
                          {pt.status}
                        </StatusBadge>
                        <StatusBadge tone="navy">{pt.target_unit}</StatusBadge>
                        <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                          Tier {pt.acuity_level} &bull; {pt.wait_minutes} min wait
                        </span>
                      </div>
                      <ArrowRight size={14} color="var(--text-muted)" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {matches.beds.length > 0 && (
              <div>
                <div className="quick-search-group-title">
                  Beds ({matches.beds.length})
                </div>
                <div className="stack" style={{ gap: 6 }}>
                  {matches.beds.slice(0, 6).map((bed) => (
                    <button
                      key={bed.id}
                      type="button"
                      className="quick-search-item"
                      onClick={() =>
                        goTo(`/bed-management?unit=${encodeURIComponent(bed.unit_id)}&highlight=${encodeURIComponent(bed.id)}`)
                      }
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <BedDouble size={14} color="var(--primary)" />
                        <strong>{bed.id}</strong>
                        <StatusBadge
                          tone={
                            bed.status === "available"
                              ? "success"
                              : bed.status === "occupied"
                              ? "occupied"
                              : bed.status === "cleaning"
                              ? "warning"
                              : "critical"
                          }
                        >
                          {bed.status}
                        </StatusBadge>
                        <StatusBadge tone="teal">{bed.unit_id}</StatusBadge>
                        {bed.patient_code && (
                          <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                            Occupant: {bed.patient_code}
                          </span>
                        )}
                      </div>
                      <ArrowRight size={14} color="var(--text-muted)" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {matches.staff.length > 0 && (
              <div>
                <div className="quick-search-group-title">
                  Staff ({matches.staff.length})
                </div>
                <div className="stack" style={{ gap: 6 }}>
                  {matches.staff.slice(0, 6).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      className="quick-search-item"
                      onClick={() =>
                        goTo(`/staff-management?role=${encodeURIComponent(st.role)}&highlight=${encodeURIComponent(st.id)}`)
                      }
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <Users size={14} color="var(--teal)" />
                        <strong>{st.synthetic_name}</strong>
                        <code style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>{st.id}</code>
                        <StatusBadge tone={st.active ? "success" : "critical"}>
                          {st.active ? "Active" : "Off-Shift"}
                        </StatusBadge>
                        <StatusBadge tone="navy">{st.unit_id}</StatusBadge>
                        <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                          Load {st.current_load}/{st.max_load}
                        </span>
                      </div>
                      <ArrowRight size={14} color="var(--text-muted)" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
