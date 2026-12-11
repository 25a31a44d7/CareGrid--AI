import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "../api";
import type { DashboardData, SurgeSimulationRequest, SurgeSimulationResult } from "../types";

interface CareGridContextValue {
  data: DashboardData | null;
  loading: boolean;
  refreshing: boolean;
  simResult: SurgeSimulationResult | null;
  busy: string | null;
  lastAgentDurationMs: number | null;
  errorMsg: string | null;
  infoMsg: string | null;
  operatorName: string;
  operatorModalOpen: boolean;
  setOperatorName: (name: string) => void;
  setOperatorModalOpen: (open: boolean) => void;
  clearError: () => void;
  clearInfo: () => void;
  refresh: () => Promise<void>;
  analyzeAgents: () => Promise<boolean>;
  generateProposals: () => Promise<DashboardData | null>;
  approveProposal: (id: string, note?: string) => Promise<boolean>;
  rejectProposal: (id: string, note?: string) => Promise<boolean>;
  runSimulation: (payload: Omit<SurgeSimulationRequest, "actor">) => Promise<SurgeSimulationResult | null>;
  clearSimulation: () => void;
  resetDemo: () => Promise<boolean>;
}

const CareGridContext = createContext<CareGridContextValue | null>(null);

export function CareGridProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [simResult, setSimResult] = useState<SurgeSimulationResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lastAgentDurationMs, setLastAgentDurationMs] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [operatorName, setOperatorNameState] = useState<string>(() => {
    try {
      return localStorage.getItem("caregrid_operator") || "Shift Operations Lead";
    } catch {
      return "Shift Operations Lead";
    }
  });
  const [operatorModalOpen, setOperatorModalOpen] = useState<boolean>(false);

  const setOperatorName = useCallback((name: string) => {
    const clean = name.trim() || "Shift Operations Lead";
    setOperatorNameState(clean);
    try {
      localStorage.setItem("caregrid_operator", clean);
    } catch {
      // ignore storage failure
    }
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await api.getDashboard();
      setData(res);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load CareGrid operational data.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const runAction = useCallback(
    async (label: string, fn: () => Promise<DashboardData>, successText: string): Promise<boolean> => {
      setBusy(label);
      setErrorMsg(null);
      setInfoMsg(null);
      try {
        const updated = await fn();
        setData(updated);
        setInfoMsg(successText);
        return true;
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Action failed.");
        await refresh();
        return false;
      } finally {
        setBusy(null);
      }
    },
    [refresh]
  );

  const analyzeAgents = useCallback(async () => {
    const started = performance.now();
    const ok = await runAction(
      "analyze",
      () => api.analyzeAgents(operatorName),
      "5-agent workflow analysis completed."
    );
    if (ok) {
      setLastAgentDurationMs(Math.round(performance.now() - started));
    }
    return ok;
  }, [operatorName, runAction]);

  const generateProposals = useCallback(async (): Promise<DashboardData | null> => {
    const started = performance.now();
    setBusy("generate");
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const updated = await api.generateProposals(operatorName);
      setData(updated);
      setLastAgentDurationMs(Math.round(performance.now() - started));
      setInfoMsg("Generated constraint-verified placement and discharge proposals for review.");
      return updated;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to generate proposals.");
      await refresh();
      return null;
    } finally {
      setBusy(null);
    }
  }, [operatorName, refresh]);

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
      setBusy("simulating");
      setErrorMsg(null);
      setInfoMsg(null);
      try {
        const res = await api.runSurgeSimulation({ ...payload, actor: operatorName });
        setSimResult(res);
        await refresh();
        setInfoMsg("Dry-run surge simulation completed. Live hospital records remain unchanged.");
        return res;
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Surge simulation failed.");
        return null;
      } finally {
        setBusy(null);
      }
    },
    [operatorName, refresh]
  );

  const resetDemo = useCallback(async () => {
    setSimResult(null);
    return runAction(
      "reset",
      () => api.resetDemo(operatorName),
      "Demo restored to baseline synthetic scenario (30 beds / 5 ED, 12 arrivals, 8 MD, 15 RN)."
    );
  }, [operatorName, runAction]);

  return (
    <CareGridContext.Provider
      value={{
        data,
        loading,
        refreshing,
        simResult,
        busy,
        lastAgentDurationMs,
        errorMsg,
        infoMsg,
        operatorName,
        operatorModalOpen,
        setOperatorName,
        setOperatorModalOpen,
        clearError: () => setErrorMsg(null),
        clearInfo: () => setInfoMsg(null),
        refresh,
        analyzeAgents,
        generateProposals,
        approveProposal,
        rejectProposal,
        runSimulation,
        clearSimulation: () => setSimResult(null),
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
