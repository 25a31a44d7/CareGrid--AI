import { CheckCircle2, Eye, XCircle } from "lucide-react";
import type { Proposal } from "../types";
import { formatUtcTimestamp } from "../utils/proposalDetails";

interface ProposalCardProps {
  proposal: Proposal;
  busy: string | null;
  canDecide?: boolean;
  onApprove: (proposal: Proposal) => void;
  onReject: (proposal: Proposal) => void;
  onViewDetails: (proposal: Proposal) => void;
}

export function ProposalCard({
  proposal,
  busy,
  canDecide = true,
  onApprove,
  onReject,
  onViewDetails,
}: ProposalCardProps) {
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
      : `Barrier ${proposal.barrier_id} queued for operational clearance review`;

  const isApprovingThis = busy === `approve-${proposal.id}`;
  const isRejectingThis = busy === `reject-${proposal.id}`;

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
          <span className="badge num" title="Unique persisted proposal identifier">
            {proposal.id}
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

      {proposal.status !== "pending" && (
        <div
          style={{
            marginBottom: 10,
            padding: "8px 10px",
            borderRadius: 6,
            background: "var(--bg-subtle)",
            border: "1px solid var(--border)",
            fontSize: "0.76rem",
            color: "var(--text-secondary)",
            display: "grid",
            gap: 3,
          }}
        >
          <div>
            <strong>Decision:</strong> {proposal.status.toUpperCase()} &middot;{" "}
            <span className="num">{formatUtcTimestamp(proposal.decided_at)}</span>
          </div>
          <div>
            <strong>Reviewer Role:</strong>{" "}
            {proposal.reviewer_role
              ? `${proposal.reviewer_role} (${proposal.decided_by || "Operator"})`
              : proposal.decided_by || "Authorized Operator"}
          </div>
          {(proposal.audit_event_id || proposal.audit_summary || proposal.decision_note) && (
            <div>
              <strong>Audit:</strong>{" "}
              {proposal.audit_event_id ? `#${proposal.audit_event_id} · ` : ""}
              {proposal.audit_summary || proposal.decision_note}
            </div>
          )}
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {proposal.status === "pending" && (
          <>
            <button
              type="button"
              className="btn btn-sm btn-approve"
              disabled={busy !== null || !canDecide}
              onClick={() => onApprove(proposal)}
              title={
                canDecide
                  ? "Confirm approval and apply changes after rechecking constraints"
                  : "Requires APPROVER or ADMIN authentication"
              }
            >
              <CheckCircle2 size={14} /> {isApprovingThis ? "Approving..." : "Approve"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-reject"
              disabled={busy !== null || !canDecide}
              onClick={() => onReject(proposal)}
              title={
                canDecide
                  ? "Reject proposal without modifying live hospital records"
                  : "Requires APPROVER or ADMIN authentication"
              }
            >
              <XCircle size={14} /> {isRejectingThis ? "Rejecting..." : "Reject"}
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
      {proposal.status === "pending" && !canDecide && (
        <div className="inline-disabled-reason">
          Log in as Approver or Admin to decide
        </div>
      )}
    </div>
  );
}
