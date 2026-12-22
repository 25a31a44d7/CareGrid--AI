import type {
  CreateUserPayload,
  DashboardData,
  DemoLoginResponse,
  DemoLoginRole,
  LoginResponse,
  QueueReadyDischargesResponse,
  SurgeSimulationRequest,
  SurgeSimulationResult,
  UserInfo,
} from "./types";
import { formatApiErrorMessage } from "./utils/operationFeedback";

const rawBase = (import.meta.env.VITE_API_BASE_URL as string | undefined) || "";
const API_BASE = rawBase.trim().replace(/\/+$/, "");

let authToken: string | null = null;
let cookieSessionActive = false;
let unauthorizedHandler: (() => void) | null = null;

export function setApiAuthToken(token: string | null): void {
  authToken = token;
}

export function setApiCookieSessionActive(active: boolean): void {
  cookieSessionActive = active;
}

export function setOnUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const omitAuth = options?.credentials === "omit";
  if (authToken && !omitAuth && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${authToken}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: options?.credentials ?? "same-origin",
    headers,
  });

  if (!res.ok) {
    if (
      res.status === 401 &&
      path !== "/api/auth/login" &&
      path !== "/api/auth/demo-login" &&
      !omitAuth &&
      (authToken || cookieSessionActive) &&
      unauthorizedHandler
    ) {
      unauthorizedHandler();
    }
    let detail = `Request failed (HTTP ${res.status})`;
    const rawText = await res.text().catch(() => "");
    try {
      const parsed = rawText ? (JSON.parse(rawText) as unknown) : null;
      detail = formatApiErrorMessage(res.status, parsed, rawText);
    } catch {
      detail = formatApiErrorMessage(res.status, null, rawText);
    }
    throw new ApiError(detail, res.status);
  }
  return res.json() as Promise<T>;
}

export const api = {
  login: (username: string, password: string) =>
    requestJson<LoginResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  demoLogin: (role: DemoLoginRole) =>
    requestJson<DemoLoginResponse>("/api/auth/demo-login", {
      method: "POST",
      body: JSON.stringify({ role }),
    }),
  logout: () =>
    requestJson<{ status: string }>("/api/auth/logout", {
      method: "POST",
    }),
  me: () => requestJson<UserInfo>("/api/auth/me"),
  getDashboard: (anonymous = false) =>
    requestJson<DashboardData>(
      "/api/dashboard",
      anonymous ? { credentials: "omit" } : undefined
    ),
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
  queueReadyDischarges: () =>
    requestJson<QueueReadyDischargesResponse>("/api/discharges/queue-ready", {
      method: "POST",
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
  listUsers: () => requestJson<UserInfo[]>("/api/admin/users"),
  createUser: (payload: CreateUserPayload) =>
    requestJson<UserInfo>("/api/admin/users", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  revokeUserSessions: (userId: string) =>
    requestJson<{ status: string; revoked_count: number }>(`/api/admin/users/${userId}/revoke-sessions`, {
      method: "POST",
    }),
};
