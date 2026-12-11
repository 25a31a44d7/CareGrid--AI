import { useState } from "react";
import { ClipboardCheck, Sparkles } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { ConfirmModal } from "../components/ConfirmModal";
import { DetailModal } from "../components/DetailModal";
import { ProposalCard } from "../components/ProposalCard";
import { useCareGrid } from "../context/CareGridContext";
import type { DischargeBarrier, Proposal } from "../types";

export function DischargeManagementPage() {
  const {
    data,
    busy,
    approveProposal,
    rejectProposal,
    generateProposals,
  } = useCareGrid();

  const [reviewingBarrierId, setReviewingBarrierId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    kind: "approve" | "reject";
    proposal: Proposal;
  } | null>(null);
  const [detailProposal, setDetailProposal] = useState<Proposal | null>(null);
  const [reviewProposal, setReviewProposal] = useState<Proposal | null>(null);

  if (!data) {
    return (
      <CommandLayout title="Discharge Management">
        <div className="card">Loading discharge barriers...</div>
      </CommandLayout>
    );
  }

  const dischargeProposals = data.proposals.filter((p) => p.proposal_type === "discharge_clearance");
  const pendingDischarge = dischargeProposals.filter((p) => p.status === "pending");
  const reviewedDischarge = dischargeProposals.filter((p) => p.status !== "pending");

  const handleReviewBarrier = async (barrier: DischargeBarrier) => {
    const existing = pendingDischarge.find((p) => p.barrier_id === barrier.id);
    if (existing) {
      setReviewProposal(existing);
      return;
    }
    setReviewingBarrierId(barrier.id);
    try {
      const updated = await generateProposals();
      const created = updated?.proposals.find(
        (p) => p.proposal_type === "discharge_clearance" && p.barrier_id === barrier.id && p.status === "pending"
      );
      if (created) {
        setReviewProposal(created);
      }
    } finally {
      setReviewingBarrierId(null);
    }
  };

  const handleConfirmDecision = async (note?: string) => {
    if (!confirmAction) return;
    if (confirmAction.kind === "approve") {
      await approveProposal(confirmAction.proposal.id, note);
    } else {
      await rejectProposal(confirmAction.proposal.id, note);
    }
    setConfirmAction(null);
    setReviewProposal(null);
  };

  return (
    <CommandLayout title="Discharge Management">
      <div className="page-subbar">
        <p className="page-oneliner">
          Track occupied-bed discharge barriers and review human clearance proposals to release capacity.
        </p>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy !== null}
            onClick={() => void generateProposals()}
            title="Prepare reviewable clearance proposals for ready barriers"
          >
            <Sparkles size={14} /> {busy === "generate" ? "Generating..." : "Queue Ready Discharges"}
          </button>
        </div>
      </div>

      <div className="grid-2-main">
        {/* Discharge Barriers Table */}
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <ClipboardCheck size={16} color="var(--teal)" /> Discharge Barriers ({data.discharge_barriers.length})
            </h2>
          </div>

          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Barrier ID</th>
                  <th>Bed ID</th>
                  <th>Unit</th>
                  <th>Barrier Description</th>
                  <th>Status</th>
                  <th>Review</th>
                </tr>
              </thead>
              <tbody>
                {data.discharge_barriers.map((db) => {
                  const isReady = db.status === "ready_for_review";
                  const statusLabel =
                    isReady ? "Pending Review" : db.status === "resolved" ? "Resolved" : "Active";
                  const statusBadge =
                    isReady ? "badge-warning" : db.status === "resolved" ? "badge-success" : "badge-navy";

                  return (
                    <tr key={db.id}>
                      <td><strong>{db.id}</strong></td>
                      <td><strong>{db.bed_id}</strong></td>
                      <td><span className="badge badge-teal">{db.unit_id}</span></td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{db.barrier_type}</div>
                        <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>{db.summary}</div>
                      </td>
                      <td><span className={`badge ${statusBadge}`}>{statusLabel}</span></td>
                      <td>
                        {isReady ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            disabled={busy !== null || reviewingBarrierId !== null}
                            onClick={() => void handleReviewBarrier(db)}
                            title="Open discharge clearance review (human approval required to free bed)"
                          >
                            {reviewingBarrierId === db.id ? "Loading..." : "Review"}
                          </button>
                        ) : (
                          <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                            {db.status === "resolved" ? "Completed" : "Not Ready"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Discharge Approval Queue */}
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">Discharge Approval Queue</h2>
            <span className={`badge ${pendingDischarge.length > 0 ? "badge-warning" : "badge-success"}`}>
              {pendingDischarge.length} Pending
            </span>
          </div>

          {pendingDischarge.length === 0 ? (
            <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.85rem" }}>
              No pending discharge clearance proposals. Click <strong>Review</strong> on any barrier marked Pending
              Review.
            </p>
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {pendingDischarge.map((pr) => (
                <ProposalCard
                  key={pr.id}
                  proposal={pr}
                  busy={busy}
                  onApprove={(prop) => setConfirmAction({ kind: "approve", proposal: prop })}
                  onReject={(prop) => setConfirmAction({ kind: "reject", proposal: prop })}
                  onViewDetails={(prop) => setDetailProposal(prop)}
                />
              ))}
            </div>
          )}

          {reviewedDischarge.length > 0 && (
            <div style={{ marginTop: 16 }}>
              <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "var(--text-muted)", marginBottom: 8 }}>
                DECISION HISTORY ({reviewedDischarge.length})
              </div>
              <div className="stack" style={{ gap: 8 }}>
                {reviewedDischarge.map((pr) => (
                  <ProposalCard
                    key={pr.id}
                    proposal={pr}
                    busy={busy}
                    onApprove={(prop) => setConfirmAction({ kind: "approve", proposal: prop })}
                    onReject={(prop) => setConfirmAction({ kind: "reject", proposal: prop })}
                    onViewDetails={(prop) => setDetailProposal(prop)}
                  />
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Review Modal opened when clicking Review on a table barrier row */}
      {reviewProposal && !confirmAction && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="review-barrier-title">
          <div className="modal-card">
            <div className="card-header" style={{ marginBottom: 10 }}>
              <h3 id="review-barrier-title" className="card-title">
                Review Discharge Clearance ({reviewProposal.barrier_id})
              </h3>
              <button type="button" className="btn btn-sm" onClick={() => setReviewProposal(null)}>
                Close
              </button>
            </div>
            <ProposalCard
              proposal={reviewProposal}
              busy={busy}
              onApprove={(prop) => setConfirmAction({ kind: "approve", proposal: prop })}
              onReject={(prop) => setConfirmAction({ kind: "reject", proposal: prop })}
              onViewDetails={(prop) => {
                setReviewProposal(null);
                setDetailProposal(prop);
              }}
            />
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmAction !== null}
        variant={confirmAction?.kind || "approve"}
        busy={busy !== null}
        title={confirmAction?.kind === "approve" ? "Approve Discharge Clearance" : "Reject Discharge Clearance"}
        description={
          confirmAction?.kind === "approve"
            ? "Approving resolves the barrier and returns the occupied bed to the available pool."
            : "Rejecting logs your decision without altering the barrier or occupied bed."
        }
        confirmLabel={confirmAction?.kind === "approve" ? "Confirm & Clear Bed" : "Confirm Rejection"}
        noteLabel="Operator Decision Note"
        details={
          confirmAction
            ? [
                { label: "Proposal ID", value: confirmAction.proposal.id },
                { label: "Barrier ID", value: confirmAction.proposal.barrier_id || "—" },
                { label: "Bed", value: `${confirmAction.proposal.bed_id} (${confirmAction.proposal.target_unit})` },
                { label: "Occupant", value: confirmAction.proposal.patient_code || "—" },
              ]
            : undefined
        }
        onConfirm={(note) => void handleConfirmDecision(note)}
        onCancel={() => setConfirmAction(null)}
      />

      <DetailModal
        open={detailProposal !== null}
        title={detailProposal ? `Discharge Proposal ${detailProposal.id}` : "Details"}
        badge={detailProposal?.status.toUpperCase()}
        rows={
          detailProposal
            ? [
                { label: "Barrier ID", value: detailProposal.barrier_id || "—" },
                { label: "Bed", value: `${detailProposal.bed_id} (${detailProposal.target_unit})` },
                { label: "Occupant", value: detailProposal.patient_code || "—" },
                { label: "Source", value: detailProposal.agent_source },
                { label: "Created", value: detailProposal.created_at },
              ]
            : []
        }
        note={detailProposal?.rationale}
        tags={detailProposal?.constraints_checked}
        onClose={() => setDetailProposal(null)}
      />
    </CommandLayout>
  );
}
