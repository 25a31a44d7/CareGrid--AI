import { useEffect, useState } from "react";
import { UserCheck, X } from "lucide-react";
import { useCareGrid } from "../context/CareGridContext";

const PRESET_ROLES = [
  "Shift Operations Lead",
  "Hospital Bed Director",
  "ED Flow Coordinator",
  "Charge Nurse Lead",
];

export function OperatorModal() {
  const { operatorName, operatorModalOpen, setOperatorName, setOperatorModalOpen } = useCareGrid();
  const [draft, setDraft] = useState(operatorName);

  useEffect(() => {
    if (!operatorModalOpen) return;
    setDraft(operatorName);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOperatorModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [operatorModalOpen, operatorName, setOperatorModalOpen]);

  if (!operatorModalOpen) {
    return null;
  }

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!cleaned) return;
    setOperatorName(cleaned);
    setOperatorModalOpen(false);
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="operator-modal-title">
      <div className="modal-card">
        <div className="card-header" style={{ marginBottom: 10 }}>
          <h3 id="operator-modal-title" className="card-title">
            <UserCheck size={17} color="var(--teal)" /> Operator Identity
          </h3>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setOperatorModalOpen(false)}
            aria-label="Close operator dialog"
          >
            <X size={14} />
          </button>
        </div>
        <p style={{ fontSize: "0.83rem", color: "var(--text-secondary)", marginTop: 0 }}>
          Recorded on all approvals, rejections, simulations, and resets in the audit log.
        </p>

        <form onSubmit={handleSave} className="stack" style={{ gap: 12 }}>
          <div>
            <label
              htmlFor="operator-name-input"
              style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, marginBottom: 5 }}
            >
              Operator Name
            </label>
            <input
              id="operator-name-input"
              className="input"
              style={{ width: "100%" }}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={80}
              required
            />
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {PRESET_ROLES.map((role) => (
              <button
                key={role}
                type="button"
                className={`btn btn-sm ${draft === role ? "btn-primary" : ""}`}
                onClick={() => setDraft(role)}
              >
                {role}
              </button>
            ))}
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={() => setOperatorModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-sm btn-primary">
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
