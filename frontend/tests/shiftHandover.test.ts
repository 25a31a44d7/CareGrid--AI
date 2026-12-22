import assert from "node:assert/strict";
import test from "node:test";
import { buildShiftHandoverBriefing } from "../src/utils/shiftHandover.ts";
import type { DashboardData } from "../src/types.ts";

function makeHandoverDashboard(overrides?: { balanced?: boolean }): DashboardData {
  const balanced = Boolean(overrides?.balanced);
  return {
    disclaimer: "SYNTHETIC DEMO DATA ONLY",
    hospital_id: "HOSP-DEMO-01",
    demo_mode: true,
    demo_login_enabled: true,
    access_mode: "public_readonly_demo",
    audit_logs_restricted: false,
    data_sources_present: ["SYNTHETIC_DEMO"],
    runtime_modes: {
      orchestration: "langgraph",
      optimizer: "ortools",
      llm_summary: "deterministic_local",
    },
    summary: balanced
      ? {
          total_beds: 10,
          emergency_beds: 5,
          available_beds: 6,
          occupied_beds: 4,
          cleaning_beds: 0,
          blocked_beds: 0,
          overall_occupancy_pct: 40,
          waiting_patients: 0,
          total_incoming_patients: 1,
          active_doctors: 2,
          total_doctors: 2,
          active_nurses: 2,
          total_nurses: 2,
          pending_proposals: 0,
          ready_discharge_barriers: 0,
        }
      : {
          total_beds: 10,
          emergency_beds: 5,
          available_beds: 0,
          occupied_beds: 10,
          cleaning_beds: 0,
          blocked_beds: 0,
          overall_occupancy_pct: 100,
          waiting_patients: 2,
          total_incoming_patients: 3,
          active_doctors: 1,
          total_doctors: 1,
          active_nurses: 1,
          total_nurses: 1,
          pending_proposals: 1,
          ready_discharge_barriers: 1,
        },
    units: balanced
      ? [
          {
            id: "ED",
            name: "Emergency Department",
            total_beds: 10,
            available_beds: 6,
            occupied_beds: 4,
            cleaning_beds: 0,
            blocked_beds: 0,
            occupancy_pct: 40,
            compatible_acuity_min: 1,
            compatible_acuity_max: 5,
            is_emergency: true,
          },
        ]
      : [
          {
            id: "ED",
            name: "Emergency Department",
            total_beds: 5,
            available_beds: 0,
            occupied_beds: 5,
            cleaning_beds: 0,
            blocked_beds: 0,
            occupancy_pct: 100,
            compatible_acuity_min: 1,
            compatible_acuity_max: 5,
            is_emergency: true,
          },
          {
            id: "ICU",
            name: "Intensive Care Unit",
            total_beds: 5,
            available_beds: 0,
            occupied_beds: 5,
            cleaning_beds: 0,
            blocked_beds: 0,
            occupancy_pct: 100,
            compatible_acuity_min: 1,
            compatible_acuity_max: 2,
            is_emergency: false,
          },
        ],
    beds: [],
    patients: balanced
      ? [
          {
            id: "PT-OK",
            synthetic_code: "SYN-PT-1",
            acuity_level: 4,
            acuity_label: "Standard",
            wait_minutes: 10,
            target_unit: "ED",
            arrival_type: "Walk-in",
            status: "admitted",
            assigned_bed_id: "ED-01",
            assigned_doctor_id: "DOC-1",
            assigned_nurse_id: "RN-1",
            operational_note: "",
          },
        ]
      : [
          {
            id: "PT-WAIT",
            synthetic_code: "SYN-PT-10",
            acuity_level: 2,
            acuity_label: "High",
            wait_minutes: 85,
            target_unit: "ED",
            arrival_type: "Ambulance",
            status: "waiting",
            assigned_bed_id: null,
            assigned_doctor_id: null,
            assigned_nurse_id: null,
            operational_note: "",
          },
        ],
    staff: [
      {
        id: "DOC-1",
        synthetic_name: "Dr. Alpha",
        role: "doctor",
        unit_id: "ED",
        active: true,
        current_load: balanced ? 1 : 3,
        max_load: 3,
        shift_label: "Day",
      },
      {
        id: "RN-1",
        synthetic_name: "RN Alpha",
        role: "nurse",
        unit_id: "ED",
        active: true,
        current_load: balanced ? 1 : 2,
        max_load: 4,
        shift_label: "Day",
      },
    ],
    discharge_barriers: balanced
      ? []
      : [
          {
            id: "DB-01",
            bed_id: "ED-01",
            unit_id: "ED",
            patient_code: "OCC-ED-01",
            barrier_type: "Transport Delay",
            summary: "Awaiting escort",
            status: "ready_for_review",
            ready_to_clear: true,
            updated_at: "2026-12-14T16:15:00+00:00",
          },
        ],
    proposals: [],
    latest_agent_run: balanced
      ? null
      : {
          run_id: "RUN-TEST-01",
          timestamp: "2026-12-14T16:17:39+00:00",
          orchestration_mode: "langgraph",
          optimizer_mode: "ortools",
          llm_mode: "deterministic_local",
          llm_summary: null,
          agents: [],
          alerts: [],
        },
    audit_logs: [
      {
        id: 99,
        timestamp: "2026-12-14T16:18:00+00:00",
        event_type: "secret_audit_canary",
        actor: "AUDIT_SECRET_ACTOR",
        summary: "AUDIT_LOG_MUST_NOT_APPEAR_IN_HANDOVER",
        details: {},
      },
    ],
  };
}

test("buildShiftHandoverBriefing computes snapshot, 5 pending groups, priorities, and excludes audit logs", () => {
  const briefing = buildShiftHandoverBriefing(makeHandoverDashboard());
  assert.ok(briefing);

  assert.equal(briefing.snapshot.hospitalId, "HOSP-DEMO-01");
  assert.equal(briefing.snapshot.totalPatients, 1);
  assert.equal(briefing.snapshot.availableBeds, 0);
  assert.equal(briefing.snapshot.occupiedBeds, 10);
  assert.equal(briefing.snapshot.activeStaff, 2);
  assert.equal(briefing.snapshot.unresolvedBarriers, 1);
  assert.equal(briefing.snapshot.activeAlerts, 6);
  assert.equal(briefing.snapshot.latestAgentRunTimestamp, "2026-12-14T16:17:39+00:00");

  assert.equal(briefing.pendingGroups.length, 5);
  assert.equal(briefing.pendingGroups[0].alerts.length, 1); // Long Patient Waiting
  assert.equal(briefing.pendingGroups[1].alerts.length, 1); // Unassigned High-Acuity
  assert.equal(briefing.pendingGroups[2].alerts.length, 2); // Bed Capacity Pressure
  assert.equal(briefing.pendingGroups[3].alerts.length, 1); // Staff Workload
  assert.equal(briefing.pendingGroups[4].alerts.length, 1); // Unresolved Barriers

  assert.ok(briefing.priorities.some((p) => p.text.includes("unassigned Tier 1–2")));
  assert.ok(briefing.priorities.some((p) => p.text.includes("waiting >= 60 minutes")));
  assert.ok(briefing.priorities.some((p) => p.text.includes("0 open beds")));
  assert.ok(briefing.priorities.some((p) => p.text.includes("unresolved discharge barrier")));

  assert.match(briefing.briefingText, /RULE-BASED/);
  assert.match(briefing.briefingText, /HOSP-DEMO-01/);
  assert.match(briefing.briefingText, /SYNTHETIC_DEMO/);
  assert.match(briefing.briefingText, /2026-12-14 16:17:39Z/);
  assert.equal(briefing.briefingText.includes("AUDIT_LOG_MUST_NOT_APPEAR_IN_HANDOVER"), false);
  assert.equal(briefing.briefingText.includes("AUDIT_SECRET_ACTOR"), false);
});

test("buildShiftHandoverBriefing handles balanced empty-alert state and missing agent timestamp safely", () => {
  const briefing = buildShiftHandoverBriefing(makeHandoverDashboard({ balanced: true }));
  assert.ok(briefing);

  assert.equal(briefing.snapshot.activeAlerts, 0);
  assert.equal(briefing.snapshot.latestAgentRunTimestamp, null);
  assert.match(briefing.briefingText, /No agent run snapshot timestamp recorded/);
  assert.equal(briefing.priorities.length, 1);
  assert.match(briefing.priorities[0].text, /No threshold-breaching alerts detected/);
  assert.equal(buildShiftHandoverBriefing(null), null);
});
