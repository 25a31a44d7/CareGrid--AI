import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, RotateCcw, X, XCircle } from "lucide-react";

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  variant: "approve" | "reject" | "reset";
  confirmLabel: string;
  busy?: boolean;
  details?: { label: string; value: string }[];
  noteLabel?: string;
  onConfirm: (note?: string) => void;
  onCancel: () => void;
  extra?: ReactNode;
}

export function ConfirmModal({
  open,
  title,
  description,
  variant,
  confirmLabel,
  busy = false,
  details,
  noteLabel,
  onConfirm,
  onCancel,
  extra,
}: ConfirmModalProps) {
  const [note, setNote] = useState("");
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const noteInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      if (noteLabel && noteInputRef.current) {
        noteInputRef.current.focus();
      } else {
        closeBtnRef.current?.focus();
      }
    }, 10);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        setNote("");
        onCancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKey);
    };
  }, [busy, noteLabel, onCancel, open]);

  if (!open) return null;

  const icon =
    variant === "approve" ? (
      <CheckCircle2 size={18} color="var(--success)" />
    ) : variant === "reject" ? (
      <XCircle size={18} color="var(--critical)" />
    ) : (
      <RotateCcw size={18} color="var(--warning)" />
    );

  const btnClass =
    variant === "approve"
      ? "btn btn-approve"
      : variant === "reject"
      ? "btn btn-danger"
      : "btn btn-navy";

  const handleConfirm = () => {
    const clean = note.trim() || undefined;
    setNote("");
    onConfirm(clean);
  };

  const handleClose = () => {
    setNote("");
    onCancel();
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirm-modal-title">
      <div className="modal-card">
        <div className="card-header" style={{ marginBottom: 8 }}>
          <h3 id="confirm-modal-title" className="card-title">
            {icon} {title}
          </h3>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={handleClose}
            aria-label="Close confirmation dialog"
          >
            <X size={14} />
          </button>
        </div>

        <p style={{ margin: "0 0 12px", fontSize: "0.86rem", color: "var(--text-muted)" }}>{description}</p>

        {details && details.length > 0 && (
          <div
            style={{
              background: "var(--bg-subtle)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "10px 12px",
              marginBottom: 12,
              display: "flex",
              flexDirection: "column",
              gap: 6,
              fontSize: "0.84rem",
            }}
          >
            {details.map((row) => (
              <div key={row.label} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                <span style={{ color: "var(--text-muted)" }}>{row.label}</span>
                <strong style={{ color: "var(--text-main)", textAlign: "right" }}>{row.value}</strong>
              </div>
            ))}
          </div>
        )}

        {variant === "approve" && (
          <div className="alert-row alert-info" style={{ marginBottom: 12, fontSize: "0.8rem" }}>
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>Hard constraints will be rechecked atomically against live records before applying.</span>
          </div>
        )}

        {extra}

        {noteLabel && (
          <div style={{ marginBottom: 14 }}>
            <label htmlFor="confirm-note-input" style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, marginBottom: 4 }}>
              {noteLabel}
            </label>
            <input
              ref={noteInputRef}
              id="confirm-note-input"
              className="input"
              style={{ width: "100%" }}
              placeholder="Optional note for audit trail..."
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={250}
            />
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button type="button" className="btn btn-sm" onClick={handleClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={`btn btn-sm ${btnClass}`} onClick={handleConfirm} disabled={busy}>
            {busy ? "Processing..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
