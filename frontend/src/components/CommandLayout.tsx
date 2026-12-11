import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import {
  Activity,
  BedDouble,
  Bot,
  ClipboardCheck,
  Clock,
  FileClock,
  Flame,
  LayoutDashboard,
  Menu,
  RefreshCw,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { useCareGrid } from "../context/CareGridContext";

interface CommandLayoutProps {
  title: string;
  children: ReactNode;
}

export function CommandLayout({ title, children }: CommandLayoutProps) {
  const {
    data,
    loading,
    refreshing,
    busy,
    errorMsg,
    infoMsg,
    operatorName,
    setOperatorModalOpen,
    clearError,
    clearInfo,
    refresh,
  } = useCareGrid();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [nowText, setNowText] = useState(() =>
    new Date().toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowText(
        new Date().toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      );
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  const summary = data?.summary;
  const runtime = data?.runtime_modes;

  const navItems = [
    { to: "/", label: "Command Center", icon: LayoutDashboard, count: summary?.pending_proposals, end: true },
    { to: "/patient-flow", label: "Patient Flow", icon: Activity, count: summary?.waiting_patients },
    { to: "/bed-management", label: "Bed Management", icon: BedDouble, count: summary?.available_beds },
    { to: "/staff-management", label: "Staff Management", icon: Users },
    { to: "/ai-agents", label: "AI Agents", icon: Bot },
    {
      to: "/discharge-management",
      label: "Discharge Management",
      icon: ClipboardCheck,
      count: summary?.ready_discharge_barriers,
    },
    { to: "/emergency-simulation", label: "Emergency Simulation", icon: Flame },
    { to: "/audit-logs", label: "Activity Logs", icon: FileClock, count: data?.audit_logs.length },
  ];

  return (
    <div className="app-shell">
      <div
        className={`sidebar-backdrop ${sidebarOpen ? "open" : ""}`}
        onClick={() => setSidebarOpen(false)}
        aria-hidden="true"
      />

      <aside className={`sidebar ${sidebarOpen ? "open" : ""}`} aria-label="CareGrid Navigation">
        <div className="sidebar-brand">
          <NavLink to="/" className="brand-mark" onClick={() => setSidebarOpen(false)}>
            <span className="brand-icon">
              <Activity size={18} strokeWidth={2.5} />
            </span>
            <span>CareGrid</span>
          </NavLink>
          <button
            type="button"
            className="btn btn-sm mobile-only"
            style={{ background: "transparent", color: "#fff", borderColor: "rgba(255,255,255,0.22)" }}
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation menu"
          >
            <X size={15} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) => `sidebar-link ${isActive ? "active" : ""}`}
              >
                <span className="sidebar-link-main">
                  <Icon size={17} />
                  <span>{item.label}</span>
                </span>
                {typeof item.count === "number" && (
                  <span
                    className={`sidebar-count ${
                      item.to === "/" && item.count > 0 ? "sidebar-count-warn" : ""
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Orchestration</span>
            <strong style={{ color: "#ffffff" }}>{runtime?.orchestration || "..."}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Optimization</span>
            <strong style={{ color: "#ffffff" }}>{runtime?.optimizer || "..."}</strong>
          </div>
        </div>
      </aside>

      <div className="main-wrapper">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="btn btn-sm mobile-only"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu size={16} />
            </button>
            <NavLink to="/" className="topbar-logo-mobile" aria-label="CareGrid">
              <span className="brand-icon" style={{ width: 28, height: 28 }}>
                <Activity size={15} strokeWidth={2.5} />
              </span>
            </NavLink>
            <h1 className="topbar-page-title">{title}</h1>
          </div>

          <div className="topbar-right">
            <span className="status-indicator" title="Backend & solver status">
              <span className="status-dot" style={{ background: data ? "var(--success)" : "var(--warning)" }} />
              <span>{data ? "System Online" : "Connecting"}</span>
            </span>

            <span className="topbar-clock" title="Local date and time">
              <Clock size={14} /> {nowText}
            </span>

            <button
              type="button"
              className="operator-btn"
              onClick={() => setOperatorModalOpen(true)}
              title="Change active operator identity"
            >
              <UserCheck size={14} color="var(--teal)" />
              <span>{operatorName}</span>
            </button>

            <button
              type="button"
              className="btn btn-sm"
              disabled={refreshing || busy !== null}
              onClick={() => void refresh()}
              title="Refresh operational state from server"
            >
              <RefreshCw size={14} />
              <span>{refreshing ? "Refreshing..." : "Refresh"}</span>
            </button>
          </div>
        </header>

        <main className="page-body">
          {errorMsg && (
            <div className="toast toast-error" role="alert">
              <span>{errorMsg}</span>
              <button type="button" className="btn btn-sm" onClick={clearError}>
                Dismiss
              </button>
            </div>
          )}

          {infoMsg && (
            <div className="toast toast-success" role="status">
              <span>{infoMsg}</span>
              <button type="button" className="btn btn-sm" onClick={clearInfo}>
                Dismiss
              </button>
            </div>
          )}

          {loading && !data ? (
            <div className="card">
              <p style={{ margin: 0, color: "var(--text-muted)" }}>Loading CareGrid telemetry...</p>
            </div>
          ) : (
            children
          )}

          <footer className="page-footer">
            <span>Synthetic Demo Data Only &mdash; Operational decision-support tool (no clinical diagnosis or autonomous care).</span>
            <span>All admissions, bed assignments, staffing, and discharges require explicit human approval.</span>
          </footer>
        </main>
      </div>
    </div>
  );
}
