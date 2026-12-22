import assert from "node:assert/strict";
import test from "node:test";
import {
  deriveOperationalAlerts,
  filterAndSortOperationalAlerts,
  summarizeOperationalAlerts,
} from "../src/utils/operationalAlerts.ts";
import type { DashboardData } from "../src/types.ts";

function makeSyntheticDashboard(): DashboardData {
  return {
    disclaimer: "SYNTHETIC DEMO DATA ONLY",
    hospital_id: "HOSP-DEMO-01",
    demo_mode: true,
    demo_login_enabled: true,
    access_mode: "public_readonly_demo",
    audit_logs_restricted: true,
    runtime_modes: {
      orchestration: "langgraph",
      optimizer: "ortools",
      llm_summary: "deterministic_local",
    },
    summary: {
      total_beds: 10,
      emergency_beds: 5,
      available_beds: 1,
      occupied_beds: 9,
      cleaning_beds: 0,
      blocked_beds: 0,
      overall_occupancy_pct: 90,
      waiting_patients: 3,
      total_incoming_patients: 4,
      active_doctors: 2,
      total_doctors: 3,
      active_nurses: 2,
      total_nurses: 2,
      pending_proposals: 0,
      ready_discharge_barriers: 1,
    },
    units: [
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
        id: "MED_SURG",
        name: "Medical-Surgical Unit",
        total_beds: 5,
        available_beds: 2,
        occupied_beds: 3,
        cleaning_beds: 0,
        blocked_beds: 0,
        occupancy_pct: 60,
        compatible_acuity_min: 3,
        compatible_acuity_max: 5,
        is_emergency: false,
      },
    ],
    beds: [],
    patients: [
      {
        id: "PT-WAIT-65",
        synthetic_code: "SYN-PT-10",
        acuity_level: 3,
        acuity_label: "Moderate",
        wait_minutes: 65,
        target_unit: "ED",
        arrival_type: "Walk-in",
        status: "waiting",
        assigned_bed_id: null,
        assigned_doctor_id: null,
        assigned_nurse_id: null,
        operational_note: "",
      },
      {
        id: "PT-HIGH-UNASSIGNED",
        synthetic_code: "SYN-PT-11",
        acuity_level: 1,
        acuity_label: "Critical",
        wait_minutes: 45,
        target_unit: "ED",
        arrival_type: "Ambulance",
        status: "waiting",
        assigned_bed_id: null,
        assigned_doctor_id: null,
        assigned_nurse_id: null,
        operational_note: "",
      },
      {
        id: "PT-WAIT-SHORT",
        synthetic_code: "SYN-PT-12",
        acuity_level: 4,
        acuity_label: "Standard",
        wait_minutes: 25,
        target_unit: "MED_SURG",
        arrival_type: "Transfer",
        status: "waiting",
        assigned_bed_id: null,
        assigned_doctor_id: null,
        assigned_nurse_id: null,
        operational_note: "",
      },
      {
        id: "PT-ADMITTED-OK",
        synthetic_code: "SYN-PT-13",
        acuity_level: 2,
        acuity_label: "High",
        wait_minutes: 90,
        target_unit: "ED",
        arrival_type: "Ambulance",
        status: "admitted",
        assigned_bed_id: "ED-01",
        assigned_doctor_id: "DOC-1",
        assigned_nurse_id: "RN-1",
        operational_note: "",
      },
    ],
    staff: [
      {
        id: "DOC-1",
        synthetic_name: "Dr. One",
        role: "doctor",
        unit_id: "ED",
        active: true,
        current_load: 3,
        max_load: 3,
        shift_label: "Day",
      },
      {
        id: "RN-1",
        synthetic_name: "RN One",
        role: "nurse",
        unit_id: "ED",
        active: true,
        current_load: 2,
        max_load: 4,
        shift_label: "Day",
      },
      {
        id: "DOC-2",
        synthetic_name: "Dr. Two",
        role: "doctor",
        unit_id: "MED_SURG",
        active: true,
        current_load: 1,
        max_load: 3,
        shift_label: "Day",
      },
    ],
    discharge_barriers: [
      {
        id: "DB-01",
        bed_id: "ED-02",
        unit_id: "ED",
        patient_code: "OCC-ED-02",
        barrier_type: "Transport Delay",
        summary: "Awaiting transport team",
        status: "ready_for_review",
        ready_to_clear: true,
        updated_at: "2026-12-14T16:00:00+00:00",
      },
      {
        id: "DB-02",
        bed_id: "MS-01",
        unit_id: "MED_SURG",
        patient_code: "OCC-MS-01",
        barrier_type: "Paperwork",
        summary: "Cleared",
        status: "resolved",
        ready_to_clear: false,
        updated_at: "2026-12-14T15:00:00+00:00",
      },
      {
        id: "DB-03",
        bed_id: "MS-02",
        unit_id: "MED_SURG",
        patient_code: "OCC-MS-02",
        barrier_type: "Home Care Setup",
        summary: "Pending family pick-up window",
        status: "active",
        ready_to_clear: false,
        updated_at: "2026-12-14T16:10:00+00:00",
      },
    ],
    proposals: [],
    latest_agent_run: null,
    audit_logs: [],
  };
}

test("derives all five deterministic operational alert categories without inventing timestamps", () => {
  const alerts = deriveOperationalAlerts(makeSyntheticDashboard());
  const byCategory = new Map<string, typeof alerts>();
  for (const al of alerts) {
    byCategory.set(al.category, [...(byCategory.get(al.category) || []), al]);
  }

  // 1. Long waiting (>=60 min waiting only; ignores admitted & 25m)
  const waitAlerts = byCategory.get("patient_waiting") || [];
  assert.equal(waitAlerts.length, 1);
  assert.equal(waitAlerts[0].recordId, "SYN-PT-10");
  assert.equal(waitAlerts[0].severity, "warning");
  assert.equal(waitAlerts[0].timestamp, null);
  assert.equal(waitAlerts[0].linkTo, "/patient-flow?unit=ED&status=waiting&highlight=PT-WAIT-65");

  // 2. Unassigned Tier 1-2 only (ignores admitted Tier 2 PT-ADMITTED-OK)
  const highAcuity = byCategory.get("unassigned_high_acuity") || [];
  assert.equal(highAcuity.length, 1);
  assert.equal(highAcuity[0].recordId, "SYN-PT-11");
  assert.equal(highAcuity[0].severity, "critical");
  assert.equal(highAcuity[0].timestamp, null);
  assert.equal(highAcuity[0].linkTo, "/patient-flow?acuity=1&status=waiting&highlight=PT-HIGH-UNASSIGNED");

  // 3. Bed capacity (ED 100% critical; MED_SURG 60% / 2 free ignored)
  const bedAlerts = byCategory.get("bed_capacity") || [];
  assert.equal(bedAlerts.length, 1);
  assert.equal(bedAlerts[0].unitId, "ED");
  assert.equal(bedAlerts[0].severity, "critical");
  assert.equal(bedAlerts[0].timestamp, null);
  assert.equal(bedAlerts[0].linkTo, "/bed-management?unit=ED");

  // 4. Staff workload (ED doctors 3/3 = 100% critical; ED nurses 50% & MED_SURG 33% ignored)
  const staffAlerts = byCategory.get("staff_workload") || [];
  assert.equal(staffAlerts.length, 1);
  assert.equal(staffAlerts[0].unitId, "ED");
  assert.equal(staffAlerts[0].severity, "critical");
  assert.equal(staffAlerts[0].timestamp, null);
  assert.equal(staffAlerts[0].linkTo, "/staff-management?unit=ED&role=doctor&availability=active");

  // 5. Discharge barriers (resolved ignored; DB-01 in 0-free ED = warning with real updated_at; DB-03 in MED_SURG = info)
  const barrierAlerts = byCategory.get("discharge_barrier") || [];
  assert.equal(barrierAlerts.length, 2);
  const edBarrier = barrierAlerts.find((a) => a.recordId === "DB-01");
  const msBarrier = barrierAlerts.find((a) => a.recordId === "DB-03");
  assert.equal(edBarrier?.severity, "warning");
  assert.equal(edBarrier?.timestamp, "2026-12-14T16:00:00+00:00");
  assert.equal(edBarrier?.linkTo, "/discharge-management?unit=ED&status=ready_for_review&highlight=DB-01");
  assert.equal(msBarrier?.severity, "info");
});

test("summarizes, filters, and sorts alerts accurately", () => {
  const alerts = deriveOperationalAlerts(makeSyntheticDashboard());
  const summary = summarizeOperationalAlerts(alerts);
  assert.deepEqual(summary, {
    total: 6,
    critical: 3,
    warning: 2,
    info: 1,
  });

  const critOnly = filterAndSortOperationalAlerts(alerts, { severity: "critical" });
  assert.equal(critOnly.length, 3);
  assert.ok(critOnly.every((a) => a.severity === "critical"));

  const searched = filterAndSortOperationalAlerts(alerts, { query: "Transport Delay" });
  assert.equal(searched.length, 1);
  assert.equal(searched[0].recordId, "DB-01");

  const metricSorted = filterAndSortOperationalAlerts(alerts, { sort: "metric_desc" });
  assert.ok(metricSorted[0].metricValue >= metricSorted[metricSorted.length - 1].metricValue);

  const unitSorted = filterAndSortOperationalAlerts(alerts, { sort: "unit_asc" });
  assert.equal(unitSorted[0].unitId, "ED");
  assert.equal(unitSorted[unitSorted.length - 1].unitId, "MED_SURG");
});
