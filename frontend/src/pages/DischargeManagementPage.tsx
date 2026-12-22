import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ClipboardCheck, Info, Lock, Search, Sparkles, X } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { ConfirmModal } from "../components/ConfirmModal";
import { DetailModal } from "../components/DetailModal";
import { ProposalCard } from "../components/ProposalCard";
import { SectionCard, StateNotice, StatusBadge } from "../components/ui";
import { useCareGrid } from "../context/CareGridContext";
import type { DischargeBarrier, Proposal, QueueReadyDischargesResponse } from "../types";
import { getCoordinatorActionDisabledReason } from "../utils/operationFeedback";
import { buildProposalConfirmDetails, buildProposalDetailRows } from "../utils/proposalDetails";

export function DischargeManagementPage() {
  const {
    data,
    currentUser,
    busy,
    canAnalyzeOrGenerate,
    canApproveOrReject,
    approveProposal,
    rejectProposal,
    queueReadyDischarges,
  } = useCareGrid();

  const [searchParams, setSearchParams] = useSearchParams();
  const [reviewingBarrierId, setReviewingBarrierId] = useState<string | null>(null);
  const [queueReport, setQueueReport] = useState<QueueReadyDischargesResponse | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    kind: "approve" | "reject";
    proposal: Proposal;
  } | null>(null);
  const [detailProposal, setDetailProposal] = useState<Proposal | null>(null);
  const [reviewProposal, setReviewProposal] = useState<Proposal | null>(null);

  const unitFilter = searchParams.get("unit") || "ALL";
  const statusFilter = searchParams.get("status") || "ALL";
  const searchTerm = searchParams.get("q") || "";
  const highlightedBarrierId = searchParams.get("highlight") || "";
  const disabledReason = getCoordinatorActionDisabledReason(canAnalyzeOrGenerate);

  useEffect(() => {
    setQueueReport(null);
  }, [currentUser?.role]);

  useEffect(() => {
    if (!highlightedBarrierId) return;
    const el = document.getElementById(`barrier-row-${highlightedBarrierId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [highlightedBarrierId]);

  useEffect(() => {
    if (!reviewProposal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setReviewProposal(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [reviewProposal]);

  const updateParams = (
    updates: Record<string, string | null>,
    options?: { replace?: boolean }
  ) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(updates)) {
      if (!v || v === "ALL") {
        next.delete(k);
      } else {
        next.set(k, v);
      }
    }
    setSearchParams(next, { replace: options?.replace ?? false });
  };

  const filteredBarriers = useMemo(() => {
    if (!data) return [];
    const qLower = searchTerm.trim().toLowerCase();
    return data.discharge_barriers.filter((b) => {
      if (unitFilter !== "ALL" && b.unit_id !== unitFilter) return false;
      if (statusFilter !== "ALL" && b.status !== statusFilter) return false;
      if (
        qLower &&
        !`${b.id} ${b.bed_id} ${b.unit_id} ${b.patient_code} ${b.barrier_type} ${b.summary}`
          .toLowerCase()
          .includes(qLower)
      ) {
        return false;
      }
      return true;
    });
  }, [data, searchTerm, statusFilter, unitFilter]);

  if (!data) {
    return (
      <CommandLayout title="Discharge Management">
        <div className="card">
          <StateNotice kind="loading" message="Loading discharge barriers..." />
        </div>
      </CommandLayout>
    );
  }

  const hasFilters = unitFilter !== "ALL" || statusFilter !== "ALL" || searchTerm.trim() !== "";
  const clearFilters = () => updateParams({ unit: null, status: null, q: null, highlight: null });

  const dischargeProposals = data.proposals.filter((p) => p.proposal_type === "discharge_clearance");
  const pendingDischarge = dischargeProposals.filter((p) => p.status === "pending");
  const reviewedDischarge = dischargeProposals.filter((p) => p.status !== "pending");
  const confirmProps = confirmAction
    ? buildProposalConfirmDetails(confirmAction.kind, confirmAction.proposal)
    : null;

  const handleReviewBarrier = async (barrier: DischargeBarrier) => {
    const existing = pendingDischarge.find((p) => p.barrier_id === barrier.id);
    if (existing) {
      setReviewProposal(existing);
      return;
    }
    setReviewingBarrierId(barrier.id);
    try {
      const res = await queueReadyDischarges();
      if (res) {
        setQueueReport(res);
      }
      const created = res?.dashboard.proposals.find(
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
        <div className="page-actions-stack">
          <div className="page-actions">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy !== null || !canAnalyzeOrGenerate}
              onClick={() =>
                void queueReadyDischarges().then((res) => {
                  if (res) setQueueReport(res);
                })
              }
              title={
                canAnalyzeOrGenerate
                  ? "Queue reviewable discharge clearance proposals for ready barriers"
                  : disabledReason || undefined
              }
            >
              <Sparkles size={14} /> {busy === "queue-discharges" ? "Queuing Discharges..." : "Queue Ready Discharges"}
            </button>
          </div>
          {disabledReason && (
            <span className="inline-disabled-reason">
              <Lock size={12} /> {disabledReason}
            </span>
          )}
        </div>
      </div>

      <div className="alert-row alert-info" style={{ marginBottom: 16, fontSize: "0.81rem" }}>
        <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>Operational Scope:</strong> Unresolved barriers identify occupied beds awaiting coordination review.
          A bed remains occupied and unavailable until an authorized operator approves its discharge clearance proposal.
        </div>
      </div>

      {queueReport && (
        <div style={{ marginBottom: 16 }}>
          <SectionCard
            title={`Discharge Queue Results (${queueReport.queued.length} queued, ${queueReport.already_queued.length} already queued, ${queueReport.unresolved_barrier.length} unresolved, ${queueReport.ineligible.length} ineligible${queueReport.failed.length > 0 ? `, ${queueReport.failed.length} failed` : ""})`}
            icon={<ClipboardCheck size={16} color="var(--teal)" />}
            actions={
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setQueueReport(null)}
              >
                <X size={13} /> Dismiss
              </button>
            }
          >
            <div className="stack" style={{ gap: 10 }}>
              {queueReport.queued.length > 0 && (
                <div>
                  <p style={{ margin: "0 0 6px", fontSize: "0.8rem", fontWeight: 600, color: "var(--success-text)" }}>
                    Successfully Queued for Human Approval ({queueReport.queued.length})
                  </p>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.8rem", display: "grid", gap: 4 }}>
                    {queueReport.queued.map((item) => (
                      <li key={item.barrier_id}>
                        <strong>{item.barrier_id}</strong> ({item.bed_id} / {item.patient_code}) &rarr;{" "}
                        <strong>{item.proposal_id}</strong>: {item.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {queueReport.already_queued.length > 0 && (
                <div>
                  <p style={{ margin: "0 0 6px", fontSize: "0.8rem", fontWeight: 600, color: "var(--primary)" }}>
                    Already Queued ({queueReport.already_queued.length})
                  </p>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.8rem", display: "grid", gap: 4 }}>
                    {queueReport.already_queued.map((item) => (
                      <li key={item.barrier_id}>
                        <strong>{item.barrier_id}</strong> ({item.bed_id} / {item.patient_code}) &rarr;{" "}
                        <strong>{item.proposal_id}</strong>: {item.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {queueReport.unresolved_barrier.length > 0 && (
                <div>
                  <p style={{ margin: "0 0 6px", fontSize: "0.8rem", fontWeight: 600, color: "var(--warning-text)" }}>
                    Skipped — Unresolved Operational Barriers ({queueReport.unresolved_barrier.length})
                  </p>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.8rem", display: "grid", gap: 4 }}>
                    {queueReport.unresolved_barrier.map((item) => (
                      <li key={item.barrier_id}>
                        <strong>{item.barrier_id}</strong> ({item.bed_id} / {item.patient_code}): {item.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {queueReport.ineligible.length > 0 && (
                <div>
                  <p style={{ margin: "0 0 6px", fontSize: "0.8rem", fontWeight: 600, color: "var(--text-muted)" }}>
                    Ineligible / Already Completed ({queueReport.ineligible.length})
                  </p>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.8rem", display: "grid", gap: 4 }}>
                    {queueReport.ineligible.map((item) => (
                      <li key={item.barrier_id}>
                        <strong>{item.barrier_id}</strong> ({item.bed_id} / {item.barrier_status}): {item.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {queueReport.failed.length > 0 && (
                <div>
                  <p style={{ margin: "0 0 6px", fontSize: "0.8rem", fontWeight: 600, color: "var(--critical)" }}>
                    Failed Operations ({queueReport.failed.length})
                  </p>
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: "0.8rem", display: "grid", gap: 4 }}>
                    {queueReport.failed.map((item) => (
                      <li key={item.barrier_id}>
                        <strong>{item.barrier_id}</strong> ({item.bed_id}): {item.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {queueReport.queued.length === 0 && queueReport.skipped.length === 0 && (
                <p style={{ margin: 0, fontSize: "0.8rem", color: "var(--text-muted)" }}>
                  No discharge barriers were present to evaluate.
                </p>
              )}
            </div>
          </SectionCard>
        </div>
      )}

      <div className="stack">
        {/* Discharge Barriers Table */}
        <SectionCard
          title={`Discharge Barriers (${filteredBarriers.length} of ${data.discharge_barriers.length})`}
          icon={<ClipboardCheck size={16} color="var(--teal)" />}
        >

          <div className="toolbar">
            <div style={{ position: "relative", flex: "1 1 190px", maxWidth: 250 }}>
              <Search size={14} style={{ position: "absolute", left: 10, top: 11, color: "var(--text-muted)" }} />
              <input
                className="input"
                style={{ width: "100%", paddingLeft: 30 }}
                placeholder="Search barrier, bed, or patient..."
                value={searchTerm}
                onChange={(e) => updateParams({ q: e.target.value }, { replace: true })}
                aria-label="Search discharge barriers"
              />
            </div>

            <select
              className="select"
              value={unitFilter}
              onChange={(e) => updateParams({ unit: e.target.value })}
              aria-label="Unit filter"
            >
              <option value="ALL">All Units</option>
              {data.units.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>

            <select
              className="select"
              value={statusFilter}
              onChange={(e) => updateParams({ status: e.target.value })}
              aria-label="Barrier status filter"
            >
              <option value="ALL">All Statuses</option>
              <option value="ready_for_review">Pending Review</option>
              <option value="active">Active</option>
              <option value="resolved">Resolved</option>
            </select>

            {hasFilters && (
              <button type="button" className="btn btn-sm" onClick={clearFilters}>
                <X size={13} /> Clear Filters
              </button>
            )}
          </div>

          {filteredBarriers.length === 0 ? (
            <StateNotice
              kind="empty"
              title="No matching discharge barriers"
              message="No discharge barrier records match the active unit, status, or search filters."
              action={
                hasFilters ? (
                  <button type="button" className="btn btn-sm" onClick={clearFilters}>
                    Clear Filters
                  </button>
                ) : undefined
              }
            />
          ) : (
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
                  {filteredBarriers.map((db) => {
                    const isReady = db.status === "ready_for_review";
                    const queuedProp = pendingDischarge.find((p) => p.barrier_id === db.id);
                    const statusLabel =
                      isReady ? "Pending Review" : db.status === "resolved" ? "Resolved" : "Active";
                    const statusTone =
                      isReady ? "warning" : db.status === "resolved" ? "success" : "navy";

                    return (
                      <tr
                        id={`barrier-row-${db.id}`}
                        key={db.id}
                        className={highlightedBarrierId === db.id ? "row-highlighted" : ""}
                      >
                        <td className="cell-nowrap"><strong>{db.id.replace(/-/g, "\u2011")}</strong></td>
                        <td className="cell-nowrap"><strong>{db.bed_id.replace(/-/g, "\u2011")}</strong></td>
                        <td className="cell-nowrap"><StatusBadge tone="teal">{db.unit_id}</StatusBadge></td>
                        <td style={{ minWidth: 220 }}>
                          <div style={{ fontWeight: 600 }}>{db.barrier_type}</div>
                          <div style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>{db.summary}</div>
                        </td>
                        <td className="cell-nowrap">
                          <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
                            <StatusBadge tone={statusTone}>{statusLabel}</StatusBadge>
                            {queuedProp && (
                              <span style={{ fontSize: "0.72rem", color: "var(--primary)", fontWeight: 600 }}>
                                Queued: {queuedProp.id}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="cell-nowrap">
                          {isReady ? (
                            <button
                              type="button"
                              className="btn btn-sm btn-primary"
                              disabled={
                                busy !== null ||
                                reviewingBarrierId !== null ||
                                (!queuedProp && !canAnalyzeOrGenerate)
                              }
                              onClick={() => void handleReviewBarrier(db)}
                              title={
                                queuedProp || canAnalyzeOrGenerate
                                  ? "Open discharge clearance review (human approval required to free bed)"
                                  : "Requires COORDINATOR or ADMIN login to prepare a new proposal"
                              }
                            >
                              {reviewingBarrierId === db.id
                                ? "Loading..."
                                : queuedProp
                                ? "Open Review"
                                : "Review"}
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
          )}
        </SectionCard>

        {/* Discharge Approval Queue */}
        <SectionCard
          title="Discharge Approval Queue"
          actions={
            <StatusBadge tone={pendingDischarge.length > 0 ? "warning" : "success"}>
              {pendingDischarge.length} Pending
            </StatusBadge>
          }
        >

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
                  canDecide={canApproveOrReject}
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
                    canDecide={canApproveOrReject}
                    onApprove={(prop) => setConfirmAction({ kind: "approve", proposal: prop })}
                    onReject={(prop) => setConfirmAction({ kind: "reject", proposal: prop })}
                    onViewDetails={(prop) => setDetailProposal(prop)}
                  />
                ))}
              </div>
            </div>
          )}
        </SectionCard>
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
              canDecide={canApproveOrReject}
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
        title={confirmProps?.title || "Confirm Discharge Decision"}
        description={confirmProps?.description || ""}
        confirmLabel={confirmProps?.confirmLabel || "Confirm"}
        noteLabel="Operator Decision Note"
        details={confirmProps?.details}
        onConfirm={(note) => void handleConfirmDecision(note)}
        onCancel={() => setConfirmAction(null)}
      />

      <DetailModal
        open={detailProposal !== null}
        title={detailProposal ? `Discharge Proposal ${detailProposal.id}` : "Details"}
        badge={detailProposal?.status.toUpperCase()}
        rows={detailProposal ? buildProposalDetailRows(detailProposal, data.patients) : []}
        note={detailProposal?.rationale}
        tags={detailProposal?.constraints_checked}
        onClose={() => setDetailProposal(null)}
      />
    </CommandLayout>
  );
}
