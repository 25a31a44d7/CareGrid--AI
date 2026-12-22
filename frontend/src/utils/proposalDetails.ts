import type { Patient, Proposal } from "../types";

export function formatUtcTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  return iso.replace("T", " ").replace("+00:00", "Z");
}

export function buildProposalConfirmDetails(
  kind: "approve" | "reject",
  proposal: Proposal
): {
  title: string;
  description: string;
  confirmLabel: string;
  details: { label: string; value: string }[];
} {
  const isPlacement = proposal.proposal_type === "placement";
  const typeLabel = isPlacement
    ? "Patient Placement (Operational Coordination)"
    : "Discharge Clearance (Operational Only — Not Clinical Discharge)";

  const title =
    kind === "approve"
      ? isPlacement
        ? "Confirm Placement Approval"
        : "Confirm Discharge Clearance Approval"
      : isPlacement
      ? "Confirm Placement Rejection"
      : "Confirm Discharge Clearance Rejection";

  const description =
    kind === "approve"
      ? isPlacement
        ? "Backend will recheck patient, bed, unit acuity, and active staff constraints before admitting this synthetic arrival."
        : "Backend will recheck barrier readiness and bed occupancy, resolve the barrier, and return the bed to available without making a clinical discharge decision."
      : "Rejecting persists the decision in the audit log without changing patient placement, bed availability, staff load, or discharge barrier status.";

  const confirmLabel =
    kind === "approve"
      ? isPlacement
        ? "Confirm & Apply Placement"
        : "Confirm & Clear Bed"
      : "Confirm Rejection";

  const details: { label: string; value: string }[] = [
    { label: "Proposal ID", value: proposal.id },
    { label: "Proposal Type", value: typeLabel },
    isPlacement
      ? {
          label: "Patient",
          value: proposal.patient_id
            ? `${proposal.patient_code || "—"} (${proposal.patient_id})`
            : proposal.patient_code || "—",
        }
      : { label: "Discharge Barrier", value: proposal.barrier_id || "—" },
    {
      label: isPlacement ? "Target Unit & Bed" : "Target Unit & Bed to Free",
      value: `${proposal.target_unit} · ${proposal.bed_id || "—"}`,
    },
  ];

  if (isPlacement) {
    details.push({
      label: "Assigned Team",
      value: `${proposal.doctor_name || "—"} & ${proposal.nurse_name || "—"}`,
    });
  } else {
    details.push({
      label: "Current Occupant",
      value: proposal.patient_code || "—",
    });
  }

  return { title, description, confirmLabel, details };
}

export function buildProposalDetailRows(
  proposal: Proposal,
  patients: Patient[] = []
): { label: string; value: string }[] {
  const isPlacement = proposal.proposal_type === "placement";
  const matchedPatient =
    isPlacement && proposal.patient_id
      ? patients.find((p) => p.id === proposal.patient_id)
      : undefined;

  const rows: { label: string; value: string }[] = [
    { label: "Proposal ID", value: proposal.id },
    {
      label: "Proposal Type",
      value: isPlacement
        ? "Patient Placement"
        : "Operational Discharge Clearance (Not Clinical Discharge)",
    },
    { label: "Current Status", value: proposal.status.toUpperCase() },
  ];

  if (isPlacement) {
    rows.push({
      label: "Patient ID / Code",
      value: proposal.patient_id
        ? `${proposal.patient_id} (${proposal.patient_code || "—"})`
        : proposal.patient_code || "—",
    });
    rows.push({
      label: "Acuity & Waiting Info",
      value: matchedPatient
        ? `${matchedPatient.acuity_label} · ${matchedPatient.wait_minutes} min wait · ${matchedPatient.arrival_type}`
        : "—",
    });
  } else {
    rows.push({
      label: "Discharge Barrier ID",
      value: proposal.barrier_id || "—",
    });
    rows.push({
      label: "Current Occupant",
      value: proposal.patient_code || "—",
    });
  }

  rows.push({
    label: "Target Unit & Bed",
    value: `${proposal.target_unit} · ${proposal.bed_id || "—"}`,
  });

  if (isPlacement) {
    rows.push({
      label: "Assigned Doctor",
      value: proposal.doctor_name
        ? proposal.doctor_id
          ? `${proposal.doctor_name} (${proposal.doctor_id})`
          : proposal.doctor_name
        : "—",
    });
    rows.push({
      label: "Assigned Nurse",
      value: proposal.nurse_name
        ? proposal.nurse_id
          ? `${proposal.nurse_name} (${proposal.nurse_id})`
          : proposal.nurse_name
        : "—",
    });
  }

  rows.push({ label: "Agent Source", value: proposal.agent_source });
  rows.push({ label: "Created Timestamp", value: formatUtcTimestamp(proposal.created_at) });

  if (proposal.status !== "pending") {
    rows.push({ label: "Decision Timestamp", value: formatUtcTimestamp(proposal.decided_at) });
    rows.push({
      label: "Reviewer & Role",
      value: proposal.reviewer_role
        ? `${proposal.decided_by || "Operator"} (${proposal.reviewer_role})`
        : proposal.decided_by || "—",
    });
    rows.push({ label: "Decision Note", value: proposal.decision_note || "—" });
    if (proposal.audit_event_id) {
      rows.push({
        label: "Audit Record",
        value: `#${proposal.audit_event_id} — ${proposal.audit_summary || ""}`,
      });
    }
  }

  return rows;
}
