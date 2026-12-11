# CareGrid — Hospital Operations & Emergency Coordination MVP

> **SYNTHETIC DEMO DATA ONLY:** CareGrid is an operational coordination decision-support demo. It does **not** diagnose, recommend treatment, make autonomous clinical decisions, or claim clinical validation. Every admission, bed assignment, staff assignment, and discharge clearance action requires explicit human approval.

## Architecture Overview

CareGrid combines a **FastAPI + SQLite** backend, a **5-agent LangGraph** workflow, an **OR-Tools CP-SAT** constrained optimizer (with automatic deterministic fallback), and a **React + TypeScript + Vite** command-center dashboard.

```text
React + Vite Dashboard (frontend/)
        │  REST (/api/*)
        ▼
FastAPI Backend (backend/main.py, backend/service.py)
  ├── SQLite Persistence (backend/db.py, backend/seed.py)
  ├── Hard Constraints & Pre-Apply Recheck (backend/constraints.py)
  ├── 5-Agent LangGraph Workflow (backend/agents.py)
  │     1. Triage Support Agent      (synthetic acuity + wait-time ranking only)
  │     2. Bed Manager Agent         (unit compatibility & capacity matching)
  │     3. Staff Allocation Agent    (active same-unit MD/RN workload balance)
  │     4. Discharge Coordination    (tracks barriers & reviewable clearances)
  │     5. Surge Monitor Agent       (bottlenecks + optional Gemini summary)
  ├── OR-Tools CP-SAT Optimizer + Deterministic Fallback (backend/optimizer.py)
  └── Dry-Run Surge Simulator (backend/simulation.py)
```

### Key Safeguards & Constraints
- **Hard Operational Constraints:** Never assigns an unavailable bed (`occupied`, `cleaning`, `blocked`), incompatible unit/acuity tier, inactive/off-shift staff, wrong-unit staff, or over-capacity staff.
- **Pre-Apply Constraint Recheck:** Immediately before approving a proposal, the backend rechecks all constraints inside an atomic SQLite transaction (`BEGIN IMMEDIATE`) and blocks stale/conflicting actions with HTTP `409`.
- **Human-in-the-Loop:** Proposals are never auto-applied. Rejected proposals record an audit entry and leave live hospital state unchanged.
- **Privacy-Safe Optional Gemini:** When `GEMINI_API_KEY` is provided, only anonymized aggregate unit counts and alert totals are sent—never patient names, codes, IDs, or staff identities.

## Seeded Demo Scenario
- **30 beds** across 5 units (`ED`: 5 emergency beds, `ICU`: 6, `STEP_DOWN`: 5, `TELEMETRY`: 6, `MED_SURG`: 8) with a mix of occupied, available, cleaning, and blocked beds.
- **12 incoming synthetic patients** (`SYN-PT-101`..`SYN-PT-112`) with varied synthetic acuity tiers (1–5) and wait times.
- **8 doctors** and **15 nurses** distributed across units (including inactive off-shift staff to verify exclusion constraints).
- **4 synthetic discharge barriers**, including items marked `ready_for_review` for operator clearance.

## Setup & Installation

### 1. Configure Environment
Copy `.env.example` to `.env` (no paid API keys required):

```powershell
Copy-Item .env.example .env
```

### 2. Backend Setup (Python 3.12+)
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

### 3. Frontend Setup & Production Build (Node.js)
```powershell
cd frontend
npm.cmd install
npm.cmd run build
cd ..
```

## Exact Commands to Run & Test

### Run CareGrid (Single-Server Mode — Backend + Built Dashboard)
```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```
Open **http://127.0.0.1:8000** in your browser.

### Optional: Run Vite Dev Server (Hot Reload)
In a second terminal:
```powershell
cd frontend
npm.cmd run dev
```
Open **http://localhost:5173** (proxies `/api` to `http://127.0.0.1:8000`).

### Run Automated Tests
```powershell
.\.venv\Scripts\python.exe -m pytest -v
```

### Force Deterministic Fallback Mode (Optional)
Set `CAREGRID_FORCE_FALLBACK=1` in `.env` or environment before starting `uvicorn` to demonstrate deterministic fallback when LangGraph/OR-Tools are disabled.

## Environment Variables
| Variable | Default | Purpose |
| --- | --- | --- |
| `CAREGRID_DB_PATH` | `data/caregrid.db` | Local SQLite database file path |
| `CAREGRID_HOST` | `127.0.0.1` | Server bind host |
| `CAREGRID_PORT` | `8000` | Server port |
| `CAREGRID_FORCE_FALLBACK` | `0` | Set to `1` to force deterministic fallback mode |
| `GEMINI_API_KEY` | *(empty)* | Optional Gemini key for brief aggregate operational summaries |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model when `GEMINI_API_KEY` is configured |
| `VITE_API_BASE_URL` | `http://127.0.0.1:8000` | Frontend dev API base URL |

## Multi-Page Web Application Routes
CareGrid opens directly into the Hospital Command Center and provides dedicated operational views connected to live FastAPI + SQLite telemetry:

| Route | Page | Purpose |
| --- | --- | --- |
| `/` | Command Center | Live operational KPIs, unit occupancy chart, operational alerts, recent activity, and human approval queue |
| `/patient-flow` | Patient Flow | Searchable incoming synthetic queue with unit, acuity, and status filters |
| `/bed-management` | Bed Management | Visual 30-bed grid grouped by unit with status/unit filters and bed details panel |
| `/staff-management` | Staff Management | Tabbed Doctors (8) and Nurses (15) roster with unit/active filters and workload indicators |
| `/ai-agents` | AI Agents | All 5 LangGraph agents with responsibilities, execution status, latest outputs, and solver modes |
| `/discharge-management` | Discharge Management | Compact discharge barriers table and human clearance approval workflow |
| `/emergency-simulation` | Emergency Simulation | Isolated dry-run surge simulator with projected occupancy, placements, and unmet demand |
| `/audit-logs` | Activity & Audit Logs | Chronological audit table with event/search filters and expandable JSON details |

## Quick Hackathon Demo Walkthrough
1. Open `/` (**Command Center**) and click **Run Analysis** or **Generate Proposals** in the top header.
2. Approve one placement proposal and reject another in the **Human Approval Queue**; verify occupancy updates only for the approved action.
3. Visit `/discharge-management` to approve a pending **Discharge Clearance** proposal (`DB-01` or `DB-02`), returning the bed to `available`.
4. Explore `/patient-flow`, `/bed-management`, `/staff-management` (Doctors / Nurses tabs), and `/ai-agents`.
5. Open `/emergency-simulation`, run a `+6` surge simulation, and confirm **DRY RUN** projections leave live hospital records untouched.
6. Inspect `/audit-logs` (expand **Details** on any row), then click **Reset Demo** to restore the seeded baseline scenario.
