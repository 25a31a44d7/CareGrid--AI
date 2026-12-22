import { useEffect, useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import {
  Activity,
  BedDouble,
  Bot,
  Building2,
  ClipboardCheck,
  Clock,
  FileClock,
  FileText,
  Flame,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { useCareGrid } from "../context/CareGridContext";
import { GlobalQuickSearch } from "./GlobalQuickSearch";
import { StateNotice } from "./ui";
import { deriveOperationalAlerts } from "../utils/operationalAlerts";

interface CommandLayoutProps {
  title: string;
  children: ReactNode;
}

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  count?: number;
  end?: boolean;
}

export function CommandLayout({ title, children }: CommandLayoutProps) {
  const {
    data,
    currentUser,
    isAuthenticated,
    isPublicDemo,
    loading,
    refreshing,
    lastSyncedAt,
    isStale,
    busy,
    errorMsg,
    infoMsg,
    setOperatorModalOpen,
    logout,
    clearError,
    clearInfo,
    refresh,
  } = useCareGrid();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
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

  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setQuickSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, []);

  const summary = data?.summary;
  const runtime = data?.runtime_modes;
  const hospitalLabel = data?.hospital_id || currentUser?.hospital_id || "HOSP-DEMO-01";
  const isAdmin = currentUser?.role === "ADMIN";
  const derivedAlertCount = data ? deriveOperationalAlerts(data).length : undefined;
  const syncedText = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
    : null;

  const navGroups: { heading: string; items: NavItem[] }[] = [
    {
      heading: "Overview",
      items: [
        { to: "/", label: "Dashboard", icon: LayoutDashboard, count: summary?.pending_proposals, end: true },
      ],
    },
    {
      heading: "Operations",
      items: [
        { to: "/patient-flow", label: "Patient Flow", icon: Activity, count: summary?.waiting_patients },
        { to: "/bed-management", label: "Bed Management", icon: BedDouble, count: summary?.available_beds },
        { to: "/staff-management", label: "Staff Management", icon: Users },
        {
          to: "/discharge-management",
          label: "Discharge Management",
          icon: ClipboardCheck,
          count: summary?.ready_discharge_barriers,
        },
      ],
    },
    {
      heading: "Intelligence",
      items: [
        { to: "/ai-agents", label: "AI Agents", icon: Bot },
        { to: "/emergency-simulation", label: "Emergency Simulation", icon: Flame },
      ],
    },
    {
      heading: "Coordination",
      items: [
        {
          to: "/operational-alerts",
          label: "Operational Alerts",
          icon: ShieldAlert,
          count: derivedAlertCount,
        },
        {
          to: "/shift-handover",
          label: "Shift Handover",
          icon: FileText,
        },
      ],
    },
    {
      heading: "Governance",
      items: [
        {
          to: "/audit-logs",
          label: "Activity Logs",
          icon: FileClock,
          count: !data?.audit_logs_restricted ? data?.audit_logs.length : undefined,
        },
        ...(isAdmin ? [{ to: "/administration", label: "Administration", icon: UserCog }] : []),
      ],
    },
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
              <Activity size={17} strokeWidth={2.5} />
            </span>
            <span>CareGrid</span>
          </NavLink>
          <button
            type="button"
            className="btn btn-sm mobile-only"
            style={{ background: "transparent", color: "var(--bg-card)", borderColor: "rgba(255,255,255,0.22)" }}
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation menu"
          >
            <X size={15} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {navGroups.map((group) => (
            <div key={group.heading} className="sidebar-group">
              <div className="sidebar-group-label">{group.heading}</div>
              {group.items.map((item) => {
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
                      <Icon size={15} className="sidebar-link-icon" aria-hidden="true" />
                      <span className="sidebar-link-text">{item.label}</span>
                    </span>
                    {typeof item.count === "number" && item.count > 0 && (
                      <span
                        className={`sidebar-count ${
                          item.to === "/" || item.to === "/discharge-management" ? "sidebar-count-warn" : ""
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer" aria-label="Environment and solver runtime">
          <div className="sidebar-meta-env">
            <span>Environment</span>
            <strong>{hospitalLabel}</strong>
          </div>
          <div className="sidebar-meta-grid">
            <div className="sidebar-meta-cell" title={`Orchestration: ${runtime?.orchestration || "..."}`}>
              <span>Orchestration</span>
              <strong>{runtime?.orchestration || "..."}</strong>
            </div>
            <div className="sidebar-meta-cell" title={`Optimization: ${runtime?.optimizer || "..."}`}>
              <span>Optimization</span>
              <strong>{runtime?.optimizer || "..."}</strong>
            </div>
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
            <div className="topbar-status-group" aria-label="System and operator status">
              <span className="badge badge-navy" title="Active demonstration hospital environment">
                <Building2 size={12} /> {hospitalLabel}
              </span>
              <span
                className="status-indicator"
                title={
                  lastSyncedAt
                    ? `Backend snapshot updated at ${new Date(lastSyncedAt).toLocaleString()}`
                    : "Backend & solver status"
                }
              >
                <span
                  className="status-dot"
                  style={{
                    background: !data || isStale ? "var(--warning)" : "var(--success)",
                  }}
                />
                <span>
                  {!data ? "Connecting" : isStale ? "Snapshot Stale" : "System Online"}
                  {syncedText ? ` · ${syncedText}` : ""}
                </span>
              </span>
              <span className="topbar-clock" title="Local date and time">
                <Clock size={14} /> {nowText}
              </span>
              {isAuthenticated && currentUser && (
                <span
                  className="status-indicator"
                  title={`Authenticated as ${currentUser.username} (${currentUser.role}) on ${currentUser.hospital_id}`}
                >
                  <ShieldCheck size={14} color="var(--teal)" />
                  <span>
                    {currentUser.display_name} ({currentUser.role})
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className="topbar-right">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setQuickSearchOpen(true)}
              title="Search patients, beds, and staff (Ctrl+K)"
            >
              <Search size={14} />
              <span>Quick Search</span>
              <span className="kbd-hint">Ctrl+K</span>
            </button>

            {isAuthenticated && currentUser ? (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy !== null}
                onClick={() => void logout()}
                title="End authenticated session and return to public read-only view"
              >
                <LogOut size={14} />
                <span>Sign Out</span>
              </button>
            ) : (
              <button
                type="button"
                className="operator-btn"
                onClick={() => setOperatorModalOpen(true)}
                title="Optional administrator or authorized staff sign-in"
              >
                <LogIn size={14} color="var(--teal)" />
                <span>Admin / Staff Login</span>
              </button>
            )}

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

        <div className="synthetic-notice-bar" role="note" aria-label="Synthetic data notice">
          <span className="synthetic-notice-strong">
            <ShieldAlert size={14} color="var(--teal)" />
            SYNTHETIC DEMO DATA &mdash; NOT LIVE HOSPITAL DATA
          </span>
          <span style={{ color: "var(--text-muted)" }}>
            {isPublicDemo ? "Public Read-Only View · " : ""}
            Operational decision-support only &bull; Human approval required for all admissions, staffing, and discharges.
          </span>
        </div>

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
              <StateNotice
                kind="loading"
                title="Connecting to CareGrid Operations API"
                message="Loading synthetic hospital capacity, staffing, and coordination state..."
              />
            </div>
          ) : (
            children
          )}

          <footer className="page-footer">
            <span>CareGrid Hospital Operations Platform</span>
            <span>Environment: {hospitalLabel}</span>
          </footer>
        </main>
      </div>

      <GlobalQuickSearch open={quickSearchOpen} onClose={() => setQuickSearchOpen(false)} />
    </div>
  );
}
