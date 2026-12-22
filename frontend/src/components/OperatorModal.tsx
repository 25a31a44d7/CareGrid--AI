import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, ClipboardList, Eye, KeyRound, ShieldCheck, UserCheck, UserCog, X } from "lucide-react";
import { useCareGrid } from "../context/CareGridContext";
import type { DemoLoginRole } from "../types";
import { getDemoRoleLandingPath } from "../utils/operationFeedback";

const DEMO_ACCOUNT_CARDS: {
  role: DemoLoginRole;
  title: string;
  buttonLabel: string;
  description: string;
  icon: typeof Eye;
}[] = [
  {
    role: "ADMIN",
    title: "Hospital Administrator",
    buttonLabel: "Continue as Admin",
    description: "Full authorized hospital administration, audit logs, and workflow controls.",
    icon: UserCog,
  },
  {
    role: "APPROVER",
    title: "Operations Approver",
    buttonLabel: "Continue as Approver",
    description: "Review and approve authorized operational proposals, and access audit logs.",
    icon: UserCheck,
  },
  {
    role: "COORDINATOR",
    title: "Hospital Coordinator",
    buttonLabel: "Continue as Coordinator",
    description: "Explore operational coordination and permitted workflows.",
    icon: ClipboardList,
  },
  {
    role: "VIEWER",
    title: "Read-only Viewer",
    buttonLabel: "Continue as Viewer",
    description: "Explore permitted hospital operational information.",
    icon: Eye,
  },
];

export function OperatorModal() {
  const navigate = useNavigate();
  const {
    operatorModalOpen,
    setOperatorModalOpen,
    login,
    demoLogin,
    isDemoLoginEnabled,
    currentUser,
  } = useCareGrid();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submittingDemoRole, setSubmittingDemoRole] = useState<DemoLoginRole | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const usernameRef = useRef<HTMLInputElement | null>(null);
  const isBusy = submitting || submittingDemoRole !== null;

  useEffect(() => {
    if (!operatorModalOpen) return;
    setUsername("");
    setPassword("");
    setFormError(null);
    setSubmittingDemoRole(null);
    const focusTimer = window.setTimeout(() => {
      usernameRef.current?.focus();
    }, 10);
    return () => {
      window.clearTimeout(focusTimer);
    };
  }, [operatorModalOpen]);

  useEffect(() => {
    if (!operatorModalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isBusy) setOperatorModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [isBusy, operatorModalOpen, setOperatorModalOpen]);

  if (!operatorModalOpen) {
    return null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setFormError("Enter both username and password.");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      await login(cleanUser, password);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoLogin = async (role: DemoLoginRole) => {
    setSubmittingDemoRole(role);
    setFormError(null);
    try {
      await demoLogin(role);
      navigate(getDemoRoleLandingPath(role));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : `Demo authentication failed for ${role}.`);
    } finally {
      setSubmittingDemoRole(null);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="operator-modal-title">
      <div className="modal-card modal-card-login">
        <div className="card-header" style={{ marginBottom: 10 }}>
          <h3 id="operator-modal-title" className="card-title">
            <KeyRound size={17} color="var(--teal)" /> Admin &amp; Staff Login
          </h3>
          <button
            type="button"
            className="btn btn-sm"
            disabled={isBusy}
            onClick={() => setOperatorModalOpen(false)}
            aria-label="Close login dialog"
          >
            <X size={14} />
          </button>
        </div>

        <p style={{ fontSize: "0.82rem", color: "var(--text-secondary)", marginTop: 0 }}>
          Public visitors can explore CareGrid&rsquo;s synthetic demo without signing in. Authenticate here to
          unlock role-authorized approvals, agent proposals, or administrator controls.
        </p>

        {currentUser && (
          <div
            className="toast toast-success"
            style={{ marginBottom: 10, padding: "8px 10px", fontSize: "0.8rem" }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <ShieldCheck size={14} />
              Currently signed in as <strong>{currentUser.display_name}</strong> ({currentUser.role})
            </span>
          </div>
        )}

        {formError && (
          <div
            className="toast toast-error"
            role="alert"
            style={{ marginBottom: 10, padding: "8px 10px", fontSize: "0.8rem" }}
          >
            <span>{formError}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="stack" style={{ gap: 12 }}>
          <div>
            <label
              htmlFor="login-username-input"
              style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, marginBottom: 5 }}
            >
              Username
            </label>
            <input
              ref={usernameRef}
              id="login-username-input"
              className="input"
              style={{ width: "100%" }}
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={80}
              disabled={isBusy}
              required
            />
          </div>

          <div>
            <label
              htmlFor="login-password-input"
              style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, marginBottom: 5 }}
            >
              Password
            </label>
            <input
              id="login-password-input"
              type="password"
              className="input"
              style={{ width: "100%" }}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              maxLength={200}
              disabled={isBusy}
              required
            />
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={isBusy}
              onClick={() => setOperatorModalOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-sm btn-primary" disabled={isBusy}>
              {submitting ? "Signing in..." : "Sign In"}
            </button>
          </div>
        </form>

        {isDemoLoginEnabled && (
          <section className="demo-login-section" aria-labelledby="demo-accounts-heading">
            <div className="demo-login-header">
              <div>
                <h4 id="demo-accounts-heading" className="demo-login-title">
                  Explore with Demo Accounts
                </h4>
                <p className="demo-login-subtitle">
                  Local synthetic hackathon demo accounts backed by server-side sessions (real{" "}
                  <code>caregrid_admin</code> remains password-protected above).
                </p>
              </div>
              <span className="badge badge-warning">LOCAL HACKATHON DEMO</span>
            </div>

            <div className="demo-role-list">
              {DEMO_ACCOUNT_CARDS.map((card) => {
                const Icon = card.icon;
                const activeLoading = submittingDemoRole === card.role;
                return (
                  <div key={card.role} className="demo-role-card">
                    <div className="demo-role-meta">
                      <div className="demo-role-heading">
                        <Icon size={15} color="var(--teal)" />
                        <span className="badge badge-navy">{card.role}</span>
                        <span className="demo-role-title">{card.title}</span>
                      </div>
                      <p className="demo-role-desc">{card.description}</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary demo-role-btn"
                      disabled={isBusy}
                      aria-busy={activeLoading}
                      onClick={() => void handleDemoLogin(card.role)}
                    >
                      {activeLoading ? (
                        "Signing in..."
                      ) : (
                        <>
                          <span>{card.buttonLabel}</span>
                          <ArrowRight size={13} />
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
