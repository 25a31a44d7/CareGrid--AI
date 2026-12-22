"""FastAPI application entrypoint for CareGrid."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.auth import (
    SESSION_COOKIE_NAME,
    AuthenticatedUser,
    authenticate_user,
    create_user,
    get_current_user,
    is_demo_login_enabled,
    is_localhost_request,
    issue_demo_role_session,
    require_roles,
    revoke_session,
)
from backend.config import (
    BASE_DIR,
    DISCLAIMER_TEXT,
    get_cors_origin_regex,
    get_cors_origins,
    get_db_path,
    get_session_secret,
    is_demo_mode_enabled,
)
from backend.db import append_audit_log, get_connection, utc_now_iso
from backend.schemas import (
    AnalyzeRequest,
    CreateUserRequest,
    DashboardOut,
    DemoLoginOut,
    DemoLoginRequest,
    LoginOut,
    LoginRequest,
    ProposalDecisionRequest,
    QueueReadyDischargesOut,
    SurgeSimulationOut,
    SurgeSimulationRequest,
    UserOut,
)
from backend.seed import ensure_seeded
from backend.service import (
    approve_proposal,
    build_dashboard,
    can_view_audit_logs,
    execute_agent_cycle,
    get_runtime_modes,
    queue_ready_discharges,
    reject_proposal,
    reset_demo,
    run_surge_simulation,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    get_session_secret()
    with get_connection() as conn:
        ensure_seeded(conn)
    yield


app = FastAPI(
    title="CareGrid Hospital Command Center",
    description="Synthetic operational coordination decision-support demo with LangGraph and OR-Tools.",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_cors_origins(),
    allow_origin_regex=get_cors_origin_regex(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept", "Authorization"],
)


@app.get("/api/health")
def health(request: Request) -> dict[str, object]:
    db_path = get_db_path()
    with get_connection(db_path) as conn:
        conn.execute("SELECT 1").fetchone()
    return {
        "status": "ok",
        "db_status": "connected",
        "demo_mode": is_demo_mode_enabled(),
        "demo_login_enabled": is_demo_login_enabled() and is_localhost_request(request),
        "access_model": "public_readonly_demo" if is_demo_mode_enabled() else "authenticated_rbac",
        "runtime_modes": get_runtime_modes(),
        "disclaimer": DISCLAIMER_TEXT,
    }


def _is_https_request(request: Request) -> bool:
    forwarded_proto = (request.headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    if forwarded_proto:
        return forwarded_proto == "https"
    return request.url.scheme.lower() == "https"


@app.post("/api/auth/login", response_model=LoginOut)
def api_login(req: LoginRequest, request: Request, response: Response) -> LoginOut:
    with get_connection() as conn:
        raw_token, user = authenticate_user(conn, username=req.username, password=req.password)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
    )
    return LoginOut(
        access_token=raw_token,
        expires_at=user.expires_at,
        user=UserOut(
            id=user.id,
            username=user.username,
            display_name=user.display_name,
            role=user.role,  # type: ignore[arg-type]
            hospital_id=user.hospital_id,
        ),
    )


@app.post("/api/auth/demo-login", response_model=DemoLoginOut)
def api_demo_login(req: DemoLoginRequest, request: Request, response: Response) -> DemoLoginOut:
    if not is_demo_login_enabled():
        raise HTTPException(status_code=403, detail="One-click demo login is disabled.")
    if not is_localhost_request(request):
        raise HTTPException(status_code=403, detail="One-click demo login is permitted only from localhost.")
    with get_connection() as conn:
        raw_token, user = issue_demo_role_session(conn, role=req.role)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
    )
    return DemoLoginOut(
        expires_at=user.expires_at,
        user=UserOut(
            id=user.id,
            username=user.username,
            display_name=user.display_name,
            role=user.role,  # type: ignore[arg-type]
            hospital_id=user.hospital_id,
        ),
    )


@app.post("/api/auth/logout")
def api_logout(
    request: Request,
    response: Response,
    user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, str]:
    with get_connection() as conn:
        revoke_session(conn, user)
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        httponly=True,
        samesite="lax",
        secure=_is_https_request(request),
    )
    return {"status": "logged_out"}


@app.get("/api/auth/me", response_model=UserOut)
def api_me(user: AuthenticatedUser = Depends(get_current_user)) -> UserOut:
    return UserOut(
        id=user.id,
        username=user.username,
        display_name=user.display_name,
        role=user.role,  # type: ignore[arg-type]
        hospital_id=user.hospital_id,
    )


@app.get("/api/dashboard", response_model=DashboardOut)
def api_dashboard(
    request: Request,
    user: AuthenticatedUser = Depends(require_roles("ADMIN", "COORDINATOR", "APPROVER", "VIEWER", allow_public_demo=True)),
) -> DashboardOut:
    with get_connection() as conn:
        return build_dashboard(
            conn,
            hospital_id=user.hospital_id,
            synthetic_only=user.is_demo_session,
            demo_mode=user.is_demo_session,
            include_audit_logs=can_view_audit_logs(user),
            demo_login_enabled=is_demo_login_enabled() and is_localhost_request(request),
        )


@app.post("/api/agents/analyze", response_model=DashboardOut)
def api_agents_analyze(
    request: Request,
    req: AnalyzeRequest | None = None,
    user: AuthenticatedUser = Depends(require_roles("ADMIN", "COORDINATOR")),
) -> DashboardOut:
    payload = req or AnalyzeRequest()
    with get_connection() as conn:
        return execute_agent_cycle(
            conn,
            generate_proposals=payload.generate_proposals,
            user=user,
            demo_login_enabled=is_demo_login_enabled() and is_localhost_request(request),
        )


@app.post("/api/proposals/generate", response_model=DashboardOut)
def api_proposals_generate(
    request: Request,
    _req: AnalyzeRequest | None = None,
    user: AuthenticatedUser = Depends(require_roles("ADMIN", "COORDINATOR")),
) -> DashboardOut:
    with get_connection() as conn:
        return execute_agent_cycle(
            conn,
            generate_proposals=True,
            user=user,
            demo_login_enabled=is_demo_login_enabled() and is_localhost_request(request),
        )


@app.post("/api/discharges/queue-ready", response_model=QueueReadyDischargesOut)
def api_queue_ready_discharges(
    request: Request,
    user: AuthenticatedUser = Depends(require_roles("ADMIN", "COORDINATOR")),
) -> QueueReadyDischargesOut:
    with get_connection() as conn:
        return queue_ready_discharges(
            conn,
            user=user,
            demo_login_enabled=is_demo_login_enabled() and is_localhost_request(request),
        )


@app.post("/api/proposals/{proposal_id}/approve", response_model=DashboardOut)
def api_approve_proposal(
    proposal_id: str,
    request: Request,
    req: ProposalDecisionRequest | None = None,
    user: AuthenticatedUser = Depends(require_roles("ADMIN", "APPROVER")),
) -> DashboardOut:
    payload = req or ProposalDecisionRequest()
    with get_connection() as conn:
        return approve_proposal(
            conn,
            proposal_id=proposal_id,
            user=user,
            note=payload.note,
            demo_login_enabled=is_demo_login_enabled() and is_localhost_request(request),
        )


@app.post("/api/proposals/{proposal_id}/reject", response_model=DashboardOut)
def api_reject_proposal(
    proposal_id: str,
    request: Request,
    req: ProposalDecisionRequest | None = None,
    user: AuthenticatedUser = Depends(require_roles("ADMIN", "APPROVER")),
) -> DashboardOut:
    payload = req or ProposalDecisionRequest()
    with get_connection() as conn:
        return reject_proposal(
            conn,
            proposal_id=proposal_id,
            user=user,
            note=payload.note,
            demo_login_enabled=is_demo_login_enabled() and is_localhost_request(request),
        )


@app.post("/api/simulation/surge", response_model=SurgeSimulationOut)
def api_surge_simulation(
    req: SurgeSimulationRequest,
    user: AuthenticatedUser = Depends(require_roles("ADMIN", "COORDINATOR", allow_public_demo=True)),
) -> SurgeSimulationOut:
    with get_connection() as conn:
        return run_surge_simulation(conn, req, user=user)


@app.post("/api/demo/reset", response_model=DashboardOut)
def api_demo_reset(
    request: Request,
    _req: ProposalDecisionRequest | None = None,
    user: AuthenticatedUser = Depends(require_roles("ADMIN")),
) -> DashboardOut:
    with get_connection() as conn:
        return reset_demo(
            conn,
            user=user,
            demo_login_enabled=is_demo_login_enabled() and is_localhost_request(request),
        )


@app.get("/api/admin/users", response_model=list[UserOut])
def api_admin_list_users(
    user: AuthenticatedUser = Depends(require_roles("ADMIN")),
) -> list[UserOut]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT id, username, display_name, role, hospital_id FROM users WHERE hospital_id = ? ORDER BY username",
            (user.hospital_id,),
        ).fetchall()
    return [UserOut(**dict(r)) for r in rows]


@app.post("/api/admin/users", response_model=UserOut)
def api_admin_create_user(
    req: CreateUserRequest,
    user: AuthenticatedUser = Depends(require_roles("ADMIN")),
) -> UserOut:
    if req.hospital_id != user.hospital_id:
        with get_connection() as conn:
            append_audit_log(
                conn,
                event_type="cross_hospital_denied",
                actor=user.display_name,
                user_id=user.id,
                hospital_id=user.hospital_id,
                action="create_user",
                entity_type="hospital",
                entity_id=req.hospital_id,
                outcome="DENIED",
                summary=f"Admin {user.username} blocked from creating user in {req.hospital_id}.",
                commit=True,
            )
        raise HTTPException(status_code=403, detail="Cannot manage users for another hospital.")

    with get_connection() as conn:
        try:
            created = create_user(
                conn,
                username=req.username,
                display_name=req.display_name,
                role=req.role,
                password=req.password,
                hospital_id=user.hospital_id,
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        append_audit_log(
            conn,
            event_type="admin_user_created",
            actor=user.display_name,
            user_id=user.id,
            hospital_id=user.hospital_id,
            action="create_user",
            entity_type="user",
            entity_id=created["id"],
            outcome="SUCCESS",
            summary=f"Created user {created['username']} with role {created['role']}.",
            details={"username": created["username"], "role": created["role"]},
            commit=True,
        )
    return UserOut(**created)


@app.post("/api/admin/users/{target_user_id}/revoke-sessions")
def api_admin_revoke_user_sessions(
    target_user_id: str,
    user: AuthenticatedUser = Depends(require_roles("ADMIN")),
) -> dict[str, object]:
    now = utc_now_iso()
    with get_connection() as conn:
        target = conn.execute("SELECT id, hospital_id, username FROM users WHERE id = ?", (target_user_id,)).fetchone()
        if target is None:
            raise HTTPException(status_code=404, detail="User not found.")
        if target["hospital_id"] != user.hospital_id:
            append_audit_log(
                conn,
                event_type="cross_hospital_denied",
                actor=user.display_name,
                user_id=user.id,
                hospital_id=user.hospital_id,
                action="revoke_sessions",
                entity_type="user",
                entity_id=target_user_id,
                outcome="DENIED",
                summary=f"Blocked cross-hospital session revocation for {target_user_id}.",
                commit=True,
            )
            raise HTTPException(status_code=403, detail="Cross-hospital access denied.")
        with conn:
            cur = conn.execute(
                "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
                (now, target_user_id),
            )
            append_audit_log(
                conn,
                event_type="admin_sessions_revoked",
                actor=user.display_name,
                user_id=user.id,
                hospital_id=user.hospital_id,
                action="revoke_sessions",
                entity_type="user",
                entity_id=target_user_id,
                outcome="SUCCESS",
                summary=f"Revoked {cur.rowcount} active session(s) for {target['username']}.",
                details={"target_user_id": target_user_id, "revoked_count": cur.rowcount},
            )
    return {"status": "revoked", "revoked_count": cur.rowcount}


# Serve built React frontend if available (so single-server demo works seamlessly)
FRONTEND_DIST = BASE_DIR / "frontend" / "dist"
if FRONTEND_DIST.exists() and (FRONTEND_DIST / "index.html").exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str) -> FileResponse:
        target = FRONTEND_DIST / full_path
        if full_path and target.exists() and target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
