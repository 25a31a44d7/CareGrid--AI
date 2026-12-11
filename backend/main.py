"""FastAPI application entrypoint for CareGrid."""

from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.config import (
    BASE_DIR,
    DISCLAIMER_TEXT,
    get_cors_origin_regex,
    get_cors_origins,
    get_db_path,
)
from backend.db import get_connection
from backend.schemas import (
    AnalyzeRequest,
    DashboardOut,
    ProposalDecisionRequest,
    SurgeSimulationOut,
    SurgeSimulationRequest,
)
from backend.seed import ensure_seeded
from backend.service import (
    approve_proposal,
    build_dashboard,
    execute_agent_cycle,
    get_runtime_modes,
    reject_proposal,
    reset_demo,
    run_surge_simulation,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    with get_connection() as conn:
        ensure_seeded(conn)
    yield


app = FastAPI(
    title="CareGrid Hospital Command Center",
    description="Synthetic operational coordination decision-support demo with LangGraph and OR-Tools.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_cors_origins(),
    allow_origin_regex=get_cors_origin_regex(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept"],
)


@app.get("/api/health")
def health() -> dict[str, object]:
    db_path = get_db_path()
    with get_connection(db_path) as conn:
        conn.execute("SELECT 1").fetchone()
    return {
        "status": "ok",
        "db_status": "connected",
        "db_path": str(db_path),
        "runtime_modes": get_runtime_modes(),
        "disclaimer": DISCLAIMER_TEXT,
    }


@app.get("/api/dashboard", response_model=DashboardOut)
def api_dashboard() -> DashboardOut:
    with get_connection() as conn:
        return build_dashboard(conn)


@app.post("/api/agents/analyze", response_model=DashboardOut)
def api_agents_analyze(req: AnalyzeRequest | None = None) -> DashboardOut:
    payload = req or AnalyzeRequest()
    with get_connection() as conn:
        return execute_agent_cycle(
            conn,
            generate_proposals=payload.generate_proposals,
            actor=payload.actor,
        )


@app.post("/api/proposals/generate", response_model=DashboardOut)
def api_proposals_generate(req: AnalyzeRequest | None = None) -> DashboardOut:
    payload = req or AnalyzeRequest(generate_proposals=True)
    with get_connection() as conn:
        return execute_agent_cycle(
            conn,
            generate_proposals=True,
            actor=payload.actor,
        )


@app.post("/api/proposals/{proposal_id}/approve", response_model=DashboardOut)
def api_approve_proposal(
    proposal_id: str,
    req: ProposalDecisionRequest | None = None,
) -> DashboardOut:
    payload = req or ProposalDecisionRequest()
    with get_connection() as conn:
        return approve_proposal(
            conn,
            proposal_id=proposal_id,
            actor=payload.actor,
            note=payload.note,
        )


@app.post("/api/proposals/{proposal_id}/reject", response_model=DashboardOut)
def api_reject_proposal(
    proposal_id: str,
    req: ProposalDecisionRequest | None = None,
) -> DashboardOut:
    payload = req or ProposalDecisionRequest()
    with get_connection() as conn:
        return reject_proposal(
            conn,
            proposal_id=proposal_id,
            actor=payload.actor,
            note=payload.note,
        )


@app.post("/api/simulation/surge", response_model=SurgeSimulationOut)
def api_surge_simulation(req: SurgeSimulationRequest) -> SurgeSimulationOut:
    with get_connection() as conn:
        return run_surge_simulation(conn, req)


@app.post("/api/demo/reset", response_model=DashboardOut)
def api_demo_reset(req: ProposalDecisionRequest | None = None) -> DashboardOut:
    actor = req.actor if req else "Shift Operations Lead"
    with get_connection() as conn:
        return reset_demo(conn, actor=actor)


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
