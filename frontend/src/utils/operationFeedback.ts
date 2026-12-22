import type {
  AlertItem,
  DashboardData,
  DemoLoginRole,
  QueueReadyDischargesResponse,
} from "../types";

export const COORDINATOR_ACTION_DISABLED_REASON = "Log in as Coordinator or Admin to run this";

export const STALE_SESSION_PUBLIC_DEMO_NOTICE = "Your session expired. Showing the public demo.";

export type ErrorSource = "action" | "load" | null;

/**
 * Extracts a clear, user-visible error message from HTTP error payloads without inventing text.
 */
export function formatApiErrorMessage(
  status: number,
  body: unknown,
  fallbackText?: string
): string {
  let detail = `Request failed (HTTP ${status})`;

  if (body && typeof body === "object") {
    const rec = body as { detail?: unknown };
    if (typeof rec.detail === "string" && rec.detail.trim()) {
      detail = rec.detail.trim();
    } else if (Array.isArray(rec.detail) && rec.detail.length > 0) {
      const parts = rec.detail
        .map((item) => {
          if (item && typeof item === "object" && "msg" in item) {
            return String((item as { msg: unknown }).msg);
          }
          return typeof item === "string" ? item : "";
        })
        .filter(Boolean);
      if (parts.length > 0) {
        detail = parts.join("; ");
      }
    }
  } else if (fallbackText && fallbackText.trim() && !fallbackText.trim().startsWith("<")) {
    detail = fallbackText.trim();
  }

  return detail.includes(String(status)) ? detail : `HTTP ${status}: ${detail}`;
}

/**
 * Reports real new-proposal count or real zero-proposal reasons from returned backend state.
 */
export function formatProposalGenerationFeedback(
  before: DashboardData | null,
  after: DashboardData
): string {
  const beforeIds = new Set((before?.proposals || []).map((p) => p.id));
  const newlyCreated = before
    ? after.proposals.filter((p) => !beforeIds.has(p.id))
    : after.proposals.filter((p) => p.status === "pending");

  const newCount = newlyCreated.length;
  if (newCount > 0) {
    const placementCount = newlyCreated.filter((p) => p.proposal_type === "placement").length;
    const dischargeCount = newlyCreated.filter((p) => p.proposal_type === "discharge_clearance").length;
    return (
      `Generated ${newCount} new proposal${newCount === 1 ? "" : "s"} for human review ` +
      `(${placementCount} placement, ${dischargeCount} discharge clearance).`
    );
  }

  const { summary } = after;
  const pendingCount = after.proposals.filter((p) => p.status === "pending").length;
  const reasons: string[] = [];

  if (summary.available_beds === 0) {
    reasons.push(
      `0 available beds across all units (${summary.occupied_beds} occupied, ${summary.cleaning_beds} cleaning, ${summary.blocked_beds} blocked)`
    );
  } else if (summary.waiting_patients === 0) {
    reasons.push("0 waiting patients needing bed placement");
  } else {
    reasons.push(
      `${summary.waiting_patients} waiting patient(s) have no unreserved compatible match across ${summary.available_beds} available bed(s)`
    );
  }

  if (summary.ready_discharge_barriers === 0) {
    reasons.push("0 ready discharge barriers eligible for clearance proposals");
  } else {
    reasons.push(
      `${summary.ready_discharge_barriers} ready discharge barrier(s) already covered or ineligible`
    );
  }

  if (pendingCount > 0) {
    reasons.push(`${pendingCount} proposal(s) already pending human review`);
  }

  return `0 new proposals generated: ${reasons.join("; ")}.`;
}

/**
 * Determines whether background or manual dashboard refresh should clear a visible error.
 * Action errors stay visible until dismissed or until a new action starts.
 */
export function shouldClearErrorOnRefreshSuccess(
  currentErrorSource: ErrorSource,
  preserveError = false
): boolean {
  if (preserveError) return false;
  return currentErrorSource !== "action";
}

/**
 * Returns the standardized inline reason when Coordinator/Admin operational actions are locked.
 */
export function getCoordinatorActionDisabledReason(
  canAnalyzeOrGenerate: boolean
): string | null {
  return canAnalyzeOrGenerate ? null : COORDINATOR_ACTION_DISABLED_REASON;
}

export interface DashboardLoadOutcome {
  data: DashboardData;
  recoveredFromExpiredSession: boolean;
}

/**
 * Fetches dashboard state; on HTTP 401 from a stale/revoked session, clears local auth
 * and retries once anonymously so public-demo visitors are not locked out.
 */
export async function loadDashboardWithStaleFallback(
  fetchDashboard: (anonymous?: boolean) => Promise<DashboardData>,
  clearLocalSession: () => void,
  hadSessionOrCookie = true
): Promise<DashboardLoadOutcome> {
  try {
    const data = await fetchDashboard(false);
    return { data, recoveredFromExpiredSession: false };
  } catch (err) {
    const status = (err as { status?: unknown } | null)?.status;
    if (status === 401 && hadSessionOrCookie) {
      clearLocalSession();
      const anonymousData = await fetchDashboard(true);
      return { data: anonymousData, recoveredFromExpiredSession: true };
    }
    throw err;
  }
}

export interface AlertDestination {
  to: string;
  label: string;
}

/**
 * Maps real backend alerts from Surge Monitor to their exact filtered operational page.
 */
export function resolveAlertDestination(alert: AlertItem): AlertDestination {
  const titleLower = alert.title.toLowerCase();
  if (titleLower.includes("discharge")) {
    return {
      to: "/discharge-management?status=ready_for_review",
      label: "Review Discharges",
    };
  }
  if (alert.unit_id && titleLower.includes("physician")) {
    return {
      to: `/staff-management?unit=${alert.unit_id}&role=doctor&availability=active`,
      label: "Inspect Unit Doctors",
    };
  }
  if (alert.unit_id) {
    return {
      to: `/bed-management?unit=${alert.unit_id}`,
      label: "Inspect Unit Beds",
    };
  }
  return {
    to: "/ai-agents",
    label: "Open AI Agents",
  };
}

export type SeverityGroup = {
  severity: "critical" | "warning" | "info";
  label: string;
  alerts: AlertItem[];
};

/**
 * Groups backend operational alerts strictly in critical -> warning -> info order.
 */
export function groupAlertsBySeverity(alerts: AlertItem[]): SeverityGroup[] {
  const defs: { severity: "critical" | "warning" | "info"; label: string }[] = [
    { severity: "critical", label: "Critical Alerts" },
    { severity: "warning", label: "Warning Alerts" },
    { severity: "info", label: "Informational Alerts" },
  ];
  return defs
    .map((d) => ({
      severity: d.severity,
      label: d.label,
      alerts: alerts.filter((a) => a.severity === d.severity),
    }))
    .filter((g) => g.alerts.length > 0);
}

/**
 * Local hackathon one-click demo login requires BOTH backend CAREGRID_DEMO_MODE=1
 * (demo_login_enabled === true) and the local Vite visibility flag.
 */
export function isLocalDemoLoginVisible(
  data: DashboardData | null,
  viteEnableFlag: unknown
): boolean {
  if (!data?.demo_mode || !data.demo_login_enabled) {
    return false;
  }
  const normalized = String(viteEnableFlag ?? "").trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}

export function getDemoRoleLandingPath(role: DemoLoginRole): string {
  if (role === "COORDINATOR") return "/patient-flow";
  if (role === "APPROVER") return "/ai-agents";
  return "/";
}

export function formatAgentAnalysisFeedback(updated: DashboardData): string {
  const run = updated.latest_agent_run;
  if (!run) {
    return "5-agent workflow analysis completed.";
  }
  if (run.status === "failed") {
    return `Agent cycle ${run.run_id} failed in ${run.failed_agent || "workflow"}: ${run.failure_reason || "execution error"}`;
  }
  const alertCount = run.alerts.length;
  return (
    `Agent cycle ${run.run_id} completed (${run.orchestration_mode} / ${run.optimizer_mode}) ` +
    `with ${alertCount} operational alert${alertCount === 1 ? "" : "s"}.`
  );
}

export function formatQueueDischargesFeedback(res: QueueReadyDischargesResponse): string {
  const queuedCount = res.queued.length;
  const alreadyQueuedCount = res.already_queued.length;
  const unresolvedCount = res.unresolved_barrier.length;
  const ineligibleCount = res.ineligible.length;
  const failedCount = res.failed.length;
  const parts: string[] = [];
  if (alreadyQueuedCount > 0) parts.push(`${alreadyQueuedCount} already queued`);
  if (unresolvedCount > 0) parts.push(`${unresolvedCount} unresolved barrier`);
  if (ineligibleCount > 0) parts.push(`${ineligibleCount} ineligible`);
  if (failedCount > 0) parts.push(`${failedCount} failed`);
  const detailSuffix = parts.length > 0 ? ` (${parts.join(", ")})` : "";
  if (queuedCount > 0) {
    return (
      `Queued ${queuedCount} discharge clearance proposal${queuedCount === 1 ? "" : "s"} ` +
      `for human approval${detailSuffix}.`
    );
  }
  return `0 discharge clearance proposals queued${detailSuffix || " (no eligible barriers found)"}.`;
}
