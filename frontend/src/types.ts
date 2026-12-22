export interface Unit {
  id: string;
  name: string;
  total_beds: number;
  available_beds: number;
  occupied_beds: number;
  cleaning_beds: number;
  blocked_beds: number;
  occupancy_pct: number;
  compatible_acuity_min: number;
  compatible_acuity_max: number;
  is_emergency: boolean;
}

export interface Bed {
  id: string;
  label: string;
  unit_id: string;
  status: "available" | "occupied" | "cleaning" | "blocked";
  patient_code: string | null;
  notes: string | null;
}

export interface Patient {
  id: string;
  synthetic_code: string;
  acuity_level: number;
  acuity_label: string;
  wait_minutes: number;
  target_unit: string;
  arrival_type: string;
  status: "waiting" | "assigned" | "admitted";
  assigned_bed_id: string | null;
  assigned_doctor_id: string | null;
  assigned_nurse_id: string | null;
  operational_note: string;
}

export interface StaffMember {
  id: string;
  synthetic_name: string;
  role: "doctor" | "nurse";
  unit_id: string;
  active: boolean;
  current_load: number;
  max_load: number;
  shift_label: string;
}

export interface DischargeBarrier {
  id: string;
  bed_id: string;
  unit_id: string;
  patient_code: string;
  barrier_type: string;
  summary: string;
  status: "active" | "ready_for_review" | "resolved";
  ready_to_clear: boolean;
  updated_at: string;
}

export interface Proposal {
  id: string;
  proposal_type: "placement" | "discharge_clearance";
  status: "pending" | "approved" | "rejected" | "invalidated";
  patient_id: string | null;
  patient_code: string | null;
  bed_id: string | null;
  doctor_id: string | null;
  doctor_name: string | null;
  nurse_id: string | null;
  nurse_name: string | null;
  barrier_id: string | null;
  target_unit: string;
  priority_score: number;
  rationale: string;
  agent_source: string;
  constraints_checked: string[];
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
  reviewer_role?: string | null;
  decision_note: string | null;
  audit_event_id?: number | null;
  audit_summary?: string | null;
}

export interface AuditLog {
  id: number;
  timestamp: string;
  event_type: string;
  actor: string;
  summary: string;
  details: Record<string, unknown>;
}

export interface AgentOutput {
  agent_name: string;
  title: string;
  status: string;
  summary: string;
  highlights: string[];
  error?: string | null;
}

export interface AlertItem {
  severity: "critical" | "warning" | "info";
  unit_id: string | null;
  title: string;
  message: string;
}

export interface AgentRun {
  run_id: string;
  timestamp: string;
  status?: "completed" | "failed" | "partial";
  failed_agent?: string | null;
  failure_reason?: string | null;
  orchestration_mode: "langgraph" | "deterministic_fallback";
  optimizer_mode: "ortools" | "deterministic_fallback";
  llm_mode: "gemini" | "deterministic_local";
  llm_summary: string | null;
  agents: AgentOutput[];
  alerts: AlertItem[];
}

export interface SummaryStats {
  total_beds: number;
  emergency_beds: number;
  available_beds: number;
  occupied_beds: number;
  cleaning_beds: number;
  blocked_beds: number;
  overall_occupancy_pct: number;
  waiting_patients: number;
  total_incoming_patients: number;
  active_doctors: number;
  total_doctors: number;
  active_nurses: number;
  total_nurses: number;
  pending_proposals: number;
  ready_discharge_barriers: number;
}

export interface UserInfo {
  id: string;
  username: string;
  display_name: string;
  role: "ADMIN" | "COORDINATOR" | "APPROVER" | "VIEWER";
  hospital_id: string;
}

export interface CreateUserPayload {
  username: string;
  display_name: string;
  role: "ADMIN" | "COORDINATOR" | "APPROVER" | "VIEWER";
  password: string;
  hospital_id: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  expires_at: string;
  user: UserInfo;
}

export type DemoLoginRole = "ADMIN" | "APPROVER" | "COORDINATOR" | "VIEWER";

export interface DemoLoginResponse {
  token_type: "httponly_cookie";
  expires_at: string;
  user: UserInfo;
}

export interface DashboardData {
  disclaimer: string;
  demo_mode?: boolean;
  demo_login_enabled?: boolean;
  access_mode?: "public_readonly_demo" | "authenticated";
  audit_logs_restricted?: boolean;
  hospital_id?: string;
  data_sources_present?: string[];
  runtime_modes: Record<string, string>;
  summary: SummaryStats;
  units: Unit[];
  beds: Bed[];
  patients: Patient[];
  staff: StaffMember[];
  discharge_barriers: DischargeBarrier[];
  proposals: Proposal[];
  latest_agent_run: AgentRun | null;
  audit_logs: AuditLog[];
}

export interface SurgeSimulationRequest {
  additional_patients: number;
  target_unit: string;
  acuity_tier: number | "MIXED";
  include_ready_discharges: boolean;
  actor: string;
}

export interface ProjectedPlacement {
  patient_code: string;
  is_surge_synthetic: boolean;
  acuity_level: number;
  target_unit: string;
  projected_bed_id: string | null;
  projected_doctor: string | null;
  projected_nurse: string | null;
  status: "projected_placed" | "unmet_demand";
  reason: string;
}

export interface ProjectedUnitOutcome {
  unit_id: string;
  unit_name: string;
  total_beds: number;
  current_occupied: number;
  current_available: number;
  projected_new_placements: number;
  projected_occupied: number;
  projected_available: number;
  projected_unmet: number;
  current_occupancy_pct: number;
  projected_occupancy_pct: number;
}

export interface SurgeSimulationResult {
  dry_run: boolean;
  stateless_public_preview?: boolean;
  disclaimer: string;
  optimizer_mode: "ortools" | "deterministic_fallback";
  additional_patients_requested: number;
  total_waiting_considered: number;
  projected_placements_count: number;
  unmet_demand_count: number;
  overall_current_occupancy_pct: number;
  overall_projected_occupancy_pct: number;
  unit_outcomes: ProjectedUnitOutcome[];
  placements: ProjectedPlacement[];
  alerts: AlertItem[];
  summary_text: string;
}

export interface DischargeQueueItem {
  barrier_id: string;
  bed_id: string;
  unit_id: string;
  patient_code: string;
  barrier_type: string;
  barrier_status: string;
  outcome: "queued" | "skipped";
  category: "queued" | "already_queued" | "unresolved_barrier" | "ineligible" | "failed";
  reason: string;
  proposal_id: string | null;
}

export interface QueueReadyDischargesResponse {
  dashboard: DashboardData;
  queued: DischargeQueueItem[];
  skipped: DischargeQueueItem[];
  already_queued: DischargeQueueItem[];
  unresolved_barrier: DischargeQueueItem[];
  ineligible: DischargeQueueItem[];
  failed: DischargeQueueItem[];
}
