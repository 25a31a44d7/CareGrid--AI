import { useState } from "react";
import { AlertTriangle, Bot, ChevronDown, ChevronUp, ClipboardCheck, Clock, Lock, Play, Sparkles } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { ConfirmModal } from "../components/ConfirmModal";
import { DetailModal } from "../components/DetailModal";
import { ProposalCard } from "../components/ProposalCard";
import { SectionCard, StateNotice, StatusBadge } from "../components/ui";
import { useCareGrid } from "../context/CareGridContext";
import type { Proposal } from "../types";
import { getCoordinatorActionDisabledReason } from "../utils/operationFeedback";
import { buildProposalConfirmDetails, buildProposalDetailRows } from "../utils/proposalDetails";

const AGENT_STAGES = [
  {
    step: "Stage 1",
    agent_name: "triage_support",
    title: "Triage Support",
    responsibility: "Prioritizes waiting arrivals strictly by synthetic acuity tier and wait time.",
    inputs: "Waiting patient records (acuity_level, wait_minutes, target_unit)",
    logic: "Deterministic priority ranking score; never diagnoses or suggests care.",
  },
  {
    step: "Stage 2",
    agent_name: "bed_manager",
    title: "Bed Manager",
    responsibility: "Matches prioritized arrivals to compatible available beds.",
    inputs: "Prioritized queue + hospital beds + unit acuity ranges",
    logic: "OR-Tools CP-SAT constraint solver (or deterministic fallback) respecting bed availability.",
  },
  {
    step: "Stage 3",
    agent_name: "staff_allocation",
    title: "Staff Allocation",
    responsibility: "Assigns active same-unit doctors and nurses while balancing workload.",
    inputs: "Unit staff roster (active status, current_load, max_load)",
    logic: "Pairs active same-unit doctor & nurse within max workload thresholds.",
  },
  {
    step: "Stage 4",
    agent_name: "discharge_coordinator",
    title: "Discharge Coordination",
    responsibility: "Tracks discharge barriers and prepares ready items for human review.",
    inputs: "Occupied beds + recorded synthetic discharge_barriers",
    logic: "Identifies ready_for_review barriers for operator clearance approval.",
  },
  {
    step: "Stage 5",
    agent_name: "surge_monitor",
    title: "Surge Monitor",
    responsibility: "Detects unit bottlenecks and summarizes operational posture.",
    inputs: "Post-match unmet demand + unit capacity + staff bandwidth",
    logic: "Produces aggregate operational bottleneck alerts without autonomous execution.",
  },
];

export function AIAgentsPage() {
  const {
    data,
    busy,
    canAnalyzeOrGenerate,
    canApproveOrReject,
    lastAgentDurationMs,
    analyzeAgents,
    generateProposals,
    approveProposal,
    rejectProposal,
  } = useCareGrid();
  const [showArchitecture, setShowArchitecture] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    kind: "approve" | "reject";
    proposal: Proposal;
  } | null>(null);
  const [detailProposal, setDetailProposal] = useState<Proposal | null>(null);

  if (!data) {
    return (
      <CommandLayout title="AI Agents">
        <div className="card">
          <StateNotice kind="loading" message="Loading AI workflow..." />
        </div>
      </CommandLayout>
    );
  }

  const { runtime_modes, latest_agent_run } = data;
  const isRunning = busy === "analyze" || busy === "generate";
  const disabledReason = getCoordinatorActionDisabledReason(canAnalyzeOrGenerate);
  const hasFailedAgent =
    latest_agent_run?.status === "failed" ||
    Boolean(latest_agent_run?.agents.some((a) => a.status === "failed"));
  const hasSkippedAgent = Boolean(latest_agent_run?.agents.some((a) => a.status === "skipped"));
  const runBadgeTone = isRunning
    ? "badge-warning"
    : !latest_agent_run
    ? "badge-navy"
    : hasFailedAgent
    ? "badge-critical"
    : hasSkippedAgent
    ? "badge-warning"
    : "badge-success";
  const runBadgeLabel = isRunning
    ? "RUNNING"
    : !latest_agent_run
    ? "READY"
    : hasFailedAgent
    ? `FAILED: ${latest_agent_run.run_id}`
    : hasSkippedAgent
    ? `PARTIAL: ${latest_agent_run.run_id}`
    : `LAST RUN: ${latest_agent_run.run_id}`;

  const pendingProposals = data.proposals.filter((p) => p.status === "pending");
  const reviewedProposals = data.proposals.filter((p) => p.status !== "pending");
  const confirmProps = confirmAction
    ? buildProposalConfirmDetails(confirmAction.kind, confirmAction.proposal)
    : null;

  const handleConfirmDecision = async (note?: string) => {
    if (!confirmAction) return;
    if (confirmAction.kind === "approve") {
      await approveProposal(confirmAction.proposal.id, note);
    } else {
      await rejectProposal(confirmAction.proposal.id, note);
    }
    setConfirmAction(null);
  };

  return (
    <CommandLayout title="AI Agents">
      <div className="page-subbar">
        <p className="page-oneliner">
          Five connected operational agents executing sequentially before human proposal review.
        </p>
        <div className="page-actions-stack">
          <div className="page-actions">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy !== null || !canAnalyzeOrGenerate}
              onClick={() => void analyzeAgents()}
              title={
                canAnalyzeOrGenerate
                  ? "Execute all 5 LangGraph agents on current live state"
                  : disabledReason || undefined
              }
            >
              <Play size={14} /> {busy === "analyze" ? "Running Agent Analysis..." : "Run Agent Analysis"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy !== null || !canAnalyzeOrGenerate}
              onClick={() => void generateProposals()}
              title={
                canAnalyzeOrGenerate
                  ? "Execute workflow and queue proposals for human approval"
                  : disabledReason || undefined
              }
            >
              <Sparkles size={14} /> {busy === "generate" ? "Generating..." : "Generate Proposals"}
            </button>
          </div>
          {disabledReason && (
            <span className="inline-disabled-reason">
              <Lock size={12} /> {disabledReason}
            </span>
          )}
        </div>
      </div>

      {/* Latest Run Status Bar */}
      <section className="card" style={{ marginBottom: 16 }}>
        <div
          className="card-header"
          style={{
            marginBottom:
              latest_agent_run?.llm_summary || hasFailedAgent || showArchitecture ? 12 : 0,
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <span className={`badge ${runBadgeTone}`}>{runBadgeLabel}</span>
            {latest_agent_run && (
              <>
                <StatusBadge tone="navy">Orchestrator: {latest_agent_run.orchestration_mode}</StatusBadge>
                <StatusBadge tone="teal">Solver: {latest_agent_run.optimizer_mode}</StatusBadge>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: "0.8rem", color: "var(--text-muted)" }}>
                  <Clock size={13} />
                  {latest_agent_run.timestamp.replace("T", " ").replace("+00:00", "Z")}
                  {lastAgentDurationMs !== null ? ` (${lastAgentDurationMs} ms)` : ""}
                </span>
              </>
            )}
          </div>

          <button type="button" className="btn btn-sm" onClick={() => setShowArchitecture((prev) => !prev)}>
            {showArchitecture ? <ChevronUp size={14} /> : <ChevronDown size={14} />} Technical Architecture
          </button>
        </div>

        {hasFailedAgent && latest_agent_run && (
          <div className="alert-row alert-critical" style={{ marginBottom: latest_agent_run.llm_summary ? 10 : 0 }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Workflow Failed ({latest_agent_run.failed_agent || "agent stage"}):</strong>{" "}
              {latest_agent_run.failure_reason || "Required agent execution did not complete; no proposals were generated."}
            </div>
          </div>
        )}

        {latest_agent_run?.llm_summary && (
          <div className="alert-row alert-info">
            <Bot size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Operational Summary:</strong> {latest_agent_run.llm_summary}
            </div>
          </div>
        )}

        {showArchitecture && (
          <div
            style={{
              marginTop: 12,
              padding: "12px 14px",
              borderRadius: 8,
              background: "var(--bg-subtle)",
              border: "1px solid var(--border)",
              display: "flex",
              flexWrap: "wrap",
              gap: 16,
              fontSize: "0.82rem",
            }}
          >
            <div>
              <span style={{ color: "var(--text-muted)" }}>Orchestration:</span>{" "}
              <strong>{runtime_modes.orchestration}</strong>
            </div>
            <div>
              <span style={{ color: "var(--text-muted)" }}>Constrained Solver:</span>{" "}
              <strong>{runtime_modes.optimizer}</strong>
            </div>
            <div>
              <span style={{ color: "var(--text-muted)" }}>Summary Engine:</span>{" "}
              <strong>{runtime_modes.llm_summary}</strong>
            </div>
          </div>
        )}
      </section>

      {/* Five Connected Workflow Stages */}
      <section className="pipeline-grid" style={{ marginBottom: 18 }}>
        {AGENT_STAGES.map((stage) => {
          const live = latest_agent_run?.agents.find((a) => a.agent_name === stage.agent_name);
          const statusLabel = live ? live.status.toUpperCase() : "AWAITING RUN";
          const statusTone = !live
            ? "neutral"
            : live.status === "failed"
            ? "critical"
            : live.status === "skipped"
            ? "warning"
            : "success";

          return (
            <div key={stage.agent_name} className="stage-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <StatusBadge tone="teal">{stage.step}</StatusBadge>
                <StatusBadge tone={statusTone}>{statusLabel}</StatusBadge>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 700, color: "var(--text-main)" }}>
                <Bot size={16} color={live?.status === "failed" ? "var(--critical)" : "var(--primary)"} />
                <span>{stage.title}</span>
              </div>

              <div style={{ fontSize: "0.79rem", color: "var(--text-main)" }}>{stage.responsibility}</div>
              <div style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                <strong>Inputs:</strong> {stage.inputs}
              </div>
              <div style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                <strong>Logic:</strong> {stage.logic}
              </div>

              <div
                style={{
                  marginTop: "auto",
                  paddingTop: 10,
                  borderTop: "1px solid var(--border)",
                  fontSize: "0.79rem",
                }}
              >
                {live ? (
                  <>
                    <div
                      style={{
                        fontWeight: 600,
                        color: live.status === "failed" ? "var(--critical)" : "var(--text-main)",
                        marginBottom: 4,
                      }}
                    >
                      {live.summary}
                    </div>
                    {live.error && (
                      <div style={{ fontSize: "0.75rem", color: "var(--critical)", marginBottom: 4 }}>
                        Reason: {live.error}
                      </div>
                    )}
                    <ul style={{ margin: 0, paddingLeft: 16, color: "var(--text-muted)" }}>
                      {live.highlights.slice(0, 2).map((hl, i) => (
                        <li key={i}>{hl}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <span style={{ color: "var(--text-muted)" }}>No completed agent output recorded yet.</span>
                )}
              </div>
            </div>
          );
        })}
      </section>

      {/* Operational Proposals & Human Review Queue */}
      <div style={{ marginBottom: 18 }}>
        <SectionCard
          title="Operational Proposals & Human Review"
          icon={<ClipboardCheck size={16} color="var(--teal)" />}
          subtitle="Constraint-verified operational proposals persisted in SQLite awaiting authorized human decision."
          actions={
            <StatusBadge tone={pendingProposals.length > 0 ? "warning" : "success"}>
              {pendingProposals.length} Pending
            </StatusBadge>
          }
        >
          {pendingProposals.length === 0 ? (
            <StateNotice
              kind="empty"
              title="No pending operational proposals"
              message={
                canAnalyzeOrGenerate
                  ? "Click Generate Proposals above to queue constraint-checked placement or discharge clearance proposals for unreserved capacity."
                  : "No generated proposals currently await approval."
              }
            />
          ) : (
            <div className="proposals-grid">
              {pendingProposals.map((pr) => (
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

          {reviewedProposals.length > 0 && (
            <div style={{ marginTop: 18 }}>
              <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "var(--text-muted)", marginBottom: 8 }}>
                DECISION HISTORY ({reviewedProposals.length})
              </div>
              <div className="proposals-grid" style={{ maxHeight: 520, overflowY: "auto", paddingRight: 4 }}>
                {reviewedProposals.map((pr) => (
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

      {latest_agent_run && latest_agent_run.alerts.length > 0 && (
        <SectionCard
          title={`Detected Capacity Alerts (${latest_agent_run.alerts.length})`}
          icon={<AlertTriangle size={16} color="var(--warning)" />}
        >
          <div className="stack" style={{ gap: 8 }}>
            {latest_agent_run.alerts.map((al, i) => (
              <div key={i} className={`alert-row alert-${al.severity}`}>
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>{al.title}:</strong> {al.message}
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      <ConfirmModal
        open={confirmAction !== null}
        variant={confirmAction?.kind || "approve"}
        busy={busy !== null}
        title={confirmProps?.title || "Confirm Decision"}
        description={confirmProps?.description || ""}
        confirmLabel={confirmProps?.confirmLabel || "Confirm"}
        noteLabel="Operator Decision Note"
        details={confirmProps?.details}
        onConfirm={(note) => void handleConfirmDecision(note)}
        onCancel={() => setConfirmAction(null)}
      />

      <DetailModal
        open={detailProposal !== null}
        title={detailProposal ? `Proposal ${detailProposal.id}` : "Proposal Details"}
        badge={detailProposal?.status.toUpperCase()}
        rows={detailProposal ? buildProposalDetailRows(detailProposal, data.patients) : []}
        note={detailProposal?.rationale}
        tags={detailProposal?.constraints_checked}
        onClose={() => setDetailProposal(null)}
      />
    </CommandLayout>
  );
}
