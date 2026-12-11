import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BedDouble,
  CheckCircle2,
  ClipboardList,
  Compass,
  Play,
  RotateCcw,
  Sparkles,
  Users,
} from "lucide-react";
import { UnitOccupancyChart } from "../components/Charts";
import { CommandLayout } from "../components/CommandLayout";
import { ConfirmModal } from "../components/ConfirmModal";
import { DetailModal } from "../components/DetailModal";
import { ProposalCard } from "../components/ProposalCard";
import { useCareGrid } from "../context/CareGridContext";
import type { Proposal } from "../types";

export function CommandCenterPage() {
  const navigate = useNavigate();
  const {
    data,
    busy,
    analyzeAgents,
    generateProposals,
    approveProposal,
    rejectProposal,
    resetDemo,
  } = useCareGrid();

  const [confirmAction, setConfirmAction] = useState<{
    kind: "approve" | "reject" | "reset";
    proposal?: Proposal;
  } | null>(null);
  const [detailProposal, setDetailProposal] = useState<Proposal | null>(null);

  if (!data) {
    return (
      <CommandLayout title="Command Center">
        <div className="card">Loading command center...</div>
      </CommandLayout>
    );
  }

  const { summary, latest_agent_run } = data;
  const pendingProposals = data.proposals.filter((p) => p.status === "pending");
  const pendingPlacements = pendingProposals.filter((p) => p.proposal_type === "placement");
  const pendingDischarges = pendingProposals.filter((p) => p.proposal_type === "discharge_clearance");
  const topAlerts = latest_agent_run ? latest_agent_run.alerts.slice(0, 4) : [];

  const pendingPatientIds = new Set(pendingPlacements.map((p) => p.patient_id).filter(Boolean));
  const pendingBedIds = new Set(pendingPlacements.map((p) => p.bed_id).filter(Boolean));
  const unreservedWaiting = data.patients.filter(
    (p) => p.status === "waiting" && !pendingPatientIds.has(p.id)
  );
  const canGenerateNewPlacement = unreservedWaiting.some((p) =>
    data.beds.some((b) => b.unit_id === p.target_unit && b.status === "available" && !pendingBedIds.has(b.id))
  );

  // Build dynamic Recommended Next Actions from live backend state
  const recommendations: { text: string; actionLabel: string; onClick: () => void; tone: string }[] = [];

  if (summary.ready_discharge_barriers > 0) {
    recommendations.push({
      text: `${summary.ready_discharge_barriers} discharge barrier${summary.ready_discharge_barriers > 1 ? "s are" : " is"} ready for clearance review.`,
      actionLabel: "Review Discharges",
      onClick: () => navigate("/discharge-management"),
      tone: "badge-warning",
    });
  }

  if (canGenerateNewPlacement) {
    recommendations.push({
      text: `${unreservedWaiting.length} incoming arrival${unreservedWaiting.length > 1 ? "s" : ""} can be matched to available beds.`,
      actionLabel: "Generate Proposals",
      onClick: () => void generateProposals(),
      tone: "badge-teal",
    });
  } else if (unreservedWaiting.length > 0 && pendingPlacements.length === 0) {
    recommendations.push({
      text: `${unreservedWaiting.length} waiting arrival${unreservedWaiting.length > 1 ? "s" : ""} currently lack available unit beds.`,
      actionLabel: "Run Surge Simulation",
      onClick: () => navigate("/emergency-simulation"),
      tone: "badge-critical",
    });
  }

  if (pendingProposals.length > 0) {
    recommendations.push({
      text: `${pendingProposals.length} pending proposal${pendingProposals.length > 1 ? "s" : ""} (${pendingPlacements.length} placement, ${pendingDischarges.length} discharge) await operator decision.`,
      actionLabel: "Jump to Queue",
      onClick: () => {
        document.getElementById("pending-approvals-section")?.scrollIntoView({ behavior: "smooth" });
      },
      tone: "badge-warning",
    });
  }

  const tightUnits = data.units.filter((u) => u.available_beds <= 1);
  for (const unit of tightUnits.slice(0, 2)) {
    recommendations.push({
      text: `${unit.name} has limited capacity (${unit.available_beds} available bed${unit.available_beds === 1 ? "" : "s"}).`,
      actionLabel: "Inspect Beds",
      onClick: () => navigate("/bed-management"),
      tone: "badge-critical",
    });
  }

  if (recommendations.length === 0) {
    recommendations.push({
      text: "Queue and unit capacity are currently balanced. Run a dry-run surge simulation to stress-test capacity.",
      actionLabel: "Open Simulation",
      onClick: () => navigate("/emergency-simulation"),
      tone: "badge-success",
    });
  }

  const handleConfirmedAction = async (note?: string) => {
    if (!confirmAction) return;
    if (confirmAction.kind === "reset") {
      await resetDemo();
      setConfirmAction(null);
      return;
    }
    if (confirmAction.proposal) {
      if (confirmAction.kind === "approve") {
        await approveProposal(confirmAction.proposal.id, note);
      } else {
        await rejectProposal(confirmAction.proposal.id, note);
      }
      setConfirmAction(null);
    }
  };

  return (
    <CommandLayout title="Command Center">
      <div className="page-subbar">
        <p className="page-oneliner">
          Real-time capacity, operational alerts, recommended actions, and human approval queue.
        </p>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy !== null}
            onClick={() => void analyzeAgents()}
            title="Run all 5 coordination agents without queuing proposals"
          >
            <Play size={14} /> {busy === "analyze" ? "Analyzing..." : "Run Agent Analysis"}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={busy !== null}
            onClick={() => void generateProposals()}
            title="Run agents and queue human-reviewable placement and discharge proposals"
          >
            <Sparkles size={14} /> {busy === "generate" ? "Generating..." : "Generate Proposals"}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy !== null}
            onClick={() => setConfirmAction({ kind: "reset" })}
            title="Restore the original synthetic demo scenario (requires confirmation)"
          >
            <RotateCcw size={14} /> Reset Demo
          </button>
        </div>
      </div>

      {/* 7 Core KPI Cards */}
      <section className="kpi-grid-7" aria-label="Hospital capacity metrics">
        <div className="kpi-card">
          <div className="kpi-label"><span>Total Beds</span><BedDouble size={14} color="var(--primary)" /></div>
          <div className="kpi-value">{summary.total_beds}</div>
          <div className="kpi-sub">{summary.emergency_beds} ED bays</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label"><span>Available Beds</span><BedDouble size={14} color="var(--success)" /></div>
          <div className="kpi-value" style={{ color: "var(--success)" }}>{summary.available_beds}</div>
          <div className="kpi-sub">Ready for placement</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label"><span>Occupied Beds</span><BedDouble size={14} color="var(--occupied)" /></div>
          <div className="kpi-value" style={{ color: "var(--occupied)" }}>{summary.occupied_beds}</div>
          <div className="kpi-sub">{summary.cleaning_beds} clean · {summary.blocked_beds} blocked</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label"><span>Occupancy Rate</span><Activity size={14} color="var(--teal)" /></div>
          <div className="kpi-value">{summary.overall_occupancy_pct}%</div>
          <div className="kpi-sub">Hospital-wide</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label"><span>Incoming Patients</span><Activity size={14} color="var(--warning)" /></div>
          <div className="kpi-value">{summary.waiting_patients}</div>
          <div className="kpi-sub">of {summary.total_incoming_patients} waiting</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label"><span>Available Staff</span><Users size={14} color="var(--primary)" /></div>
          <div className="kpi-value" style={{ fontSize: "1.18rem", paddingTop: 3 }}>
            {summary.active_doctors} MD · {summary.active_nurses} RN
          </div>
          <div className="kpi-sub">{summary.total_doctors} MD / {summary.total_nurses} RN total</div>
        </div>

        <div className="kpi-card">
          <div className="kpi-label"><span>Pending Approvals</span><ClipboardList size={14} color="var(--warning)" /></div>
          <div className="kpi-value" style={{ color: summary.pending_proposals > 0 ? "var(--warning)" : "var(--success)" }}>
            {summary.pending_proposals}
          </div>
          <div className="kpi-sub">{summary.ready_discharge_barriers} discharges ready</div>
        </div>
      </section>

      <div className="grid-2-main">
        {/* Left Column: A. Hospital Capacity, B. Priority Alerts, C. Recommended Next Actions */}
        <div className="stack">
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">
                <BedDouble size={16} color="var(--teal)" /> Hospital Capacity
              </h2>
              <button type="button" className="btn btn-sm" onClick={() => navigate("/bed-management")}>
                Bed Map <ArrowRight size={13} />
              </button>
            </div>
            <UnitOccupancyChart units={data.units} />
          </section>

          <section className="card">
            <div className="card-header">
              <h2 className="card-title">
                <AlertTriangle size={16} color="var(--warning)" /> Priority Alerts
              </h2>
              <button type="button" className="btn btn-sm" onClick={() => navigate("/ai-agents")}>
                AI Workflow <ArrowRight size={13} />
              </button>
            </div>
            {topAlerts.length > 0 ? (
              <div className="stack" style={{ gap: 8 }}>
                {topAlerts.map((al, i) => (
                  <div key={i} className={`alert-row alert-${al.severity}`}>
                    <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                    <div>
                      <strong>{al.title}:</strong> {al.message}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.85rem" }}>
                Run <strong>Run Agent Analysis</strong> to evaluate unit bottlenecks.
              </p>
            )}
          </section>

          <section className="card">
            <div className="card-header">
              <h2 className="card-title">
                <Compass size={16} color="var(--teal)" /> Recommended Next Actions
              </h2>
            </div>
            <div className="stack" style={{ gap: 8 }}>
              {recommendations.map((rec, idx) => (
                <div key={idx} className="rec-row">
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className={`badge ${rec.tone}`}>Action</span>
                    <span>{rec.text}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-navy"
                    disabled={busy !== null}
                    onClick={rec.onClick}
                  >
                    {rec.actionLabel}
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Right Column: D. Pending Approvals */}
        <section id="pending-approvals-section" className="card">
          <div className="card-header">
            <h2 className="card-title">
              <CheckCircle2 size={16} color="var(--teal)" /> Pending Approvals
            </h2>
            <span className={`badge ${pendingProposals.length > 0 ? "badge-warning" : "badge-success"}`}>
              {pendingProposals.length} Pending
            </span>
          </div>

          {pendingProposals.length === 0 ? (
            <div style={{ padding: "8px 0" }}>
              <p style={{ margin: "0 0 12px", color: "var(--text-muted)", fontSize: "0.85rem" }}>
                No proposals awaiting review. Generate placement and discharge proposals to review here.
              </p>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busy !== null}
                onClick={() => void generateProposals()}
              >
                <Sparkles size={14} /> Generate Proposals
              </button>
            </div>
          ) : (
            <div className="stack" style={{ gap: 10 }}>
              {pendingProposals.map((pr) => (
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
        </section>
      </div>

      {/* Confirmation Dialog for Approve / Reject / Reset Demo */}
      <ConfirmModal
        open={confirmAction !== null}
        variant={confirmAction?.kind || "approve"}
        busy={busy !== null}
        title={
          confirmAction?.kind === "approve"
            ? "Confirm Proposal Approval"
            : confirmAction?.kind === "reject"
            ? "Confirm Proposal Rejection"
            : "Reset Synthetic Demo Scenario?"
        }
        description={
          confirmAction?.kind === "approve"
            ? "Review the proposed operational assignment below before applying it to live records."
            : confirmAction?.kind === "reject"
            ? "Rejecting this proposal will record the decision in the audit log without altering beds, patients, or staff."
            : "This restores the original synthetic baseline (30 beds / 5 ED bays, 12 waiting patients, 8 doctors, 15 nurses, and 4 discharge barriers)."
        }
        confirmLabel={
          confirmAction?.kind === "approve"
            ? "Confirm & Apply"
            : confirmAction?.kind === "reject"
            ? "Confirm Rejection"
            : "Restore Baseline Demo"
        }
        noteLabel={confirmAction?.kind !== "reset" ? "Operator Decision Note" : undefined}
        details={
          confirmAction?.proposal
            ? confirmAction.proposal.proposal_type === "placement"
              ? [
                  { label: "Proposal ID", value: confirmAction.proposal.id },
                  { label: "Type", value: "Patient Placement" },
                  { label: "Patient", value: confirmAction.proposal.patient_code || "—" },
                  { label: "Target Unit / Bed", value: `${confirmAction.proposal.target_unit} · ${confirmAction.proposal.bed_id}` },
                  {
                    label: "Assigned Staff",
                    value: `${confirmAction.proposal.doctor_name} & ${confirmAction.proposal.nurse_name}`,
                  },
                ]
              : [
                  { label: "Proposal ID", value: confirmAction.proposal.id },
                  { label: "Type", value: "Discharge Clearance" },
                  { label: "Barrier", value: confirmAction.proposal.barrier_id || "—" },
                  {
                    label: "Bed to Free",
                    value: `${confirmAction.proposal.bed_id} (${confirmAction.proposal.target_unit})`,
                  },
                  { label: "Current Occupant", value: confirmAction.proposal.patient_code || "—" },
                ]
            : undefined
        }
        onConfirm={(note) => void handleConfirmedAction(note)}
        onCancel={() => setConfirmAction(null)}
      />

      {/* Proposal View Details Modal */}
      <DetailModal
        open={detailProposal !== null}
        title={detailProposal ? `Proposal ${detailProposal.id}` : "Proposal Details"}
        badge={detailProposal?.status.toUpperCase()}
        rows={
          detailProposal
            ? [
                {
                  label: "Proposal Type",
                  value: detailProposal.proposal_type === "placement" ? "Placement" : "Discharge Clearance",
                },
                { label: "Target Unit", value: detailProposal.target_unit },
                { label: "Bed", value: detailProposal.bed_id || "—" },
                { label: "Patient / Barrier", value: detailProposal.patient_code || detailProposal.barrier_id || "—" },
                {
                  label: "Staff Assignment",
                  value:
                    detailProposal.doctor_name && detailProposal.nurse_name
                      ? `${detailProposal.doctor_name} & ${detailProposal.nurse_name}`
                      : "N/A",
                },
                { label: "Agent Source", value: detailProposal.agent_source },
                { label: "Created At", value: detailProposal.created_at },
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
