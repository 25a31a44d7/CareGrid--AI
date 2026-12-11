"""Pydantic schemas for CareGrid API requests and responses."""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field


class UnitOut(BaseModel):
    id: str
    name: str
    total_beds: int
    available_beds: int
    occupied_beds: int
    cleaning_beds: int
    blocked_beds: int
    occupancy_pct: float
    compatible_acuity_min: int
    compatible_acuity_max: int
    is_emergency: bool


class BedOut(BaseModel):
    id: str
    label: str
    unit_id: str
    status: Literal["available", "occupied", "cleaning", "blocked"]
    patient_code: str | None = None
    notes: str | None = None


class PatientOut(BaseModel):
    id: str
    synthetic_code: str
    acuity_level: int = Field(ge=1, le=5)
    acuity_label: str
    wait_minutes: int
    target_unit: str
    arrival_type: str
    status: Literal["waiting", "assigned", "admitted"]
    assigned_bed_id: str | None = None
    assigned_doctor_id: str | None = None
    assigned_nurse_id: str | None = None
    operational_note: str


class StaffOut(BaseModel):
    id: str
    synthetic_name: str
    role: Literal["doctor", "nurse"]
    unit_id: str
    active: bool
    current_load: int
    max_load: int
    shift_label: str


class DischargeBarrierOut(BaseModel):
    id: str
    bed_id: str
    unit_id: str
    patient_code: str
    barrier_type: str
    summary: str
    status: Literal["active", "ready_for_review", "resolved"]
    ready_to_clear: bool
    updated_at: str


class ProposalOut(BaseModel):
    id: str
    proposal_type: Literal["placement", "discharge_clearance"]
    status: Literal["pending", "approved", "rejected", "invalidated"]
    patient_id: str | None = None
    patient_code: str | None = None
    bed_id: str | None = None
    doctor_id: str | None = None
    doctor_name: str | None = None
    nurse_id: str | None = None
    nurse_name: str | None = None
    barrier_id: str | None = None
    target_unit: str
    priority_score: float
    rationale: str
    agent_source: str
    constraints_checked: list[str]
    created_at: str
    decided_at: str | None = None
    decided_by: str | None = None
    decision_note: str | None = None


class AuditLogOut(BaseModel):
    id: int
    timestamp: str
    event_type: str
    actor: str
    summary: str
    details: dict[str, Any]


class AgentOutputOut(BaseModel):
    agent_name: str
    title: str
    status: str
    summary: str
    highlights: list[str]


class AlertOut(BaseModel):
    severity: Literal["critical", "warning", "info"]
    unit_id: str | None = None
    title: str
    message: str


class AgentRunOut(BaseModel):
    run_id: str
    timestamp: str
    orchestration_mode: Literal["langgraph", "deterministic_fallback"]
    optimizer_mode: Literal["ortools", "deterministic_fallback"]
    llm_mode: Literal["gemini", "deterministic_local"]
    llm_summary: str | None = None
    agents: list[AgentOutputOut]
    alerts: list[AlertOut]


class SummaryStatsOut(BaseModel):
    total_beds: int
    emergency_beds: int
    available_beds: int
    occupied_beds: int
    cleaning_beds: int
    blocked_beds: int
    overall_occupancy_pct: float
    waiting_patients: int
    total_incoming_patients: int
    active_doctors: int
    total_doctors: int
    active_nurses: int
    total_nurses: int
    pending_proposals: int
    ready_discharge_barriers: int


class DashboardOut(BaseModel):
    disclaimer: str
    runtime_modes: dict[str, str]
    summary: SummaryStatsOut
    units: list[UnitOut]
    beds: list[BedOut]
    patients: list[PatientOut]
    staff: list[StaffOut]
    discharge_barriers: list[DischargeBarrierOut]
    proposals: list[ProposalOut]
    latest_agent_run: AgentRunOut | None = None
    audit_logs: list[AuditLogOut]


class ProposalDecisionRequest(BaseModel):
    actor: str = Field(default="Shift Operations Lead", min_length=1, max_length=80)
    note: str | None = Field(default=None, max_length=300)


class AnalyzeRequest(BaseModel):
    generate_proposals: bool = False
    actor: str = Field(default="Operations Coordinator", min_length=1, max_length=80)


class SurgeSimulationRequest(BaseModel):
    additional_patients: int = Field(default=6, ge=1, le=30)
    target_unit: str = Field(default="MIXED")
    acuity_tier: int | Literal["MIXED"] = Field(default="MIXED")
    include_ready_discharges: bool = Field(default=False)
    actor: str = Field(default="Operations Coordinator", min_length=1, max_length=80)


class ProjectedPlacementOut(BaseModel):
    patient_code: str
    is_surge_synthetic: bool
    acuity_level: int
    target_unit: str
    projected_bed_id: str | None = None
    projected_doctor: str | None = None
    projected_nurse: str | None = None
    status: Literal["projected_placed", "unmet_demand"]
    reason: str


class ProjectedUnitOutcomeOut(BaseModel):
    unit_id: str
    unit_name: str
    total_beds: int
    current_occupied: int
    current_available: int
    projected_new_placements: int
    projected_occupied: int
    projected_available: int
    projected_unmet: int
    current_occupancy_pct: float
    projected_occupancy_pct: float


class SurgeSimulationOut(BaseModel):
    dry_run: bool = True
    disclaimer: str
    optimizer_mode: Literal["ortools", "deterministic_fallback"]
    additional_patients_requested: int
    total_waiting_considered: int
    projected_placements_count: int
    unmet_demand_count: int
    overall_current_occupancy_pct: float
    overall_projected_occupancy_pct: float
    unit_outcomes: list[ProjectedUnitOutcomeOut]
    placements: list[ProjectedPlacementOut]
    alerts: list[AlertOut]
    summary_text: str
