import type { DashboardData } from "../types";
import {
  ALERT_CATEGORY_LABELS,
  deriveOperationalAlerts,
  summarizeOperationalAlerts,
  type AlertCategory,
  type DerivedOperationalAlert,
  type OperationalAlertSeverity,
} from "./operationalAlerts.ts";

export interface HandoverSnapshot {
  hospitalId: string;
  dataSourceSummary: string;
  latestRunId: string | null;
  latestAgentRunTimestamp: string | null;
  totalPatients: number;
  waitingPatients: number;
  availableBeds: number;
  occupiedBeds: number;
  totalBeds: number;
  overallOccupancyPct: number;
  activeStaff: number;
  totalStaff: number;
  activeDoctors: number;
  totalDoctors: number;
  activeNurses: number;
  totalNurses: number;
  unresolvedBarriers: number;
  readyBarriers: number;
  activeAlerts: number;
  criticalAlerts: number;
  warningAlerts: number;
  infoAlerts: number;
  pendingProposals: number;
}

export interface HandoverPendingGroup {
  category: AlertCategory;
  label: string;
  alerts: DerivedOperationalAlert[];
}

export interface HandoverPriority {
  id: string;
  severity: OperationalAlertSeverity;
  text: string;
  linkTo: string;
  linkLabel: string;
}

export interface ShiftHandoverBriefing {
  snapshot: HandoverSnapshot;
  pendingGroups: HandoverPendingGroup[];
  priorities: HandoverPriority[];
  operationalCondition: string;
  unitConcerns: string[];
  followUpItems: string[];
  briefingText: string;
}

const ORDERED_CATEGORIES: AlertCategory[] = [
  "patient_waiting",
  "unassigned_high_acuity",
  "bed_capacity",
  "staff_workload",
  "discharge_barrier",
];

function formatSnapshotTimestamp(raw: string | null): string {
  if (!raw) return "No agent run snapshot timestamp recorded";
  return raw.replace("T", " ").replace("+00:00", "Z");
}

/**
 * Generates a deterministic, read-only operational shift handover briefing from CareGrid DashboardData.
 * Reuses operationalAlerts.ts for all pending-item classification, never uses audit_logs, and never invents data.
 */
export function buildShiftHandoverBriefing(
  data: DashboardData | null
): ShiftHandoverBriefing | null {
  if (!data) return null;

  const alerts = deriveOperationalAlerts(data);
  const alertSummary = summarizeOperationalAlerts(alerts);
  const { summary } = data;

  const unresolvedBarriers = data.discharge_barriers.filter((b) => b.status !== "resolved").length;
  const activeDoctors = summary.active_doctors;
  const activeNurses = summary.active_nurses;
  const activeStaff = activeDoctors + activeNurses;
  const totalStaff = summary.total_doctors + summary.total_nurses;
  const dataSources = data.data_sources_present?.length
    ? data.data_sources_present.join(", ")
    : "SYNTHETIC_DEMO";

  const snapshot: HandoverSnapshot = {
    hospitalId: data.hospital_id || "HOSP-DEMO-01",
    dataSourceSummary: dataSources,
    latestRunId: data.latest_agent_run?.run_id ?? null,
    latestAgentRunTimestamp: data.latest_agent_run?.timestamp ?? null,
    totalPatients: data.patients.length,
    waitingPatients: summary.waiting_patients,
    availableBeds: summary.available_beds,
    occupiedBeds: summary.occupied_beds,
    totalBeds: summary.total_beds,
    overallOccupancyPct: summary.overall_occupancy_pct,
    activeStaff,
    totalStaff,
    activeDoctors,
    totalDoctors: summary.total_doctors,
    activeNurses,
    totalNurses: summary.total_nurses,
    unresolvedBarriers,
    readyBarriers: summary.ready_discharge_barriers,
    activeAlerts: alertSummary.total,
    criticalAlerts: alertSummary.critical,
    warningAlerts: alertSummary.warning,
    infoAlerts: alertSummary.info,
    pendingProposals: summary.pending_proposals,
  };

  const pendingGroups: HandoverPendingGroup[] = ORDERED_CATEGORIES.map((category) => ({
    category,
    label: ALERT_CATEGORY_LABELS[category],
    alerts: alerts.filter((a) => a.category === category),
  }));

  const waitingAlerts = pendingGroups[0].alerts;
  const highAcuityAlerts = pendingGroups[1].alerts;
  const bedAlerts = pendingGroups[2].alerts;
  const staffAlerts = pendingGroups[3].alerts;
  const barrierAlerts = pendingGroups[4].alerts;

  const priorities: HandoverPriority[] = [];

  if (highAcuityAlerts.length > 0) {
    priorities.push({
      id: "priority-high-acuity",
      severity: "critical",
      text: `Review ${highAcuityAlerts.length} unassigned Tier 1–2 arrival(s) requiring compatible bed and care-team assignment.`,
      linkTo: "/operational-alerts?category=unassigned_high_acuity",
      linkLabel: "View Unassigned Arrivals",
    });
  }

  if (waitingAlerts.length > 0) {
    const maxWait = Math.max(...waitingAlerts.map((a) => a.metricValue));
    priorities.push({
      id: "priority-waiting",
      severity: waitingAlerts.some((a) => a.severity === "critical") ? "critical" : "warning",
      text: `Review ${waitingAlerts.length} patient(s) waiting >= 60 minutes (longest wait: ${maxWait} min).`,
      linkTo: "/operational-alerts?category=patient_waiting",
      linkLabel: "Review Waiting Alerts",
    });
  }

  if (bedAlerts.length > 0) {
    const zeroBedUnits = data.units.filter((u) => u.available_beds === 0).map((u) => u.name);
    priorities.push({
      id: "priority-beds",
      severity: zeroBedUnits.length > 0 ? "critical" : "warning",
      text:
        zeroBedUnits.length > 0
          ? `Review bed availability in ${zeroBedUnits.join(", ")} (currently 0 open beds; ${summary.available_beds} open hospital-wide).`
          : `Monitor elevated occupancy across ${bedAlerts.length} unit(s) (${summary.available_beds} open beds hospital-wide).`,
      linkTo: "/bed-management",
      linkLabel: "Inspect Bed Map",
    });
  }

  if (staffAlerts.length > 0) {
    priorities.push({
      id: "priority-staff",
      severity: staffAlerts.some((a) => a.severity === "critical") ? "critical" : "warning",
      text: `Check staff workload distribution across ${staffAlerts.length} unit/role group(s) near or at configured capacity.`,
      linkTo: "/operational-alerts?category=staff_workload",
      linkLabel: "Check Staff Alerts",
    });
  }

  if (barrierAlerts.length > 0) {
    priorities.push({
      id: "priority-barriers",
      severity: barrierAlerts.some((a) => a.severity === "warning") ? "warning" : "info",
      text: `Follow up on ${barrierAlerts.length} unresolved discharge barrier(s) (${snapshot.readyBarriers} ready for operator review).`,
      linkTo: "/discharge-management",
      linkLabel: "Review Discharge Barriers",
    });
  }

  if (snapshot.pendingProposals > 0) {
    priorities.push({
      id: "priority-proposals",
      severity: "info",
      text: `Review ${snapshot.pendingProposals} pending AI proposal(s) awaiting authorized human approval.`,
      linkTo: "/ai-agents",
      linkLabel: "Open Proposal Queue",
    });
  }

  if (priorities.length === 0) {
    priorities.push({
      id: "priority-balanced",
      severity: "info",
      text: "No threshold-breaching alerts detected in the current snapshot; continue standard intake and turnover monitoring.",
      linkTo: "/operational-alerts",
      linkLabel: "Open Operational Alerts",
    });
  }

  const operationalCondition =
    `${snapshot.occupiedBeds} of ${snapshot.totalBeds} staffed beds occupied (${snapshot.overallOccupancyPct}%), ` +
    `${snapshot.availableBeds} available, ${snapshot.waitingPatients} patient(s) waiting (${snapshot.totalPatients} in flow), ` +
    `${snapshot.activeStaff}/${snapshot.totalStaff} active clinicians on shift, and ${snapshot.activeAlerts} active operational alert(s) ` +
    `(${snapshot.criticalAlerts} critical, ${snapshot.warningAlerts} warning, ${snapshot.infoAlerts} info).`;

  const unitConcerns = data.units
    .filter((u) => u.available_beds <= 1 || u.occupancy_pct >= 75 || staffAlerts.some((s) => s.unitId === u.id))
    .map((u) => {
      const unitStaffLoad = staffAlerts.filter((s) => s.unitId === u.id).map((s) => s.metricLabel);
      const staffNote = unitStaffLoad.length > 0 ? ` · Staff alert(s): ${unitStaffLoad.join("; ")}` : "";
      return `${u.name}: ${u.occupied_beds}/${u.total_beds} occupied (${u.occupancy_pct}%), ${u.available_beds} available${staffNote}`;
    });

  const followUpItems = priorities.map((p) => p.text);

  const lines: string[] = [
    `CAREGRID SHIFT HANDOVER & OPERATIONAL BRIEFING (RULE-BASED)`,
    `Hospital: ${snapshot.hospitalId} | Data Source: ${snapshot.dataSourceSummary}`,
    `Snapshot Reference: ${formatSnapshotTimestamp(snapshot.latestAgentRunTimestamp)}${
      snapshot.latestRunId ? ` (${snapshot.latestRunId})` : ""
    }`,
    `Notice: Operational coordination summary only — not clinical advice or diagnosis.`,
    ``,
    `1. CURRENT HOSPITAL SNAPSHOT`,
    `- Total Patients: ${snapshot.totalPatients} (${snapshot.waitingPatients} waiting)`,
    `- Beds: ${snapshot.occupiedBeds} occupied / ${snapshot.totalBeds} total (${snapshot.overallOccupancyPct}%), ${snapshot.availableBeds} available`,
    `- Active Staff: ${snapshot.activeStaff} / ${snapshot.totalStaff} (${snapshot.activeDoctors} MD, ${snapshot.activeNurses} RN)`,
    `- Unresolved Discharge Barriers: ${snapshot.unresolvedBarriers} (${snapshot.readyBarriers} ready for review)`,
    `- Active Operational Alerts: ${snapshot.activeAlerts} (${snapshot.criticalAlerts} critical, ${snapshot.warningAlerts} warning, ${snapshot.infoAlerts} info)`,
    `- Pending Human Proposals: ${snapshot.pendingProposals}`,
    ``,
    `2. PENDING OPERATIONAL ITEMS BY CATEGORY`,
  ];

  for (const grp of pendingGroups) {
    lines.push(`* ${grp.label} (${grp.alerts.length})`);
    if (grp.alerts.length === 0) {
      lines.push(`  - None active in current snapshot.`);
    } else {
      for (const al of grp.alerts) {
        lines.push(
          `  - [${al.severity.toUpperCase()}] ${al.unitName} (${al.recordId}): ${al.title} — ${al.metricLabel}`
        );
      }
    }
  }

  lines.push(``);
  lines.push(`3. UNIT-LEVEL CONCERNS`);
  if (unitConcerns.length === 0) {
    lines.push(`- No units currently meet capacity or staffing saturation thresholds.`);
  } else {
    for (const c of unitConcerns) {
      lines.push(`- ${c}`);
    }
  }

  lines.push(``);
  lines.push(`4. SUGGESTED NEXT-SHIFT PRIORITIES (OPERATIONAL ONLY)`);
  for (const p of priorities) {
    lines.push(`- [${p.severity.toUpperCase()}] ${p.text}`);
  }

  return {
    snapshot,
    pendingGroups,
    priorities,
    operationalCondition,
    unitConcerns,
    followUpItems,
    briefingText: lines.join("\n"),
  };
}
