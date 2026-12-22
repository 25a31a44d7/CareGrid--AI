import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, setApiAuthToken, setApiCookieSessionActive, setOnUnauthorized } from "../api";
import type {
  DashboardData,
  DemoLoginRole,
  QueueReadyDischargesResponse,
  SurgeSimulationRequest,
  SurgeSimulationResult,
  UserInfo,
} from "../types";
import {
  STALE_SESSION_PUBLIC_DEMO_NOTICE,
  formatAgentAnalysisFeedback,
  formatProposalGenerationFeedback,
  formatQueueDischargesFeedback,
  isLocalDemoLoginVisible,
  loadDashboardWithStaleFallback,
  shouldClearErrorOnRefreshSuccess,
  type ErrorSource,
} from "../utils/operationFeedback";

const SESSION_STORAGE_KEY = "caregrid_access_token";

interface CareGridContextValue {
  data: DashboardData | null;
  currentUser: UserInfo | null;
  isAuthenticated: boolean;
  isPublicDemo: boolean;
  isDemoLoginEnabled: boolean;
  canAnalyzeOrGenerate: boolean;
  canApproveOrReject: boolean;
  canResetDemo: boolean;
  canSimulate: boolean;
  loading: boolean;
  refreshing: boolean;
  lastSyncedAt: string | null;
  isStale: boolean;
  simResult: SurgeSimulationResult | null;
  busy: string | null;
  lastAgentDurationMs: number | null;
  errorMsg: string | null;
  simError: string | null;
  infoMsg: string | null;
  operatorName: string;
  operatorModalOpen: boolean;
  setOperatorModalOpen: (open: boolean) => void;
  login: (username: string, password: string) => Promise<void>;
  demoLogin: (role: DemoLoginRole) => Promise<UserInfo>;
  logout: () => Promise<void>;
  clearError: () => void;
  clearInfo: () => void;
  refresh: (options?: { preserveError?: boolean; expiredSession?: boolean }) => Promise<void>;
  analyzeAgents: () => Promise<boolean>;
  generateProposals: () => Promise<DashboardData | null>;
  queueReadyDischarges: () => Promise<QueueReadyDischargesResponse | null>;
  approveProposal: (id: string, note?: string) => Promise<boolean>;
  rejectProposal: (id: string, note?: string) => Promise<boolean>;
  runSimulation: (payload: Omit<SurgeSimulationRequest, "actor">) => Promise<SurgeSimulationResult | null>;
  clearSimulation: () => void;
  resetDemo: () => Promise<boolean>;
}

const CareGridContext = createContext<CareGridContextValue | null>(null);

function readStoredToken(): string | null {
  try {
    return sessionStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(SESSION_STORAGE_KEY, token);
    } else {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage failure
  }
}

export function CareGridProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [currentUser, setCurrentUser] = useState<UserInfo | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [isStale, setIsStale] = useState<boolean>(false);
  const [simResult, setSimResult] = useState<SurgeSimulationResult | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lastAgentDurationMs, setLastAgentDurationMs] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [operatorModalOpen, setOperatorModalOpen] = useState<boolean>(false);
  const errorSourceRef = useRef<ErrorSource>(null);
  const dataRef = useRef<DashboardData | null>(null);
  const currentUserRef = useRef<UserInfo | null>(null);
  const busyRef = useRef<string | null>(null);

  const startBusy = useCallback((label: string): boolean => {
    if (busyRef.current !== null) return false;
    busyRef.current = label;
    setBusy(label);
    return true;
  }, []);

  const stopBusy = useCallback(() => {
    busyRef.current = null;
    setBusy(null);
  }, []);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  const clearSessionState = useCallback(() => {
    setApiAuthToken(null);
    setApiCookieSessionActive(false);
    writeStoredToken(null);
    currentUserRef.current = null;
    setCurrentUser(null);
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      clearSessionState();
      errorSourceRef.current = "action";
      setErrorMsg("Session expired or signed out. Returned to public read-only mode.");
    });
    return () => setOnUnauthorized(null);
  }, [clearSessionState]);

  const refresh = useCallback(async (options?: { preserveError?: boolean; expiredSession?: boolean }) => {
    setRefreshing(true);
    try {
      const { data: res, recoveredFromExpiredSession } = await loadDashboardWithStaleFallback(
        (anonymous = false) => api.getDashboard(anonymous),
        clearSessionState,
        true
      );
      setData(res);
      dataRef.current = res;
      setLastSyncedAt(new Date().toISOString());
      setIsStale(false);
      if (res.access_mode === "authenticated" && currentUserRef.current === null) {
        try {
          const me = await api.me();
          setApiCookieSessionActive(true);
          currentUserRef.current = me;
          setCurrentUser(me);
        } catch {
          clearSessionState();
        }
      } else if (res.access_mode === "public_readonly_demo" && currentUserRef.current !== null) {
        clearSessionState();
      }
      if (shouldClearErrorOnRefreshSuccess(errorSourceRef.current, options?.preserveError)) {
        errorSourceRef.current = null;
        setErrorMsg(null);
      }
      if ((recoveredFromExpiredSession || options?.expiredSession) && !options?.preserveError) {
        setInfoMsg(STALE_SESSION_PUBLIC_DEMO_NOTICE);
      }
    } catch (err) {
      errorSourceRef.current = "load";
      if (dataRef.current !== null) {
        setIsStale(true);
      }
      setErrorMsg(err instanceof Error ? err.message : "Failed to load CareGrid operational data.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [clearSessionState]);

  useEffect(() => {
    let active = true;
    const bootstrapSessionAndLoad = async () => {
      let hadExpiredToken = false;
      const stored = readStoredToken();
      if (stored) {
        setApiAuthToken(stored);
        try {
          const me = await api.me();
          if (active) {
            setCurrentUser(me);
          }
        } catch {
          hadExpiredToken = true;
          errorSourceRef.current = null;
          setErrorMsg(null);
          clearSessionState();
        }
      }
      if (active) {
        await refresh({ expiredSession: hadExpiredToken });
      }
    };
    void bootstrapSessionAndLoad();
    return () => {
      active = false;
    };
  }, [clearSessionState, refresh]);

  const login = useCallback(
    async (username: string, password: string) => {
      const res = await api.login(username, password);
      setApiAuthToken(res.access_token);
      setApiCookieSessionActive(true);
      writeStoredToken(res.access_token);
      currentUserRef.current = res.user;
      setCurrentUser(res.user);
      setOperatorModalOpen(false);
      errorSourceRef.current = null;
      setErrorMsg(null);
      setInfoMsg(`Signed in as ${res.user.display_name} (${res.user.role}).`);
      await refresh();
    },
    [refresh]
  );

  const demoLogin = useCallback(
    async (role: DemoLoginRole): Promise<UserInfo> => {
      const res = await api.demoLogin(role);
      setApiAuthToken(null);
      writeStoredToken(null);
      setApiCookieSessionActive(true);
      currentUserRef.current = res.user;
      setCurrentUser(res.user);
      setOperatorModalOpen(false);
      errorSourceRef.current = null;
      setErrorMsg(null);
      setInfoMsg(`Signed in with local demo account: ${res.user.display_name} (${res.user.role}).`);
      await refresh();
      return res.user;
    },
    [refresh]
  );

  const logout = useCallback(async () => {
    if (!startBusy("logout")) return;
    errorSourceRef.current = null;
    setErrorMsg(null);
    try {
      await api.logout();
    } catch {
      // session may already be expired; clear client token regardless
    } finally {
      clearSessionState();
      stopBusy();
      setInfoMsg("Signed out. Viewing public read-only synthetic demo.");
      await refresh();
    }
  }, [clearSessionState, refresh, startBusy, stopBusy]);

  const operatorName = currentUser ? currentUser.display_name : "Public Demo (Read-Only)";

  const runAction = useCallback(
    async (
      label: string,
      fn: () => Promise<DashboardData>,
      successText: string | ((updated: DashboardData) => string)
    ): Promise<boolean> => {
      if (!startBusy(label)) return false;
      errorSourceRef.current = null;
      setErrorMsg(null);
      setInfoMsg(null);
      try {
        const updated = await fn();
        setData(updated);
        dataRef.current = updated;
        setLastSyncedAt(new Date().toISOString());
        setIsStale(false);
        setInfoMsg(typeof successText === "function" ? successText(updated) : successText);
        return true;
      } catch (err) {
        errorSourceRef.current = "action";
        setErrorMsg(err instanceof Error ? err.message : "Action failed.");
        await refresh({ preserveError: true });
        return false;
      } finally {
        stopBusy();
      }
    },
    [refresh, startBusy, stopBusy]
  );

  const analyzeAgents = useCallback(async () => {
    const started = performance.now();
    const ok = await runAction(
      "analyze",
      () => api.analyzeAgents(operatorName),
      (updated) => formatAgentAnalysisFeedback(updated)
    );
    if (ok) {
      setLastAgentDurationMs(Math.round(performance.now() - started));
    }
    return ok;
  }, [operatorName, runAction]);

  const generateProposals = useCallback(async (): Promise<DashboardData | null> => {
    if (!startBusy("generate")) return null;
    const started = performance.now();
    const beforeSnapshot = dataRef.current;
    errorSourceRef.current = null;
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const updated = await api.generateProposals(operatorName);
      setData(updated);
      dataRef.current = updated;
      setLastSyncedAt(new Date().toISOString());
      setIsStale(false);
      setLastAgentDurationMs(Math.round(performance.now() - started));
      setInfoMsg(formatProposalGenerationFeedback(beforeSnapshot, updated));
      return updated;
    } catch (err) {
      errorSourceRef.current = "action";
      setErrorMsg(err instanceof Error ? err.message : "Failed to generate proposals.");
      await refresh({ preserveError: true });
      return null;
    } finally {
      stopBusy();
    }
  }, [operatorName, refresh, startBusy, stopBusy]);

  const queueReadyDischarges = useCallback(async (): Promise<QueueReadyDischargesResponse | null> => {
    if (!startBusy("queue-discharges")) return null;
    errorSourceRef.current = null;
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await api.queueReadyDischarges();
      setData(res.dashboard);
      dataRef.current = res.dashboard;
      setLastSyncedAt(new Date().toISOString());
      setIsStale(false);
      setInfoMsg(formatQueueDischargesFeedback(res));
      return res;
    } catch (err) {
      errorSourceRef.current = "action";
      setErrorMsg(err instanceof Error ? err.message : "Failed to queue ready discharges.");
      await refresh({ preserveError: true });
      return null;
    } finally {
      stopBusy();
    }
  }, [refresh, startBusy, stopBusy]);

  const approveProposal = useCallback(
    async (id: string, note?: string) => {
      return runAction(
        `approve-${id}`,
        () => api.approveProposal(id, operatorName, note),
        `Approved ${id} after pre-apply constraint recheck.`
      );
    },
    [operatorName, runAction]
  );

  const rejectProposal = useCallback(
    async (id: string, note?: string) => {
      return runAction(
        `reject-${id}`,
        () => api.rejectProposal(id, operatorName, note),
        `Rejected ${id}. Live hospital records were not altered.`
      );
    },
    [operatorName, runAction]
  );

  const runSimulation = useCallback(
    async (payload: Omit<SurgeSimulationRequest, "actor">): Promise<SurgeSimulationResult | null> => {
      if (!startBusy("simulating")) return null;
      errorSourceRef.current = null;
      setErrorMsg(null);
      setSimError(null);
      setInfoMsg(null);
      try {
        const res = await api.runSurgeSimulation({ ...payload, actor: operatorName });
        setSimResult(res);
        if (!res.stateless_public_preview) {
          await refresh({ preserveError: true });
        }
        setInfoMsg(
          res.stateless_public_preview
            ? "Stateless public dry-run completed. No database or audit records were modified."
            : "Dry-run surge simulation completed. Live hospital records remain unchanged."
        );
        return res;
      } catch (err) {
        const message = err instanceof Error ? err.message : "Surge simulation failed.";
        errorSourceRef.current = "action";
        setSimError(message);
        setErrorMsg(message);
        return null;
      } finally {
        stopBusy();
      }
    },
    [operatorName, refresh, startBusy, stopBusy]
  );

  const resetDemo = useCallback(async () => {
    setSimResult(null);
    setSimError(null);
    return runAction(
      "reset",
      () => api.resetDemo(operatorName),
      "Demo restored to baseline synthetic scenario (30 beds / 5 ED, 12 arrivals, 8 MD, 15 RN)."
    );
  }, [operatorName, runAction]);

  const isAuthenticated = currentUser !== null;
  const isPublicDemo = !isAuthenticated && Boolean(data?.demo_mode);
  const isDemoLoginEnabled = isLocalDemoLoginVisible(
    data,
    import.meta.env.VITE_ENABLE_DEMO_LOGIN
  );
  const canAnalyzeOrGenerate = currentUser?.role === "ADMIN" || currentUser?.role === "COORDINATOR";
  const canApproveOrReject = currentUser?.role === "ADMIN" || currentUser?.role === "APPROVER";
  const canResetDemo = currentUser?.role === "ADMIN";
  const canSimulate = isAuthenticated
    ? currentUser?.role === "ADMIN" || currentUser?.role === "COORDINATOR"
    : Boolean(data?.demo_mode);

  return (
    <CareGridContext.Provider
      value={{
        data,
        currentUser,
        isAuthenticated,
        isPublicDemo,
        isDemoLoginEnabled,
        canAnalyzeOrGenerate,
        canApproveOrReject,
        canResetDemo,
        canSimulate,
        loading,
        refreshing,
        lastSyncedAt,
        isStale,
        simResult,
        busy,
        lastAgentDurationMs,
        errorMsg,
        simError,
        infoMsg,
        operatorName,
        operatorModalOpen,
        setOperatorModalOpen,
        login,
        demoLogin,
        logout,
        clearError: () => {
          errorSourceRef.current = null;
          setErrorMsg(null);
          setSimError(null);
        },
        clearInfo: () => setInfoMsg(null),
        refresh,
        analyzeAgents,
        generateProposals,
        queueReadyDischarges,
        approveProposal,
        rejectProposal,
        runSimulation,
        clearSimulation: () => {
          setSimResult(null);
          setSimError(null);
        },
        resetDemo,
      }}
    >
      {children}
    </CareGridContext.Provider>
  );
}

export function useCareGrid(): CareGridContextValue {
  const ctx = useContext(CareGridContext);
  if (!ctx) {
    throw new Error("useCareGrid must be used within CareGridProvider");
  }
  return ctx;
}
