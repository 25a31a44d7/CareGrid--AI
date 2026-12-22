import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BedDouble,
  Bot,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Compass,
  FileClock,
  FileText,
  Flame,
  Lock,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import {
  HospitalOccupancyOverview,
  PatientFlowChart,
  StaffWorkloadChart,
  SurgeComparisonChart,
  UnitCapacityChart,
} from "../components/Charts";
import { CommandLayout } from "../components/CommandLayout";
import { ConfirmModal } from "../components/ConfirmModal";
import { DetailModal } from "../components/DetailModal";
import { ProposalCard } from "../components/ProposalCard";
import { KpiCard, SectionCard, StateNotice, StatusBadge } from "../components/ui";
import { useCareGrid } from "../context/CareGridContext";
import type { Proposal } from "../types";
import {
  getCoordinatorActionDisabledReason,
} from "../utils/operationFeedback";
import { buildProposalConfirmDetails, buildProposalDetailRows } from "../utils/proposalDetails";
import {
  deriveOperationalAlerts,
  summarizeOperationalAlerts,
} from "../utils/operationalAlerts";
import { buildShiftHandoverBriefing } from "../utils/shiftHandover";

const AGENT_ADMIN_DESCRIPTIONS: Record<
  string,
  { label: string; purpose: string; explanation: string }
> = {
  triage_support: {
    label: "Triage Support",
    purpose: "Prioritizes waiting patients by synthetic acuity tier and elapsed wait time.",
    explanation:
      "Helps coordinators see who needs a bed first based on synthetic queue priority—never diagnoses conditions.",
  },
  bed_manager: {
    label: "Bed Manager",
    purpose: "Matches prioritized arrivals with compatible available beds and unit capacities.",
    explanation:
      "Applies OR-Tools optimization rules so critical arrivals are never routed to full or incompatible units.",
  },
  staff_allocation: {
    label: "Staff Allocation",
    purpose: "Pairs eligible same-unit physicians and nurses while balancing active shift workload.",
    explanation:
      "Ensures suggested placements only use on-duty staff in the destination unit within maximum caseload limits.",
  },
  discharge_coordinator: {
    label: "Discharge Coordination",
    purpose: "Tracks occupied-bed discharge barriers and surfaces ready clearance candidates.",
    explanation:
      "Highlights beds ready for administrative release review so human operators can unlock capacity safely.",
  },
  surge_monitor: {
    label: "Surge Monitor",
    purpose: "Monitors unit saturation, staffing strain, and what-if surge capacity bottlenecks.",
    explanation:
      "Gives hospital leadership early warning when emergency or ICU capacity tightens.",
  },
};

export function CommandCenterPage() {
  const navigate = useNavigate();
  const {
    data,
    loading,
    errorMsg,
    simResult,
    simError,
    busy,
    canAnalyzeOrGenerate,
    canApproveOrReject,
    setOperatorModalOpen,
    analyzeAgents,
    generateProposals,
    approveProposal,
    rejectProposal,
  } = useCareGrid();

  const [confirmAction, setConfirmAction] = useState<{
    kind: "approve" | "reject";
    proposal: Proposal;
  } | null>(null);
  const [detailProposal, setDetailProposal] = useState<Proposal | null>(null);
  const disabledReason = getCoordinatorActionDisabledReason(canAnalyzeOrGenerate);

  if (!data) {
    return (
      <CommandLayout title="Command Center">
        <div className="card">
          <StateNotice kind="loading" message="Loading command center..." />
        </div>
      </CommandLayout>
    );
  }

  const { summary, latest_agent_run, runtime_modes } = data;
  const pendingProposals = data.proposals.filter((p) => p.status === "pending");
  const reviewedProposals = data.proposals.filter((p) => p.status !== "pending");
  const pendingPlacements = pendingProposals.filter((p) => p.proposal_type === "placement");
  const pendingDischarges = pendingProposals.filter((p) => p.proposal_type === "discharge_clearance");
  const confirmProps = confirmAction
    ? buildProposalConfirmDetails(confirmAction.kind, confirmAction.proposal)
    : null;
  const alerts = latest_agent_run ? latest_agent_run.alerts : [];
  const criticalAlertsCount = alerts.filter((a) => a.severity === "critical").length;
  const warningAlertsCount = alerts.filter((a) => a.severity === "warning").length;
  const infoAlertsCount = alerts.filter((a) => a.severity === "info").length;
  const derivedAlerts = deriveOperationalAlerts(data);
  const derivedAlertSummary = summarizeOperationalAlerts(derivedAlerts);
  const highestPriorityAlerts = derivedAlerts.slice(0, 4);
  const handoverBriefing = buildShiftHandoverBriefing(data);
  const latestRunStatus = latest_agent_run
    ? latest_agent_run.status === "failed" || latest_agent_run.agents.some((a) => a.status === "failed")
      ? "FAILED"
      : latest_agent_run.agents.every((a) => a.status === "completed")
      ? "COMPLETED"
      : "PARTIAL"
    : null;

  // Derived Patient Flow stage counts (strictly backed by actual API arrays)
  const waitingCount = data.patients.filter((p) => p.status === "waiting").length;
  const pendingPlacementCount = pendingPlacements.length;
  const admittedCount = data.patients.filter((p) => p.status === "admitted").length;
  const activeBarriersCount = data.discharge_barriers.filter((b) => b.status === "active").length;
  const openBarriersCount = data.discharge_barriers.filter(
    (b) => b.status === "active" || b.status === "ready_for_review"
  ).length;
  const resolvedBarriersCount = data.discharge_barriers.filter((b) => b.status === "resolved").length;

  const flowStages = [
    {
      step: "Stage 1",
      title: "Incoming Queue",
      count: summary.total_incoming_patients,
      desc: "Total synthetic arrivals registered in intake flow.",
      tone: "badge-navy",
    },
    {
      step: "Stage 2",
      title: "Waiting for Bed",
      count: waitingCount,
      desc: "Arrivals awaiting compatible bed & care team match.",
      tone: waitingCount > 0 ? "badge-warning" : "badge-success",
    },
    {
      step: "Stage 3",
      title: "Placement Review",
      count: pendingPlacementCount,
      desc: "AI-suggested assignments awaiting human approval.",
      tone: pendingPlacementCount > 0 ? "badge-teal" : "badge-navy",
    },
    {
      step: "Stage 4",
      title: "Admitted to Unit",
      count: admittedCount,
      desc: "Incoming arrivals placed in assigned beds & staff.",
      tone: "badge-occupied",
    },
    {
      step: "Stage 5",
      title: "Discharge Pending",
      count: openBarriersCount,
      desc: `${summary.ready_discharge_barriers} barrier(s) ready for clearance review.`,
      tone: summary.ready_discharge_barriers > 0 ? "badge-warning" : "badge-navy",
    },
    {
      step: "Stage 6",
      title: "Cleared / Released",
      count: resolvedBarriersCount,
      desc: "Discharge barriers resolved and returned to bed pool.",
      tone: "badge-success",
    },
  ];

  // Dynamic operational recommendations
  const pendingPatientIds = new Set(pendingPlacements.map((p) => p.patient_id).filter(Boolean));
  const pendingBedIds = new Set(pendingPlacements.map((p) => p.bed_id).filter(Boolean));
  const unreservedWaiting = data.patients.filter(
    (p) => p.status === "waiting" && !pendingPatientIds.has(p.id)
  );
  const canGenerateNewPlacement = unreservedWaiting.some((p) =>
    data.beds.some((b) => b.unit_id === p.target_unit && b.status === "available" && !pendingBedIds.has(b.id))
  );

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
      text: `${unreservedWaiting.length} waiting arrival${unreservedWaiting.length > 1 ? "s" : ""} can be matched to available beds.`,
      actionLabel: canAnalyzeOrGenerate ? "Generate Proposals" : "Sign In to Generate",
      onClick: () => {
        if (canAnalyzeOrGenerate) {
          void generateProposals();
        } else {
          setOperatorModalOpen(true);
        }
      },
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
      text: `${pendingProposals.length} pending proposal${pendingProposals.length > 1 ? "s" : ""} (${pendingPlacements.length} placement, ${pendingDischarges.length} discharge) await decision.`,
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
      text: "Unit queues are balanced. Run an emergency surge simulation to model sudden intake stress.",
      actionLabel: "Open Simulation",
      onClick: () => navigate("/emergency-simulation"),
      tone: "badge-success",
    });
  }

  const handleConfirmedAction = async (note?: string) => {
    if (!confirmAction) return;
    if (confirmAction.kind === "approve") {
      await approveProposal(confirmAction.proposal.id, note);
    } else {
      await rejectProposal(confirmAction.proposal.id, note);
    }
    setConfirmAction(null);
  };

  const agentOutputsByName = new Map(
    (latest_agent_run?.agents || []).map((a) => [a.agent_name, a])
  );

  const scrollToAlertsSection = () => {
    const el = document.getElementById("operational-alerts-section");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      el.focus({ preventScroll: true });
    }
  };

  return (
    <CommandLayout title="Command Center">
      <div className="page-subbar">
        <p className="page-oneliner">
          Hospital-wide synthetic bed capacity, patient journey, AI coordination, operational alerts, and human approvals.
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
                  ? "Run all 5 coordination agents without queuing proposals"
                  : disabledReason || undefined
              }
            >
              <Play size={14} /> {busy === "analyze" ? "Analyzing..." : "Run Agent Analysis"}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy !== null || !canAnalyzeOrGenerate}
              onClick={() => void generateProposals()}
              title={
                canAnalyzeOrGenerate
                  ? "Run agents and queue human-reviewable placement and discharge proposals"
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

      {/* C. Hospital Overview — 8 Clickable KPI Cards with Real Filtered Links */}
      <section className="kpi-grid-4" aria-label="Hospital Overview KPIs">
        <KpiCard
          label="Total Beds"
          value={summary.total_beds}
          description={`Synthetic capacity across ${data.units.length} units (${summary.emergency_beds} ED bays).`}
          icon={<BedDouble size={14} color="var(--primary)" />}
          accent="navy"
          onClick={() => navigate("/bed-management")}
          actionHint="Open Bed Management"
        />

        <KpiCard
          label="Occupied Beds"
          value={summary.occupied_beds}
          description={`${summary.overall_occupancy_pct}% of ${summary.total_beds} staffed beds occupied.`}
          icon={<BedDouble size={14} color="var(--occupied)" />}
          accent="occupied"
          valueColor="var(--occupied)"
          onClick={() => navigate("/bed-management?status=occupied")}
          actionHint="Filter Bed Management by occupied beds"
        />

        <KpiCard
          label="Available Beds"
          value={summary.available_beds}
          description={`${summary.available_beds} open now · ${summary.cleaning_beds} clean · ${summary.blocked_beds} blocked.`}
          icon={<BedDouble size={14} color="var(--success)" />}
          accent="success"
          valueColor={summary.available_beds > 0 ? "var(--success)" : "var(--critical)"}
          onClick={() => navigate("/bed-management?status=available")}
          actionHint="Filter Bed Management by available beds"
        />

        <KpiCard
          label="Waiting Queue"
          value={summary.waiting_patients}
          description={`Waiting placement (${summary.total_incoming_patients} total in intake log).`}
          icon={<Activity size={14} color="var(--warning)" />}
          accent="warning"
          onClick={() => navigate("/patient-flow?status=waiting")}
          actionHint="Open waiting patients in Patient Flow"
        />

        <KpiCard
          label="Active Staff"
          value={summary.active_doctors + summary.active_nurses}
          description={`${summary.active_doctors} MD · ${summary.active_nurses} RN on shift (${summary.total_doctors} MD / ${summary.total_nurses} RN).`}
          icon={<Users size={14} color="var(--teal)" />}
          accent="teal"
          onClick={() => navigate("/staff-management?availability=active")}
          actionHint="Filter Staff Management by active clinicians"
        />

        <KpiCard
          label="Ready Discharges"
          value={summary.ready_discharge_barriers}
          description={`${summary.ready_discharge_barriers} ready for review · ${activeBarriersCount} active (${openBarriersCount} open).`}
          icon={<ClipboardCheck size={14} color="var(--warning)" />}
          accent="warning"
          valueColor={summary.ready_discharge_barriers > 0 ? "var(--warning)" : "var(--text-main)"}
          onClick={() => navigate("/discharge-management")}
          actionHint="Open Discharge Management"
        />

        <KpiCard
          label="Active Alerts"
          value={derivedAlertSummary.total}
          description={`${derivedAlertSummary.critical} critical · ${derivedAlertSummary.warning} warning across 5 categories.`}
          icon={<AlertTriangle size={14} color={derivedAlertSummary.critical > 0 ? "var(--critical)" : "var(--warning)"} />}
          accent={derivedAlertSummary.critical > 0 ? "critical" : derivedAlertSummary.warning > 0 ? "warning" : "teal"}
          valueColor={derivedAlertSummary.critical > 0 ? "var(--critical)" : "var(--text-main)"}
          onClick={scrollToAlertsSection}
          actionHint="Jump to Operational Alerts preview below"
        />

        <KpiCard
          label="Pending Approvals"
          value={summary.pending_proposals}
          description={`${pendingPlacements.length} placement · ${pendingDischarges.length} discharge awaiting review.`}
          icon={<CheckCircle2 size={14} color={summary.pending_proposals > 0 ? "var(--warning)" : "var(--teal)"} />}
          accent={summary.pending_proposals > 0 ? "warning" : "teal"}
          valueColor={summary.pending_proposals > 0 ? "var(--warning)" : "var(--text-main)"}
          onClick={() => navigate("/ai-agents")}
          actionHint="Open AI Agents and proposal queue"
        />
      </section>

      {/* E. Patient Flow Overview */}
      <section className="card dashboard-section" aria-label="Patient Flow Overview">
        <div className="card-header">
          <h2 className="card-title">
            <Activity size={16} color="var(--teal)" /> Patient Flow Overview
          </h2>
          <button type="button" className="btn btn-sm" onClick={() => navigate("/patient-flow")}>
            Open Patient Queue <ArrowRight size={13} />
          </button>
        </div>
        <div className="flow-sequence">
          {flowStages.map((stage) => (
            <div key={stage.title} className="flow-stage-card">
              <div className="flow-stage-top">
                <span className="flow-stage-step">{stage.step}</span>
                <span className={`badge ${stage.tone}`}>{stage.count}</span>
              </div>
              <div className="flow-stage-count">{stage.count}</div>
              <div className="flow-stage-title">{stage.title}</div>
              <div className="flow-stage-desc">{stage.desc}</div>
            </div>
          ))}
        </div>
      </section>

      {/* D. Bed Occupancy Overview + Pending Human Approvals */}
      <div className="grid-2-main dashboard-section">
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <BedDouble size={16} color="var(--teal)" /> Bed Occupancy Overview
            </h2>
            <button type="button" className="btn btn-sm" onClick={() => navigate("/bed-management")}>
              Inspect Bed Map <ArrowRight size={13} />
            </button>
          </div>
          <HospitalOccupancyOverview summary={summary} />
          <UnitCapacityChart
            units={data.units}
            beds={data.beds}
            loading={loading}
            error={errorMsg}
            onSelectUnit={(unitId) => navigate(`/bed-management?unit=${unitId}`)}
          />
        </section>

        {/* Pending Human Approvals */}
        <section id="pending-approvals-section" className="card">
          <div className="card-header">
            <h2 className="card-title">
              <CheckCircle2 size={16} color="var(--teal)" /> Pending Human Approvals
            </h2>
            <span className={`badge ${pendingProposals.length > 0 ? "badge-warning" : "badge-success"}`}>
              {pendingProposals.length} Pending
            </span>
          </div>

          {pendingProposals.length === 0 ? (
            <div style={{ padding: "8px 0" }}>
              <p style={{ margin: "0 0 12px", color: "var(--text-muted)", fontSize: "0.85rem" }}>
                No proposals awaiting review. Authorized coordinators can generate placement and discharge proposals
                from the current queue.
              </p>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busy !== null || !canAnalyzeOrGenerate}
                onClick={() => void generateProposals()}
                title={
                  canAnalyzeOrGenerate
                    ? "Generate placement and discharge proposals"
                    : disabledReason || undefined
                }
              >
                <Sparkles size={14} /> {busy === "generate" ? "Generating..." : "Generate Proposals"}
              </button>
              {disabledReason && (
                <div className="inline-disabled-reason" style={{ marginTop: 8 }}>
                  <Lock size={12} /> {disabledReason}
                </div>
              )}
            </div>
          ) : (
            <div className="stack" style={{ gap: 10 }}>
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
            <div style={{ marginTop: 16 }}>
              <div style={{ fontSize: "0.76rem", fontWeight: 700, color: "var(--text-muted)", marginBottom: 8 }}>
                DECISION HISTORY ({reviewedProposals.length})
              </div>
              <div className="stack" style={{ gap: 8, maxHeight: 460, overflowY: "auto", paddingRight: 4 }}>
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
        </section>
      </div>

      {/* Patient Queue & Configured Staff Workload Charts */}
      <div className="grid-2 dashboard-section" aria-label="Operational Flow and Staff Workload Charts">
        <SectionCard
          title="Patient Flow Distribution"
          icon={<Activity size={16} color="var(--teal)" />}
          actions={
            <button type="button" className="btn btn-sm" onClick={() => navigate("/patient-flow")}>
              Patient Queue <ArrowRight size={13} />
            </button>
          }
        >
          <PatientFlowChart
            patients={data.patients}
            loading={loading}
            error={errorMsg}
            onSelectFlow={(acuity, status) =>
              navigate(
                status
                  ? `/patient-flow?acuity=${acuity}&status=${status}`
                  : `/patient-flow?acuity=${acuity}`
              )
            }
          />
        </SectionCard>

        <SectionCard
          title="Configured Workload Capacity"
          icon={<Users size={16} color="var(--teal)" />}
          actions={
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => navigate("/staff-management?availability=active")}
            >
              Active Staff <ArrowRight size={13} />
            </button>
          }
        >
          <StaffWorkloadChart
            units={data.units}
            staff={data.staff}
            loading={loading}
            error={errorMsg}
            onSelectStaffFilter={(unitId, role) =>
              navigate(
                role
                  ? `/staff-management?unit=${unitId}&role=${role}&availability=active`
                  : `/staff-management?unit=${unitId}&availability=active`
              )
            }
          />
        </SectionCard>
      </div>

      {/* Session-Only Surge Comparison Chart (from CareGridContext client state) */}
      <div className="dashboard-section" aria-label="Surge Capacity Comparison">
        <SectionCard
          title="Surge Capacity Comparison"
          icon={<Flame size={16} color="var(--teal)" />}
          actions={
            <button type="button" className="btn btn-sm" onClick={() => navigate("/emergency-simulation")}>
              Open Surge Simulation <ArrowRight size={13} />
            </button>
          }
        >
          <SurgeComparisonChart
            simResult={simResult}
            loading={busy === "simulating"}
            error={simError}
          />
        </SectionCard>
      </div>

      {/* F. Department / Unit Overview (Full-width structured table) */}
      <section className="card dashboard-section" aria-label="Department and Unit Overview">
        <div className="card-header">
          <h2 className="card-title">
            <Users size={16} color="var(--teal)" /> Department / Unit Overview
          </h2>
          <button type="button" className="btn btn-sm" onClick={() => navigate("/staff-management")}>
            Staff Directory <ArrowRight size={13} />
          </button>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Unit</th>
                <th>Total Beds</th>
                <th>Occupied</th>
                <th>Available</th>
                <th>Turnover / Blocked</th>
                <th>Staffing Availability (Active)</th>
                <th>Operational Status</th>
              </tr>
            </thead>
            <tbody>
              {data.units.map((u) => {
                const unitStaff = data.staff.filter((s) => s.unit_id === u.id);
                const activeMds = unitStaff.filter((s) => s.role === "doctor" && s.active).length;
                const totalMds = unitStaff.filter((s) => s.role === "doctor").length;
                const activeRns = unitStaff.filter((s) => s.role === "nurse" && s.active).length;
                const totalRns = unitStaff.filter((s) => s.role === "nurse").length;
                const unitStatus =
                  u.available_beds === 0
                    ? { label: "At Capacity", cls: "badge-critical" }
                    : u.available_beds === 1
                    ? { label: "Tight Capacity", cls: "badge-warning" }
                    : { label: "Balanced", cls: "badge-success" };

                return (
                  <tr key={u.id}>
                    <td>
                      <div style={{ fontWeight: 700 }}>{u.name}</div>
                      <div style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                        Acuity {u.compatible_acuity_min}&ndash;{u.compatible_acuity_max}
                        {u.is_emergency ? " · Emergency Dept" : ""}
                      </div>
                    </td>
                    <td><strong className="num">{u.total_beds}</strong></td>
                    <td className="num">
                      {u.occupied_beds} <span style={{ color: "var(--text-muted)", fontSize: "0.76rem" }}>({u.occupancy_pct}%)</span>
                    </td>
                    <td className="num">
                      <strong style={{ color: u.available_beds > 0 ? "var(--success)" : "var(--critical)" }}>
                        {u.available_beds}
                      </strong>
                    </td>
                    <td className="num" style={{ color: "var(--text-muted)", fontSize: "0.81rem" }}>
                      {u.cleaning_beds} clean · {u.blocked_beds} blocked
                    </td>
                    <td>
                      <span className="badge badge-navy">{activeMds}/{totalMds} MD</span>{" "}
                      <span className="badge badge-teal">{activeRns}/{totalRns} RN</span>
                    </td>
                    <td>
                      <span className={`badge ${unitStatus.cls}`}>{unitStatus.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Latest Agent Run Summary Panel */}
      <SectionCard
        title="Latest Agent Run"
        icon={<Clock size={16} color="var(--teal)" />}
        subtitle="Last persisted 5-agent coordination snapshot from the backend."
        className="dashboard-section"
        actions={
          latest_agent_run && latestRunStatus ? (
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <StatusBadge
                tone={
                  latestRunStatus === "COMPLETED"
                    ? "success"
                    : latestRunStatus === "FAILED"
                    ? "critical"
                    : "warning"
                }
              >
                {latestRunStatus}
              </StatusBadge>
              <StatusBadge tone="navy">{latest_agent_run.run_id}</StatusBadge>
            </div>
          ) : undefined
        }
      >
        {loading && !latest_agent_run ? (
          <StateNotice kind="loading" message="Loading latest agent run summary..." />
        ) : errorMsg && !latest_agent_run ? (
          <StateNotice kind="error" title="Unable to load latest agent run" message={errorMsg} />
        ) : !latest_agent_run ? (
          <StateNotice
            kind="empty"
            title="No agent run recorded"
            message="No persisted 5-agent coordination cycle exists yet. Authorized coordinators can run analysis above."
          />
        ) : (
          <div className="stack" style={{ gap: 10 }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <StatusBadge tone="navy">
                Orchestration: {latest_agent_run.orchestration_mode}
              </StatusBadge>
              <StatusBadge tone="teal">
                Solver: {latest_agent_run.optimizer_mode}
              </StatusBadge>
              <StatusBadge>
                Summary: {latest_agent_run.llm_mode}
              </StatusBadge>
              <StatusBadge tone={alerts.length > 0 ? "warning" : "success"}>
                Alerts: {alerts.length} ({criticalAlertsCount} critical · {warningAlertsCount} warning · {infoAlertsCount} info)
              </StatusBadge>
              <span className="num" style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginLeft: "auto" }}>
                Timestamp: {latest_agent_run.timestamp.replace("T", " ").replace("+00:00", "Z")}
              </span>
            </div>
            {latest_agent_run.llm_summary && (
              <div style={{ fontSize: "0.83rem", color: "var(--text-main)", lineHeight: 1.45 }}>
                {latest_agent_run.llm_summary}
              </div>
            )}
          </div>
        )}
      </SectionCard>

      {/* G. AI Intelligence Center */}
      <section className="card dashboard-section" aria-label="AI Intelligence Center">
        <div className="card-header">
          <h2 className="card-title">
            <Bot size={16} color="var(--teal)" /> AI Intelligence Center
          </h2>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="badge badge-navy">Orchestrator: {runtime_modes.orchestration}</span>
            <span className="badge badge-teal">Solver: {runtime_modes.optimizer}</span>
            <button type="button" className="btn btn-sm" onClick={() => navigate("/ai-agents")}>
              Full Workflow View <ArrowRight size={13} />
            </button>
          </div>
        </div>

        <div className="governance-banner">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
            <ShieldCheck size={16} color="var(--teal)" />
            <span>
              <strong>Advisory AI vs Approved Execution:</strong> CareGrid agents generate constraint-checked
              operational suggestions only. No clinical decisions or live bed assignments occur without explicit
              approval from an authorized human operator.
            </span>
          </span>
        </div>

        <div className="ai-intel-grid">
          {Object.entries(AGENT_ADMIN_DESCRIPTIONS).map(([key, meta], idx) => {
            const output = agentOutputsByName.get(key);
            return (
              <article key={key} className="ai-intel-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  <span style={{ fontSize: "0.68rem", fontWeight: 700, color: "var(--teal)", textTransform: "uppercase" }}>
                    Agent {idx + 1}
                  </span>
                  <span
                    className={`badge ${
                      !output
                        ? "badge-navy"
                        : output.status === "failed"
                        ? "badge-critical"
                        : output.status === "skipped"
                        ? "badge-warning"
                        : "badge-success"
                    }`}
                  >
                    {output ? output.status.toUpperCase() : "READY"}
                  </span>
                </div>
                <strong style={{ fontSize: "0.88rem", color: "var(--text-main)" }}>{meta.label}</strong>
                <div style={{ fontSize: "0.77rem", color: "var(--text-main)", fontWeight: 500 }}>{meta.purpose}</div>
                <div style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>{meta.explanation}</div>
                {output && (
                  <div
                    style={{
                      marginTop: "auto",
                      paddingTop: 8,
                      borderTop: "1px solid var(--border)",
                      fontSize: "0.74rem",
                      color: "var(--primary)",
                    }}
                  >
                    <strong>Latest output:</strong> {output.summary}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {/* H. Operational Alerts Preview + Shift Handover Summary */}
      <div className="grid-2-main dashboard-section">
        <div id="operational-alerts-section" tabIndex={-1} style={{ outline: "none" }}>
          <SectionCard
            title={`Active Operational Alerts (${derivedAlertSummary.total})`}
            icon={<ShieldAlert size={16} color="var(--warning)" />}
            subtitle="Highest-priority snapshot alerts derived by shared Operational Alerts rules."
            actions={
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => navigate("/operational-alerts")}
              >
                Open Operational Alerts <ArrowRight size={13} />
              </button>
            }
          >
            {loading && !data ? (
              <StateNotice kind="loading" message="Deriving operational alerts..." />
            ) : errorMsg && derivedAlerts.length === 0 ? (
              <StateNotice kind="error" title="Unable to load alerts" message={errorMsg} />
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  <StatusBadge tone="navy">Active: {derivedAlertSummary.total}</StatusBadge>
                  <StatusBadge tone={derivedAlertSummary.critical > 0 ? "critical" : "success"}>
                    Critical: {derivedAlertSummary.critical}
                  </StatusBadge>
                  <StatusBadge tone={derivedAlertSummary.warning > 0 ? "warning" : "success"}>
                    Warning: {derivedAlertSummary.warning}
                  </StatusBadge>
                  <StatusBadge tone="teal">Info: {derivedAlertSummary.info}</StatusBadge>
                </div>

                {highestPriorityAlerts.length === 0 ? (
                  <StateNotice
                    kind="empty"
                    title="No active operational alerts"
                    message="All five operational alert categories are within configured thresholds."
                  />
                ) : (
                  <div className="stack" style={{ gap: 8 }}>
                    {highestPriorityAlerts.map((al) => {
                      const tone =
                        al.severity === "critical"
                          ? "critical"
                          : al.severity === "warning"
                          ? "warning"
                          : "teal";
                      return (
                        <div key={al.id} className={`alert-row alert-${al.severity}`}>
                          <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginBottom: 3 }}>
                              <strong>{al.title}</strong>
                              <StatusBadge tone={tone}>{al.severity.toUpperCase()}</StatusBadge>
                              <StatusBadge tone="navy">{al.categoryLabel}</StatusBadge>
                              <StatusBadge tone="teal">{al.unitName}</StatusBadge>
                            </div>
                            <div style={{ fontSize: "0.8rem", marginBottom: 6 }}>{al.reason}</div>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => navigate(al.linkTo)}
                            >
                              {al.linkLabel} <ArrowRight size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    {derivedAlerts.length > highestPriorityAlerts.length && (
                      <div style={{ fontSize: "0.77rem", color: "var(--text-muted)" }}>
                        Showing top {highestPriorityAlerts.length} of {derivedAlerts.length} active operational alerts.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </SectionCard>
        </div>

        <SectionCard
          title="Shift Handover Summary"
          icon={<FileText size={16} color="var(--teal)" />}
          subtitle="Deterministic operational snapshot and next-shift priorities."
          actions={
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => navigate("/shift-handover")}
            >
              Open Shift Handover <ArrowRight size={13} />
            </button>
          }
        >
          {handoverBriefing ? (
            <div className="stack" style={{ gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                <StatusBadge tone="navy">
                  Patients: {handoverBriefing.snapshot.totalPatients} ({handoverBriefing.snapshot.waitingPatients} waiting)
                </StatusBadge>
                <StatusBadge tone={handoverBriefing.snapshot.availableBeds > 0 ? "success" : "critical"}>
                  Available Beds: {handoverBriefing.snapshot.availableBeds}
                </StatusBadge>
                <StatusBadge tone="occupied">
                  Occupied: {handoverBriefing.snapshot.occupiedBeds}/{handoverBriefing.snapshot.totalBeds}
                </StatusBadge>
                <StatusBadge tone="teal">
                  Active Staff: {handoverBriefing.snapshot.activeStaff}
                </StatusBadge>
                <StatusBadge tone={handoverBriefing.snapshot.unresolvedBarriers > 0 ? "warning" : "success"}>
                  Barriers: {handoverBriefing.snapshot.unresolvedBarriers} open
                </StatusBadge>
              </div>

              <div>
                <div className="handover-section-label">Active Pending Groups</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {handoverBriefing.pendingGroups
                    .filter((g) => g.alerts.length > 0)
                    .map((g) => (
                      <span key={g.category} className="badge badge-warning">
                        {g.label}: {g.alerts.length}
                      </span>
                    ))}
                  {handoverBriefing.pendingGroups.every((g) => g.alerts.length === 0) && (
                    <span className="badge badge-success">No active pending items</span>
                  )}
                </div>
              </div>

              <div>
                <div className="handover-section-label">Top Next-Shift Priorities</div>
                <ul className="handover-bullets">
                  {handoverBriefing.priorities.slice(0, 3).map((p) => (
                    <li key={p.id}>{p.text}</li>
                  ))}
                </ul>
              </div>
            </div>
          ) : (
            <StateNotice kind="empty" title="Handover unavailable" message="Operational snapshot not loaded yet." />
          )}
        </SectionCard>
      </div>

      {/* I. Recommended Next Actions */}
      <SectionCard
        title="Recommended Next Actions"
        icon={<Compass size={16} color="var(--teal)" />}
        className="dashboard-section"
      >
        <div className="stack" style={{ gap: 8 }}>
          {recommendations.map((rec, idx) => (
            <div key={idx} className="rec-row">
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span className={`badge ${rec.tone}`}>{idx + 1}</span>
                <span>{rec.text}</span>
              </div>
              <button type="button" className="btn btn-sm btn-primary" onClick={rec.onClick}>
                {rec.actionLabel}
              </button>
            </div>
          ))}
        </div>
      </SectionCard>

      {/* Authenticated Recent Audit Activity (strictly hidden when audit_logs_restricted is true) */}
      {!data.audit_logs_restricted && (
        <SectionCard
          title="Recent Audit Activity"
          icon={<FileClock size={16} color="var(--teal)" />}
          subtitle="Admin and Approver view — latest 5 immutable audit entries."
          actions={
            <button type="button" className="btn btn-sm" onClick={() => navigate("/audit-logs")}>
              Full Audit Log <ArrowRight size={13} />
            </button>
          }
          className="dashboard-section"
        >
          {loading && data.audit_logs.length === 0 ? (
            <StateNotice kind="loading" message="Loading recent audit activity..." />
          ) : errorMsg && data.audit_logs.length === 0 ? (
            <StateNotice kind="error" title="Unable to load audit activity" message={errorMsg} />
          ) : data.audit_logs.length === 0 ? (
            <StateNotice
              kind="empty"
              title="No audit activity recorded"
              message="No operational audit events have been logged for this hospital yet."
            />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Event</th>
                    <th>Actor</th>
                    <th>Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {data.audit_logs.slice(0, 5).map((log) => (
                    <tr key={log.id}>
                      <td className="num cell-nowrap" style={{ fontSize: "0.76rem", color: "var(--text-muted)" }}>
                        {log.timestamp.replace("T", " ").replace("+00:00", "Z")}
                      </td>
                      <td className="cell-nowrap"><StatusBadge tone="navy">{log.event_type}</StatusBadge></td>
                      <td style={{ fontWeight: 600 }}>{log.actor}</td>
                      <td style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>{log.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      {/* Confirmation Dialog for Approve / Reject */}
      <ConfirmModal
        open={confirmAction !== null}
        variant={confirmAction?.kind || "approve"}
        busy={busy !== null}
        title={confirmProps?.title || "Confirm Decision"}
        description={confirmProps?.description || ""}
        confirmLabel={confirmProps?.confirmLabel || "Confirm"}
        noteLabel="Operator Decision Note"
        details={confirmProps?.details}
        onConfirm={(note) => void handleConfirmedAction(note)}
        onCancel={() => setConfirmAction(null)}
      />

      {/* Proposal View Details Modal */}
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
