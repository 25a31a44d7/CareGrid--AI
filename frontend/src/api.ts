import type { DashboardData, SurgeSimulationRequest, SurgeSimulationResult } from "./types";

const rawBase = (import.meta.env.VITE_API_BASE_URL as string | undefined) || "";
const API_BASE = rawBase.trim().replace(/\/+$/, "");

async function requestJson<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Content-Type": "application/json",
    },
    ...options,
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      if (body && typeof body.detail === "string") {
        detail = body.detail;
      }
    } catch {
      // ignore json parse failure
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getDashboard: () => requestJson<DashboardData>("/api/dashboard"),
  analyzeAgents: (actor = "Shift Operations Lead") =>
    requestJson<DashboardData>("/api/agents/analyze", {
      method: "POST",
      body: JSON.stringify({ generate_proposals: false, actor }),
    }),
  generateProposals: (actor = "Shift Operations Lead") =>
    requestJson<DashboardData>("/api/proposals/generate", {
      method: "POST",
      body: JSON.stringify({ generate_proposals: true, actor }),
    }),
  approveProposal: (id: string, actor = "Shift Operations Lead", note?: string) =>
    requestJson<DashboardData>(`/api/proposals/${id}/approve`, {
      method: "POST",
      body: JSON.stringify({ actor, note }),
    }),
  rejectProposal: (id: string, actor = "Shift Operations Lead", note?: string) =>
    requestJson<DashboardData>(`/api/proposals/${id}/reject`, {
      method: "POST",
      body: JSON.stringify({ actor, note }),
    }),
  runSurgeSimulation: (payload: SurgeSimulationRequest) =>
    requestJson<SurgeSimulationResult>("/api/simulation/surge", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  resetDemo: (actor = "Shift Operations Lead") =>
    requestJson<DashboardData>("/api/demo/reset", {
      method: "POST",
      body: JSON.stringify({ actor }),
    }),
};
