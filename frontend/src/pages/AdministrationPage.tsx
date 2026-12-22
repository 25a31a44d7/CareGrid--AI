import { useCallback, useEffect, useState } from "react";
import { KeyRound, RotateCcw, ShieldAlert, ShieldCheck, UserPlus, Users } from "lucide-react";
import { api } from "../api";
import { CommandLayout } from "../components/CommandLayout";
import { ConfirmModal } from "../components/ConfirmModal";
import { useCareGrid } from "../context/CareGridContext";
import type { UserInfo } from "../types";

export function AdministrationPage() {
  const { currentUser, data, busy, resetDemo, setOperatorModalOpen } = useCareGrid();
  const [users, setUsers] = useState<UserInfo[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [adminSuccess, setAdminSuccess] = useState<string | null>(null);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<"ADMIN" | "COORDINATOR" | "APPROVER" | "VIEWER">("VIEWER");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [revokingUserId, setRevokingUserId] = useState<string | null>(null);

  const isAdmin = currentUser?.role === "ADMIN";

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    setLoadingUsers(true);
    setAdminError(null);
    try {
      const list = await api.listUsers();
      setUsers(list);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : "Failed to load hospital users.");
    } finally {
      setLoadingUsers(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  if (!isAdmin) {
    return (
      <CommandLayout title="Administration">
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <ShieldAlert size={17} color="var(--critical)" /> Administrator Authorization Required
            </h2>
            <span className="badge badge-critical">RESTRICTED</span>
          </div>
          <p style={{ margin: "0 0 14px", color: "var(--text-muted)", fontSize: "0.86rem" }}>
            User account provisioning, session revocation, and synthetic demo baseline resets are restricted to
            authenticated <strong>ADMIN</strong> operators. Public visitors and non-admin roles cannot access
            administration endpoints.
          </p>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => setOperatorModalOpen(true)}
          >
            Sign In as Administrator
          </button>
        </section>
      </CommandLayout>
    );
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError(null);
    setAdminSuccess(null);
    if (password.length < 8) {
      setAdminError("Password must be at least 8 characters long.");
      return;
    }
    setSubmitting(true);
    try {
      const created = await api.createUser({
        username: username.trim(),
        display_name: displayName.trim(),
        role,
        password,
        hospital_id: currentUser.hospital_id,
      });
      setUsername("");
      setDisplayName("");
      setPassword("");
      setAdminSuccess(`Provisioned user ${created.username} (${created.role}) in ${created.hospital_id}.`);
      await loadUsers();
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : "Failed to create user.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevokeSessions = async (u: UserInfo) => {
    if (revokingUserId !== null) return;
    setRevokingUserId(u.id);
    setAdminError(null);
    setAdminSuccess(null);
    try {
      const res = await api.revokeUserSessions(u.id);
      setAdminSuccess(`Revoked ${res.revoked_count} active session(s) for ${u.username}.`);
    } catch (err) {
      setAdminError(err instanceof Error ? err.message : "Failed to revoke sessions.");
    } finally {
      setRevokingUserId(null);
    }
  };

  return (
    <CommandLayout title="Administration">
      <div className="page-subbar">
        <p className="page-oneliner">
          Manage hospital-scoped operator accounts, revoke active sessions, and restore the synthetic demo baseline.
        </p>
        <button
          type="button"
          className="btn btn-sm btn-danger-outline"
          disabled={busy !== null}
          onClick={() => setConfirmResetOpen(true)}
        >
          <RotateCcw size={14} /> Reset Synthetic Demo Data
        </button>
      </div>

      {adminError && (
        <div className="toast toast-error" role="alert">
          <span>{adminError}</span>
          <button type="button" className="btn btn-sm" onClick={() => setAdminError(null)}>
            Dismiss
          </button>
        </div>
      )}
      {adminSuccess && (
        <div className="toast toast-success" role="status">
          <span>{adminSuccess}</span>
          <button type="button" className="btn btn-sm" onClick={() => setAdminSuccess(null)}>
            Dismiss
          </button>
        </div>
      )}

      <div className="admin-grid">
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Users size={16} color="var(--teal)" /> Hospital Operators ({users.length})
            </h2>
            <span className="badge badge-navy">{data?.hospital_id || currentUser.hospital_id}</span>
          </div>

          {loadingUsers ? (
            <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "0.85rem" }}>Loading users...</p>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Username</th>
                    <th>Display Name</th>
                    <th>Role</th>
                    <th>Hospital</th>
                    <th>Sessions</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="cell-nowrap"><strong>{u.username}</strong></td>
                      <td>{u.display_name}</td>
                      <td className="cell-nowrap"><span className="badge badge-teal">{u.role}</span></td>
                      <td className="cell-nowrap">{u.hospital_id.replace(/-/g, "\u2011")}</td>
                      <td className="cell-nowrap">
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={revokingUserId !== null}
                          onClick={() => void handleRevokeSessions(u)}
                          title="Revoke all active bearer/cookie sessions for this operator"
                        >
                          <KeyRound size={13} /> {revokingUserId === u.id ? "Revoking..." : "Revoke Sessions"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <UserPlus size={16} color="var(--teal)" /> Provision Operator Account
            </h2>
            <span className="badge badge-success">
              <ShieldCheck size={12} /> RBAC Enforced
            </span>
          </div>

          <form onSubmit={(e) => void handleCreateUser(e)} className="stack" style={{ gap: 12 }}>
            <div>
              <label htmlFor="admin-new-username" style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, marginBottom: 4 }}>
                Username
              </label>
              <input
                id="admin-new-username"
                className="input"
                style={{ width: "100%" }}
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                minLength={2}
                maxLength={60}
                required
              />
            </div>

            <div>
              <label htmlFor="admin-new-display" style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, marginBottom: 4 }}>
                Display Name
              </label>
              <input
                id="admin-new-display"
                className="input"
                style={{ width: "100%" }}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                minLength={2}
                maxLength={80}
                required
              />
            </div>

            <div>
              <label htmlFor="admin-new-role" style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, marginBottom: 4 }}>
                Assigned Role
              </label>
              <select
                id="admin-new-role"
                className="select"
                style={{ width: "100%" }}
                value={role}
                onChange={(e) => setRole(e.target.value as UserInfo["role"])}
              >
                <option value="VIEWER">VIEWER (Read-Only)</option>
                <option value="COORDINATOR">COORDINATOR (Analyze, Propose, Simulate)</option>
                <option value="APPROVER">APPROVER (Approve / Reject Proposals)</option>
                <option value="ADMIN">ADMIN (Full Hospital Administration)</option>
              </select>
            </div>

            <div>
              <label htmlFor="admin-new-password" style={{ display: "block", fontSize: "0.78rem", fontWeight: 600, marginBottom: 4 }}>
                Initial Password (min 8 chars)
              </label>
              <input
                id="admin-new-password"
                type="password"
                className="input"
                style={{ width: "100%" }}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={8}
                maxLength={200}
                required
              />
            </div>

            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? "Creating User..." : "Create Operator Account"}
            </button>
          </form>
        </section>
      </div>

      <ConfirmModal
        open={confirmResetOpen}
        variant="reset"
        busy={busy !== null}
        title="Reset Synthetic Demo Scenario?"
        description="Only eligible SYNTHETIC_DEMO records for HOSP-DEMO-01 will be deleted and re-seeded. Audit logs, backups, user accounts, and any non-synthetic records remain untouched."
        details={[
          {
            label: "Deletes (SYNTHETIC_DEMO only)",
            value: "HOSP-DEMO-01 synthetic rows in proposals, discharge_barriers, patients, staff, beds, units, and agent_runs",
          },
          {
            label: "Re-seeds Baseline",
            value: "5 units, 30 beds (5 ED bays), 12 incoming patients, 8 doctors, 15 nurses, 4 discharge barriers",
          },
          {
            label: "Preserves Untouched",
            value: "audit_logs (append-only), data/backups/ snapshots, users, sessions, and AUTHORIZED_HOSPITAL / REAL_PUBLIC rows",
          },
        ]}
        confirmLabel="Confirm Synthetic Reset"
        onConfirm={() => {
          void resetDemo().then(() => setConfirmResetOpen(false));
        }}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </CommandLayout>
  );
}
