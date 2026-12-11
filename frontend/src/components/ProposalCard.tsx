import { CheckCircle2, Eye, XCircle } from "lucide-react";
import type { Proposal } from "../types";

interface ProposalCardProps {
  proposal: Proposal;
  busy: string | null;
  onApprove: (proposal: Proposal) => void;
  onReject: (proposal: Proposal) => void;
  onViewDetails: (proposal: Proposal) => void;
}

export function ProposalCard({ proposal, busy, onApprove, onReject, onViewDetails }: ProposalCardProps) {
  const statusBadge =
    proposal.status === "pending"
      ? "badge-warning"
      : proposal.status === "approved"
      ? "badge-success"
      : proposal.status === "rejected"
      ? "badge-critical"
      : "badge";

  const shortReason =
    proposal.proposal_type === "placement"
      ? `Matched by priority & wait time in ${proposal.target_unit}`
      : `Barrier ${proposal.barrier_id} cleared for operator review`;

  return (
    <div className={`proposal-card proposal-${proposal.status}`}>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 6,
          marginBottom: 6,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span className="badge badge-navy">
            {proposal.proposal_type === "placement" ? "Placement" : "Discharge"}
          </span>
          <strong style={{ fontSize: "0.84rem", color: "var(--text-main)" }}>
            {proposal.proposal_type === "placement" ? proposal.patient_code : proposal.barrier_id}
          </strong>
          <span className={`badge ${statusBadge}`}>{proposal.status.toUpperCase()}</span>
        </div>
        <span className="badge badge-teal">{proposal.target_unit}</span>
      </div>

      <div style={{ fontSize: "0.86rem", fontWeight: 600, color: "var(--text-main)", marginBottom: 3 }}>
        {proposal.proposal_type === "placement" ? (
          <>
            Bed {proposal.bed_id} &middot; {proposal.doctor_name} &amp; {proposal.nurse_name}
          </>
        ) : (
          <>
            Free Bed {proposal.bed_id} ({proposal.patient_code})
          </>
        )}
      </div>

      <div style={{ fontSize: "0.8rem", color: "var(--text-muted)", marginBottom: 10 }}>
        {shortReason}
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {proposal.status === "pending" && (
          <>
            <button
              type="button"
              className="btn btn-sm btn-approve"
              disabled={busy !== null}
              onClick={() => onApprove(proposal)}
              title="Confirm approval and apply changes after rechecking constraints"
            >
              <CheckCircle2 size={14} /> Approve
            </button>
            <button
              type="button"
              className="btn btn-sm btn-reject"
              disabled={busy !== null}
              onClick={() => onReject(proposal)}
              title="Reject proposal without modifying live hospital records"
            >
              <XCircle size={14} /> Reject
            </button>
          </>
        )}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => onViewDetails(proposal)}
          title="Inspect proposal rationale and passed constraint checks"
        >
          <Eye size={14} /> View Details
        </button>
      </div>
    </div>
  );
}
