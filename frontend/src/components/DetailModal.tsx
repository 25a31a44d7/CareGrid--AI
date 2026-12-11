import { X } from "lucide-react";

interface DetailRow {
  label: string;
  value: string;
}

interface DetailModalProps {
  open: boolean;
  title: string;
  badge?: string;
  rows: DetailRow[];
  tags?: string[];
  note?: string;
  onClose: () => void;
}

export function DetailModal({ open, title, badge, rows, tags, note, onClose }: DetailModalProps) {
  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="detail-modal-title">
      <div className="modal-card">
        <div className="card-header" style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <h3 id="detail-modal-title" className="card-title">{title}</h3>
            {badge && <span className="badge badge-navy">{badge}</span>}
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close details dialog">
            <X size={14} />
          </button>
        </div>

        <div
          style={{
            background: "var(--bg-subtle)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: "10px 12px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            fontSize: "0.84rem",
          }}
        >
          {rows.map((r) => (
            <div key={r.label} style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
              <span style={{ color: "var(--text-muted)" }}>{r.label}</span>
              <strong style={{ color: "var(--text-main)", textAlign: "right" }}>{r.value}</strong>
            </div>
          ))}
        </div>

        {note && (
          <div style={{ marginTop: 12, fontSize: "0.83rem", color: "var(--text-muted)" }}>
            <strong style={{ color: "var(--text-main)" }}>Operational Note:</strong> {note}
          </div>
        )}

        {tags && tags.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginTop: 12 }}>
            {tags.map((t) => (
              <span key={t} className="badge badge-success">{t}</span>
            ))}
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
          <button type="button" className="btn btn-sm btn-navy" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
