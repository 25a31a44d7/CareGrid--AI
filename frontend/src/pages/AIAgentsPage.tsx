import { useState } from "react";
import { AlertTriangle, Bot, ChevronDown, ChevronUp, Clock, Play, Sparkles } from "lucide-react";
import { CommandLayout } from "../components/CommandLayout";
import { useCareGrid } from "../context/CareGridContext";

const AGENT_STAGES = [
  {
    step: "Stage 1",
    agent_name: "triage_support",
    title: "Triage Support",
    responsibility: "Prioritizes waiting arrivals strictly by synthetic acuity tier and wait time.",
  },
  {
    step: "Stage 2",
    agent_name: "bed_manager",
    title: "Bed Manager",
    responsibility: "Matches prioritized arrivals to compatible available beds.",
  },
  {
    step: "Stage 3",
    agent_name: "staff_allocation",
    title: "Staff Allocation",
    responsibility: "Assigns active same-unit doctors and nurses while balancing workload.",
  },
  {
    step: "Stage 4",
    agent_name: "discharge_coordinator",
    title: "Discharge Coordination",
    responsibility: "Tracks discharge barriers and prepares ready items for human review.",
  },
  {
    step: "Stage 5",
    agent_name: "surge_monitor",
    title: "Surge Monitor",
    responsibility: "Detects unit bottlenecks and summarizes operational posture.",
  },
];

export function AIAgentsPage() {
  const { data, busy, lastAgentDurationMs, analyzeAgents, generateProposals } = useCareGrid();
  const [showArchitecture, setShowArchitecture] = useState(false);

  if (!data) {
    return (
      <CommandLayout title="AI Agents">
        <div className="card">Loading AI workflow...</div>
      </CommandLayout>
    );
  }

  const { runtime_modes, latest_agent_run } = data;
  const isRunning = busy === "analyze" || busy === "generate";

  return (
    <CommandLayout title="AI Agents">
      <div className="page-subbar">
        <p className="page-oneliner">
          Five connected operational agents executing sequentially before human proposal review.
        </p>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy !== null}
            onClick={() => void analyzeAgents()}
            title="Execute all 5 LangGraph agents on current live state"
          >
            <Play size={15} /> {busy === "analyze" ? "Running Agent Analysis..." : "Run Agent Analysis"}
          </button>
          <button
            type="button"
            className="btn btn-navy"
            disabled={busy !== null}
            onClick={() => void generateProposals()}
            title="Execute workflow and queue proposals for human approval"
          >
            <Sparkles size={15} /> {busy === "generate" ? "Generating..." : "Generate Proposals"}
          </button>
        </div>
      </div>

      {/* Latest Run Status Bar */}
      <section className="card" style={{ marginBottom: 16 }}>
        <div className="card-header" style={{ marginBottom: latest_agent_run?.llm_summary || showArchitecture ? 12 : 0 }}>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <span className={`badge ${isRunning ? "badge-warning" : latest_agent_run ? "badge-success" : "badge-navy"}`}>
              {isRunning ? "RUNNING" : latest_agent_run ? `LAST RUN: ${latest_agent_run.run_id}` : "READY"}
            </span>
            {latest_agent_run && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: "0.8rem", color: "var(--text-muted)" }}>
                <Clock size={13} />
                {latest_agent_run.timestamp.replace("T", " ").replace("+00:00", "Z")}
                {lastAgentDurationMs !== null ? ` (${lastAgentDurationMs} ms)` : ""}
              </span>
            )}
          </div>

          <button type="button" className="btn btn-sm" onClick={() => setShowArchitecture((prev) => !prev)}>
            {showArchitecture ? <ChevronUp size={14} /> : <ChevronDown size={14} />} Technical Architecture
          </button>
        </div>

        {latest_agent_run?.llm_summary && (
          <div className="alert-row alert-info">
            <Bot size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>
              <strong>Operational Summary:</strong> {latest_agent_run.llm_summary}
            </div>
          </div>
        )}

        {showArchitecture && (
          <div
            style={{
              marginTop: 12,
              padding: "12px 14px",
              borderRadius: 8,
              background: "var(--bg-subtle)",
              border: "1px solid var(--border)",
              display: "flex",
              flexWrap: "wrap",
              gap: 16,
              fontSize: "0.82rem",
            }}
          >
            <div>
              <span style={{ color: "var(--text-muted)" }}>Orchestration:</span>{" "}
              <strong>{runtime_modes.orchestration}</strong>
            </div>
            <div>
              <span style={{ color: "var(--text-muted)" }}>Constrained Solver:</span>{" "}
              <strong>{runtime_modes.optimizer}</strong>
            </div>
            <div>
              <span style={{ color: "var(--text-muted)" }}>Summary Engine:</span>{" "}
              <strong>{runtime_modes.llm_summary}</strong>
            </div>
          </div>
        )}
      </section>

      {/* Five Connected Workflow Stages */}
      <section className="pipeline-grid" style={{ marginBottom: 18 }}>
        {AGENT_STAGES.map((stage) => {
          const live = latest_agent_run?.agents.find((a) => a.agent_name === stage.agent_name);
          const statusLabel = isRunning ? "RUNNING" : live ? live.status.toUpperCase() : "PENDING";
          const statusBadge = isRunning
            ? "badge-warning"
            : live
            ? "badge-success"
            : "badge";

          return (
            <div key={stage.agent_name} className="stage-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                <span className="badge badge-teal">{stage.step}</span>
                <span className={`badge ${statusBadge}`}>{statusLabel}</span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 7, fontWeight: 700, color: "var(--text-main)" }}>
                <Bot size={16} color="var(--primary)" />
                <span>{stage.title}</span>
              </div>

              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>{stage.responsibility}</div>

              <div
                style={{
                  marginTop: "auto",
                  paddingTop: 10,
                  borderTop: "1px solid var(--border)",
                  fontSize: "0.79rem",
                }}
              >
                {live ? (
                  <>
                    <div style={{ fontWeight: 600, color: "var(--text-main)", marginBottom: 4 }}>{live.summary}</div>
                    <ul style={{ margin: 0, paddingLeft: 16, color: "var(--text-muted)" }}>
                      {live.highlights.slice(0, 2).map((hl, i) => (
                        <li key={i}>{hl}</li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <span style={{ color: "var(--text-muted)" }}>Click Run Agent Analysis to execute.</span>
                )}
              </div>
            </div>
          );
        })}
      </section>

      {latest_agent_run && latest_agent_run.alerts.length > 0 && (
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <AlertTriangle size={16} color="var(--warning)" /> Detected Capacity Alerts ({latest_agent_run.alerts.length})
            </h2>
          </div>
          <div className="stack" style={{ gap: 8 }}>
            {latest_agent_run.alerts.map((al, i) => (
              <div key={i} className={`alert-row alert-${al.severity}`}>
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>
                  <strong>{al.title}:</strong> {al.message}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </CommandLayout>
  );
}
