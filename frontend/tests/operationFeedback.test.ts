import assert from "node:assert/strict";
import test from "node:test";
import {
  COORDINATOR_ACTION_DISABLED_REASON,
  STALE_SESSION_PUBLIC_DEMO_NOTICE,
  formatAgentAnalysisFeedback,
  formatApiErrorMessage,
  formatProposalGenerationFeedback,
  formatQueueDischargesFeedback,
  getCoordinatorActionDisabledReason,
  getDemoRoleLandingPath,
  groupAlertsBySeverity,
  isLocalDemoLoginVisible,
  loadDashboardWithStaleFallback,
  resolveAlertDestination,
  shouldClearErrorOnRefreshSuccess,
} from "../src/utils/operationFeedback.ts";
import type { DashboardData, Patient, Proposal, SummaryMetrics } from "../src/types.ts";
import { buildProposalConfirmDetails, buildProposalDetailRows } from "../src/utils/proposalDetails.ts";

function makeDashboard(overrides?: {
  summary?: Partial<SummaryMetrics>;
  proposals?: Proposal[];
  demo_mode?: boolean;
  demo_login_enabled?: boolean;
}): DashboardData {
  const summary: SummaryMetrics = {
    total_beds: 30,
    emergency_beds: 5,
    available_beds: 0,
    occupied_beds: 28,
    cleaning_beds: 1,
    blocked_beds: 1,
    overall_occupancy_pct: 93.3,
    waiting_patients: 1,
    total_incoming_patients: 12,
    active_doctors: 7,
    total_doctors: 8,
    active_nurses: 14,
    total_nurses: 15,
    pending_proposals: 0,
    ready_discharge_barriers: 0,
    ...(overrides?.summary || {}),
  };
  return {
    hospital_id: "HOSP-DEMO-01",
    demo_mode: overrides?.demo_mode ?? true,
    demo_login_enabled: overrides?.demo_login_enabled ?? false,
    access_mode: "public_readonly_demo",
    audit_logs_restricted: true,
    data_sources_present: ["SYNTHETIC_DEMO"],
    disclaimer: "SYNTHETIC DEMO DATA ONLY",
    runtime_modes: {
      orchestration: "langgraph",
      optimizer: "ortools",
      llm_summary: "deterministic_fallback",
    },
    summary,
    units: [],
    beds: [],
    patients: [],
    staff: [],
    discharge_barriers: [],
    proposals: overrides?.proposals || [],
    audit_logs: [],
    latest_agent_run: null,
  };
}

function makeProposal(id: string, type: "placement" | "discharge_clearance", status: "pending" | "approved" = "pending"): Proposal {
  return {
    id,
    proposal_type: type,
    status,
    patient_id: type === "placement" ? "PT-101" : null,
    patient_code: "SYN-PT-101",
    bed_id: "ED-04",
    doctor_id: type === "placement" ? "DOC-ED-1" : null,
    doctor_name: type === "placement" ? "Dr. ED-Alpha (Demo)" : null,
    nurse_id: type === "placement" ? "RN-ED-1" : null,
    nurse_name: type === "placement" ? "RN ED-01 (Demo)" : null,
    barrier_id: type === "discharge_clearance" ? "DB-01" : null,
    target_unit: "ED",
    priority_score: 5000,
    rationale: "Synthetic test proposal",
    agent_source: "bed_manager",
    constraints_checked: [],
    created_at: "2026-12-15T00:00:00Z",
    decided_at: null,
    decided_by: null,
    decision_note: null,
  };
}

test("action error stays visible across refresh() until dismissed or next action starts", () => {
  assert.equal(shouldClearErrorOnRefreshSuccess("action", false), false);
  assert.equal(shouldClearErrorOnRefreshSuccess("action", true), false);
  assert.equal(shouldClearErrorOnRefreshSuccess("load", false), true);
  assert.equal(shouldClearErrorOnRefreshSuccess("load", true), false);
});

test("API error formatter preserves real HTTP 401/403/409/500 messages", () => {
  assert.equal(
    formatApiErrorMessage(401, { detail: "Authentication required." }),
    "HTTP 401: Authentication required."
  );
  assert.equal(
    formatApiErrorMessage(403, { detail: "Permission denied: role 'APPROVER' cannot perform this action." }),
    "HTTP 403: Permission denied: role 'APPROVER' cannot perform this action."
  );
  assert.equal(
    formatApiErrorMessage(409, { detail: "Proposal PR-1 cannot be approved (current status=approved)." }),
    "HTTP 409: Proposal PR-1 cannot be approved (current status=approved)."
  );
  assert.equal(
    formatApiErrorMessage(500, null, "Internal Server Error"),
    "HTTP 500: Internal Server Error"
  );
});

test("0-proposal message reports real available bed and ready barrier counts without inventing reasons", () => {
  const before = makeDashboard();
  const after = makeDashboard();
  const msg = formatProposalGenerationFeedback(before, after);

  assert.match(msg, /^0 new proposals generated:/);
  assert.match(msg, /0 available beds across all units \(28 occupied, 1 cleaning, 1 blocked\)/);
  assert.match(msg, /0 ready discharge barriers eligible for clearance proposals/);
});

test("non-zero proposal feedback reports exact newly created proposal counts", () => {
  const before = makeDashboard({ proposals: [makeProposal("PR-OLD", "placement", "approved")] });
  const after = makeDashboard({
    summary: { available_beds: 2, ready_discharge_barriers: 1, pending_proposals: 2 },
    proposals: [
      makeProposal("PR-OLD", "placement", "approved"),
      makeProposal("PR-NEW-1", "placement", "pending"),
      makeProposal("PR-NEW-2", "discharge_clearance", "pending"),
    ],
  });
  const msg = formatProposalGenerationFeedback(before, after);

  assert.equal(
    msg,
    "Generated 2 new proposals for human review (1 placement, 1 discharge clearance)."
  );
});

test("disabled reason exposes visible Coordinator/Admin message for locked roles", () => {
  assert.equal(
    getCoordinatorActionDisabledReason(false),
    COORDINATOR_ACTION_DISABLED_REASON
  );
  assert.equal(
    getCoordinatorActionDisabledReason(false),
    "Log in as Coordinator or Admin to run this"
  );
  assert.equal(getCoordinatorActionDisabledReason(true), null);
});

test("stale or revoked session 401 on GET /api/dashboard clears auth and retries once as anonymous", async () => {
  const calls: boolean[] = [];
  let sessionCleared = 0;

  const outcome = await loadDashboardWithStaleFallback(
    async (anonymous = false) => {
      calls.push(anonymous);
      if (!anonymous) {
        const err = new Error("HTTP 401: Session has been revoked.") as Error & { status: number };
        err.status = 401;
        throw err;
      }
      return makeDashboard();
    },
    () => {
      sessionCleared += 1;
    }
  );

  assert.deepEqual(calls, [false, true]);
  assert.equal(sessionCleared, 1);
  assert.equal(outcome.recoveredFromExpiredSession, true);
  assert.equal(outcome.data.access_mode, "public_readonly_demo");
  assert.equal(STALE_SESSION_PUBLIC_DEMO_NOTICE, "Your session expired. Showing the public demo.");
});

test("stale session fallback retries only once and propagates non-demo 401 failures", async () => {
  let attempts = 0;
  await assert.rejects(
    () =>
      loadDashboardWithStaleFallback(
        async () => {
          attempts += 1;
          const err = new Error("HTTP 401: Authentication required.") as Error & { status: number };
          err.status = 401;
          throw err;
        },
        () => {}
      ),
    /Authentication required/
  );
  assert.equal(attempts, 2);
});

test("alert destination mapping and severity grouping match backend alert types", () => {
  const alerts = [
    {
      severity: "warning" as const,
      unit_id: "ICU",
      title: "Intensive Care Unit Physician Bandwidth Tight",
      message: "Only 0 remaining physician slot(s).",
    },
    {
      severity: "critical" as const,
      unit_id: "ED",
      title: "Emergency Department Capacity Bottleneck",
      message: "0 available bed(s).",
    },
    {
      severity: "info" as const,
      unit_id: null,
      title: "Discharge Capacity Unlock Available",
      message: "1 discharge barrier(s) ready.",
    },
  ];

  assert.deepEqual(resolveAlertDestination(alerts[1]), {
    to: "/bed-management?unit=ED",
    label: "Inspect Unit Beds",
  });
  assert.deepEqual(resolveAlertDestination(alerts[0]), {
    to: "/staff-management?unit=ICU&role=doctor&availability=active",
    label: "Inspect Unit Doctors",
  });
  assert.deepEqual(resolveAlertDestination(alerts[2]), {
    to: "/discharge-management?status=ready_for_review",
    label: "Review Discharges",
  });

  const grouped = groupAlertsBySeverity(alerts);
  assert.deepEqual(
    grouped.map((g) => g.severity),
    ["critical", "warning", "info"]
  );
  assert.equal(grouped[0].alerts.length, 1);
  assert.equal(grouped[1].alerts.length, 1);
  assert.equal(grouped[2].alerts.length, 1);
});

test("local demo login UI visibility fails closed unless backend and Vite flag both enable it", () => {
  const backendEnabled = makeDashboard({ demo_mode: true, demo_login_enabled: true });
  const backendDisabled = makeDashboard({ demo_mode: true, demo_login_enabled: false });
  const demoOff = makeDashboard({ demo_mode: false, demo_login_enabled: false });

  assert.equal(isLocalDemoLoginVisible(backendEnabled, "1"), true);
  assert.equal(isLocalDemoLoginVisible(backendEnabled, "true"), true);
  assert.equal(isLocalDemoLoginVisible(backendEnabled, "0"), false);
  assert.equal(isLocalDemoLoginVisible(backendEnabled, undefined), false);
  assert.equal(isLocalDemoLoginVisible(backendDisabled, "1"), false);
  assert.equal(isLocalDemoLoginVisible(demoOff, "1"), false);
  assert.equal(isLocalDemoLoginVisible(null, "1"), false);

  assert.equal(getDemoRoleLandingPath("ADMIN"), "/");
  assert.equal(getDemoRoleLandingPath("APPROVER"), "/ai-agents");
  assert.equal(getDemoRoleLandingPath("COORDINATOR"), "/patient-flow");
  assert.equal(getDemoRoleLandingPath("VIEWER"), "/");
});

test("agent analysis feedback reports real run ID, execution modes, and alert count", () => {
  const dash = makeDashboard();
  dash.latest_agent_run = {
    run_id: "RUN-42",
    timestamp: "2026-12-17T00:00:00Z",
    orchestration_mode: "langgraph",
    optimizer_mode: "ortools",
    llm_mode: "deterministic_local",
    llm_summary: null,
    agents: [],
    alerts: [
      { severity: "warning", title: "Tight capacity", message: "1 unit near capacity", unit_id: "ED" },
      { severity: "info", title: "Discharge ready", message: "1 barrier ready", unit_id: "MED" },
    ],
  };
  assert.equal(
    formatAgentAnalysisFeedback(dash),
    "Agent cycle RUN-42 completed (langgraph / ortools) with 2 operational alerts."
  );

  dash.latest_agent_run = {
    run_id: "RUN-43",
    timestamp: "2026-12-17T00:00:00Z",
    status: "failed",
    failed_agent: "bed_manager",
    failure_reason: "Simulated solver failure",
    orchestration_mode: "langgraph",
    optimizer_mode: "ortools",
    llm_mode: "deterministic_local",
    llm_summary: null,
    agents: [],
    alerts: [],
  };
  assert.equal(
    formatAgentAnalysisFeedback(dash),
    "Agent cycle RUN-43 failed in bed_manager: Simulated solver failure"
  );

  dash.latest_agent_run = null;
  assert.equal(
    formatAgentAnalysisFeedback(dash),
    "5-agent workflow analysis completed."
  );
});

test("queue ready discharges feedback reports queued and categorized skip counts", () => {
  const base = makeDashboard();
  const queuedItem = {
    barrier_id: "DB-01",
    bed_id: "MED-01",
    unit_id: "MED",
    patient_code: "PT-01",
    barrier_type: "transport",
    barrier_status: "ready_for_review",
    outcome: "queued" as const,
    category: "queued" as const,
    reason: "Queued discharge clearance proposal PR-10 for human review.",
    proposal_id: "PR-10",
  };
  const unresolvedItem = {
    barrier_id: "DB-02",
    bed_id: "ED-01",
    unit_id: "ED",
    patient_code: "PT-02",
    barrier_type: "lab",
    barrier_status: "active",
    outcome: "skipped" as const,
    category: "unresolved_barrier" as const,
    reason: "Skipped due to unresolved operational barrier.",
    proposal_id: null,
  };
  assert.equal(
    formatQueueDischargesFeedback({
      dashboard: base,
      queued: [queuedItem],
      skipped: [unresolvedItem],
      already_queued: [],
      unresolved_barrier: [unresolvedItem],
      ineligible: [],
      failed: [],
    }),
    "Queued 1 discharge clearance proposal for human approval (1 unresolved barrier)."
  );

  assert.equal(
    formatQueueDischargesFeedback({
      dashboard: base,
      queued: [],
      skipped: [],
      already_queued: [],
      unresolved_barrier: [],
      ineligible: [],
      failed: [],
    }),
    "0 discharge clearance proposals queued (no eligible barriers found)."
  );
});

test("buildProposalDetailRows includes acuity, waiting info, reviewer role, and audit record from real data", () => {
  const patients: Patient[] = [
    {
      id: "PT-104",
      synthetic_code: "SYN-PT-104",
      acuity_level: 1,
      acuity_label: "Tier 1 (Critical)",
      wait_minutes: 36,
      target_unit: "ICU",
      arrival_type: "ED Transfer",
      status: "waiting",
      assigned_bed_id: null,
      assigned_doctor_id: null,
      assigned_nurse_id: null,
      operational_note: "Needs ICU monitoring bed",
    },
  ];
  const placement: Proposal = {
    id: "PROP-100",
    proposal_type: "placement",
    status: "approved",
    patient_id: "PT-104",
    patient_code: "SYN-PT-104",
    bed_id: "ICU-05",
    doctor_id: "DOC-ICU-1",
    doctor_name: "Dr. ICU-Alpha",
    nurse_id: "RN-ICU-1",
    nurse_name: "RN ICU-01",
    barrier_id: null,
    target_unit: "ICU",
    priority_score: 5108,
    rationale: "OR-Tools matched patient",
    agent_source: "langgraph+ortools",
    constraints_checked: ["patient_waiting", "bed_available"],
    created_at: "2026-12-17T10:00:00+00:00",
    decided_at: "2026-12-17T10:05:00+00:00",
    decided_by: "Demo Operations Approver (Demo)",
    reviewer_role: "APPROVER",
    decision_note: "Verified unit acuity",
    audit_event_id: 99,
    audit_summary: "Approved placement PROP-100",
  };
  const rows = buildProposalDetailRows(placement, patients);
  const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]));
  assert.equal(byLabel["Proposal ID"], "PROP-100");
  assert.equal(byLabel["Patient ID / Code"], "PT-104 (SYN-PT-104)");
  assert.equal(byLabel["Acuity & Waiting Info"], "Tier 1 (Critical) · 36 min wait · ED Transfer");
  assert.equal(byLabel["Reviewer & Role"], "Demo Operations Approver (Demo) (APPROVER)");
  assert.equal(byLabel["Audit Record"], "#99 — Approved placement PROP-100");

  const dischargeConfirm = buildProposalConfirmDetails("approve", {
    ...placement,
    id: "PROP-200",
    proposal_type: "discharge_clearance",
    status: "pending",
    patient_id: null,
    patient_code: "OCC-201",
    barrier_id: "DB-01",
    bed_id: "ICU-01",
    doctor_id: null,
    doctor_name: null,
    nurse_id: null,
    nurse_name: null,
    decided_at: null,
    decided_by: null,
    reviewer_role: null,
    decision_note: null,
    audit_event_id: null,
    audit_summary: null,
  });
  assert.equal(dischargeConfirm.confirmLabel, "Confirm & Clear Bed");
  assert.match(dischargeConfirm.description, /without making a clinical discharge decision/i);
  assert.ok(dischargeConfirm.details.some((d) => d.label === "Discharge Barrier" && d.value === "DB-01"));
});
