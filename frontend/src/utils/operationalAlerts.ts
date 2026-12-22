import type { DashboardData, Unit } from "../types";

export type AlertCategory =
  | "patient_waiting"
  | "unassigned_high_acuity"
  | "bed_capacity"
  | "staff_workload"
  | "discharge_barrier";

export type OperationalAlertSeverity = "critical" | "warning" | "info";

export type OperationalAlertSort = "severity_desc" | "metric_desc" | "unit_asc";

export interface DerivedOperationalAlert {
  id: string;
  category: AlertCategory;
  categoryLabel: string;
  severity: OperationalAlertSeverity;
  title: string;
  reason: string;
  unitId: string;
  unitName: string;
  recordId: string;
  sourcePage: string;
  metricLabel: string;
  metricValue: number;
  metricDetail: string;
  timestamp: string | null;
  linkTo: string;
  linkLabel: string;
}

export interface AlertSummaryCounts {
  total: number;
  critical: number;
  warning: number;
  info: number;
}

export interface AlertFilterOptions {
  query?: string;
  severity?: string;
  category?: string;
  unit?: string;
  sort?: OperationalAlertSort;
}

export const ALERT_CATEGORY_LABELS: Record<AlertCategory, string> = {
  patient_waiting: "Long Patient Waiting",
  unassigned_high_acuity: "Unassigned High-Acuity",
  bed_capacity: "Bed Capacity Pressure",
  staff_workload: "Staff Workload Saturation",
  discharge_barrier: "Unresolved Discharge Barrier",
};

export const ALERT_THRESHOLD_RULES: {
  category: AlertCategory;
  label: string;
  rule: string;
}[] = [
  {
    category: "patient_waiting",
    label: ALERT_CATEGORY_LABELS.patient_waiting,
    rule: "Waiting patients >= 60 min (Critical if >= 120 min or Tier 1-2; Warning otherwise).",
  },
  {
    category: "unassigned_high_acuity",
    label: ALERT_CATEGORY_LABELS.unassigned_high_acuity,
    rule: "Critical for Tier 1-2 arrivals not admitted or missing bed, physician, or nurse assignment.",
  },
  {
    category: "bed_capacity",
    label: ALERT_CATEGORY_LABELS.bed_capacity,
    rule: "Critical if available beds == 0 or occupancy >= 90%; Warning if available beds <= 1 or occupancy >= 75%.",
  },
  {
    category: "staff_workload",
    label: ALERT_CATEGORY_LABELS.staff_workload,
    rule: "Active staff per unit & role: Critical if 0 active coverage or >= 100% load (0 open slots); Warning if <= 1 open slot or >= 80% load.",
  },
  {
    category: "discharge_barrier",
    label: ALERT_CATEGORY_LABELS.discharge_barrier,
    rule: "Unresolved barriers (active or ready_for_review): Warning if target unit has 0 available beds; Informational otherwise.",
  },
];

const SEVERITY_RANK: Record<OperationalAlertSeverity, number> = {
  critical: 3,
  warning: 2,
  info: 1,
};

/**
 * Derives deterministic operational alerts directly from current CareGrid DashboardData.
 * Never invents wait times, patient records, or synthetic timestamps.
 */
export function deriveOperationalAlerts(data: DashboardData | null): DerivedOperationalAlert[] {
  if (!data) return [];

  const unitById = new Map<string, Unit>(data.units.map((u) => [u.id, u]));
  const alerts: DerivedOperationalAlert[] = [];

  // 1. Long Patient Waiting (>= 60 min)
  for (const p of data.patients) {
    if (p.status !== "waiting" || p.wait_minutes < 60) continue;
    const unit = unitById.get(p.target_unit);
    const unitName = unit?.name || p.target_unit;
    const severity: OperationalAlertSeverity =
      p.wait_minutes >= 120 || p.acuity_level <= 2 ? "critical" : "warning";
    alerts.push({
      id: `wait:${p.id}`,
      category: "patient_waiting",
      categoryLabel: ALERT_CATEGORY_LABELS.patient_waiting,
      severity,
      title: `${p.synthetic_code} waiting ${p.wait_minutes} min`,
      reason: `Patient in waiting queue for ${p.wait_minutes} minutes (threshold >= 60 min) targeting ${unitName}.`,
      unitId: p.target_unit,
      unitName,
      recordId: p.synthetic_code,
      sourcePage: "Patient Flow",
      metricLabel: `${p.wait_minutes} min wait`,
      metricValue: p.wait_minutes,
      metricDetail: `Tier ${p.acuity_level} (${p.acuity_label}) · Target: ${unitName}`,
      timestamp: null,
      linkTo: `/patient-flow?unit=${encodeURIComponent(p.target_unit)}&status=waiting&highlight=${encodeURIComponent(p.id)}`,
      linkLabel: "Open in Patient Flow",
    });
  }

  // 2. Unassigned High-Acuity Patients (Tier 1 or Tier 2)
  for (const p of data.patients) {
    if (p.acuity_level > 2) continue;
    const missingParts: string[] = [];
    if (!p.assigned_bed_id) missingParts.push("bed");
    if (!p.assigned_doctor_id) missingParts.push("doctor");
    if (!p.assigned_nurse_id) missingParts.push("nurse");
    const isUnassigned = p.status !== "admitted" || missingParts.length > 0;
    if (!isUnassigned) continue;

    const unit = unitById.get(p.target_unit);
    const unitName = unit?.name || p.target_unit;
    const assignmentDetail =
      missingParts.length > 0
        ? `Status: ${p.status} · Missing: ${missingParts.join(", ")}`
        : `Status: ${p.status} (pending admission completion)`;

    alerts.push({
      id: `unassigned:${p.id}`,
      category: "unassigned_high_acuity",
      categoryLabel: ALERT_CATEGORY_LABELS.unassigned_high_acuity,
      severity: "critical",
      title: `Unassigned Tier ${p.acuity_level} arrival (${p.synthetic_code})`,
      reason: `High-acuity arrival (${p.acuity_label}) from ${p.arrival_type} is not fully assigned (${assignmentDetail}).`,
      unitId: p.target_unit,
      unitName,
      recordId: p.synthetic_code,
      sourcePage: "Patient Flow",
      metricLabel: `Tier ${p.acuity_level} · ${p.wait_minutes} min`,
      metricValue: p.wait_minutes,
      metricDetail: `${assignmentDetail} · Source: ${p.arrival_type}`,
      timestamp: null,
      linkTo: `/patient-flow?acuity=${p.acuity_level}&status=${encodeURIComponent(p.status)}&highlight=${encodeURIComponent(p.id)}`,
      linkLabel: "Inspect High-Acuity Patient",
    });
  }

  // 3. Bed Capacity Pressure
  for (const u of data.units) {
    if (u.available_beds > 1 && u.occupancy_pct < 75) continue;
    const isCritical = u.available_beds === 0 || u.occupancy_pct >= 90;
    alerts.push({
      id: `bed:${u.id}`,
      category: "bed_capacity",
      categoryLabel: ALERT_CATEGORY_LABELS.bed_capacity,
      severity: isCritical ? "critical" : "warning",
      title: `${u.name} bed capacity ${isCritical ? "critical" : "elevated"} (${u.occupancy_pct}%)`,
      reason: `${u.occupied_beds} of ${u.total_beds} beds occupied; ${u.available_beds} available (${u.cleaning_beds} cleaning, ${u.blocked_beds} blocked).`,
      unitId: u.id,
      unitName: u.name,
      recordId: u.id,
      sourcePage: "Bed Management",
      metricLabel: `${u.occupancy_pct}% occupied (${u.available_beds} free)`,
      metricValue: u.occupancy_pct,
      metricDetail: `Total: ${u.total_beds} · Occupied: ${u.occupied_beds} · Available: ${u.available_beds}`,
      timestamp: null,
      linkTo: `/bed-management?unit=${encodeURIComponent(u.id)}`,
      linkLabel: "Inspect Unit Beds",
    });
  }

  // 4. Staff Workload Saturation (active staff grouped by unit & role)
  for (const u of data.units) {
    for (const role of ["doctor", "nurse"] as const) {
      const unitRoleAll = data.staff.filter((s) => s.unit_id === u.id && s.role === role);
      if (unitRoleAll.length === 0) continue;
      const activeStaff = unitRoleAll.filter((s) => s.active);
      const activeCount = activeStaff.length;
      const currentLoad = activeStaff.reduce((acc, s) => acc + s.current_load, 0);
      const maxLoad = activeStaff.reduce((acc, s) => acc + s.max_load, 0);
      const remainingSlots = Math.max(0, maxLoad - currentLoad);
      const saturationPct =
        maxLoad > 0 ? Math.round((currentLoad / maxLoad) * 1000) / 10 : 100;

      const isCritical = activeCount === 0 || maxLoad === 0 || remainingSlots === 0;
      const isWarning = !isCritical && (remainingSlots <= 1 || saturationPct >= 80);
      if (!isCritical && !isWarning) continue;

      const roleTitle = role === "doctor" ? "Doctors" : "Nurses";
      const reason =
        activeCount === 0
          ? `0 active ${roleTitle.toLowerCase()} on shift in ${u.name} (${unitRoleAll.length} assigned off-shift).`
          : `Active ${roleTitle.toLowerCase()} in ${u.name} at ${saturationPct}% configured workload capacity (${remainingSlots} open slot(s)).`;

      alerts.push({
        id: `staff:${u.id}:${role}`,
        category: "staff_workload",
        categoryLabel: ALERT_CATEGORY_LABELS.staff_workload,
        severity: isCritical ? "critical" : "warning",
        title: `${u.name} ${roleTitle} workload ${isCritical ? "saturated" : "high"}`,
        reason,
        unitId: u.id,
        unitName: u.name,
        recordId: `${u.id} · ${roleTitle}`,
        sourcePage: "Staff Management",
        metricLabel: activeCount === 0 ? "0 active" : `${saturationPct}% (${currentLoad}/${maxLoad})`,
        metricValue: saturationPct,
        metricDetail: `Active: ${activeCount}/${unitRoleAll.length} · Load: ${currentLoad}/${maxLoad} · ${remainingSlots} open`,
        timestamp: null,
        linkTo: `/staff-management?unit=${encodeURIComponent(u.id)}&role=${role}&availability=active`,
        linkLabel: `Inspect Unit ${roleTitle}`,
      });
    }
  }

  // 5. Unresolved Discharge Barriers
  for (const b of data.discharge_barriers) {
    if (b.status === "resolved") continue;
    const unit = unitById.get(b.unit_id);
    const unitName = unit?.name || b.unit_id;
    const unitNoOpenBeds = unit ? unit.available_beds === 0 : false;
    const severity: OperationalAlertSeverity = unitNoOpenBeds ? "warning" : "info";
    const statusLabel = b.status === "ready_for_review" ? "Pending Review" : "Active";
    const impactText = unit
      ? `Bed ${b.bed_id} occupied (${b.patient_code}); ${unitName} has ${unit.available_beds} available bed(s)`
      : `Bed ${b.bed_id} occupied (${b.patient_code})`;

    alerts.push({
      id: `barrier:${b.id}`,
      category: "discharge_barrier",
      categoryLabel: ALERT_CATEGORY_LABELS.discharge_barrier,
      severity,
      title: `${b.barrier_type} (${b.bed_id})`,
      reason: `${b.summary} (${statusLabel}; ${impactText}).`,
      unitId: b.unit_id,
      unitName,
      recordId: b.id,
      sourcePage: "Discharge Management",
      metricLabel: statusLabel,
      metricValue: unit ? unit.occupancy_pct : 0,
      metricDetail: `${impactText}${b.ready_to_clear ? " · Ready for review" : ""}`,
      timestamp: b.updated_at || null,
      linkTo: `/discharge-management?unit=${encodeURIComponent(b.unit_id)}&status=${encodeURIComponent(b.status)}&highlight=${encodeURIComponent(b.id)}`,
      linkLabel: "Open in Discharge Management",
    });
  }

  return sortOperationalAlerts(alerts, "severity_desc");
}

export function sortOperationalAlerts(
  alerts: DerivedOperationalAlert[],
  sortBy: OperationalAlertSort = "severity_desc"
): DerivedOperationalAlert[] {
  const copy = [...alerts];
  copy.sort((a, b) => {
    if (sortBy === "metric_desc") {
      if (b.metricValue !== a.metricValue) return b.metricValue - a.metricValue;
      return SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    }
    if (sortBy === "unit_asc") {
      const unitCmp = a.unitName.localeCompare(b.unitName);
      if (unitCmp !== 0) return unitCmp;
      return SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    }
    const sevCmp = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sevCmp !== 0) return sevCmp;
    return b.metricValue - a.metricValue;
  });
  return copy;
}

export function filterAndSortOperationalAlerts(
  alerts: DerivedOperationalAlert[],
  options: AlertFilterOptions
): DerivedOperationalAlert[] {
  const q = (options.query || "").trim().toLowerCase();
  const severity = options.severity || "ALL";
  const category = options.category || "ALL";
  const unit = options.unit || "ALL";

  const filtered = alerts.filter((a) => {
    if (severity !== "ALL" && a.severity !== severity) return false;
    if (category !== "ALL" && a.category !== category) return false;
    if (unit !== "ALL" && a.unitId !== unit) return false;
    if (
      q &&
      !`${a.title} ${a.reason} ${a.categoryLabel} ${a.unitId} ${a.unitName} ${a.recordId} ${a.metricDetail}`
        .toLowerCase()
        .includes(q)
    ) {
      return false;
    }
    return true;
  });

  return sortOperationalAlerts(filtered, options.sort || "severity_desc");
}

export function summarizeOperationalAlerts(alerts: DerivedOperationalAlert[]): AlertSummaryCounts {
  return {
    total: alerts.length,
    critical: alerts.filter((a) => a.severity === "critical").length,
    warning: alerts.filter((a) => a.severity === "warning").length,
    info: alerts.filter((a) => a.severity === "info").length,
  };
}
