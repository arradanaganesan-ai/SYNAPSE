# SYNAPSE — The User-Work Survival Engine

**Predict. Protect. Recover.**

Built for **SNH'26 National Hackathon — WD-04: WebPulse (Predictive Network-Aware Web Application)**.

---

## 1. Project Overview

SYNAPSE is a working web application that treats **the survival of unfinished user work** as the primary problem of an unreliable network — rather than treating the network itself as the problem.

It is demonstrated through **FieldKit**, an industrial field-inspection workspace: inspectors create reports, attach photos, work through safety checklists and submit work from sites with poor connectivity. SYNAPSE sits underneath that workflow and continuously answers one question:

> *If the link drops in the next minute, what can still finish, and what must be saved right now?*

The answer is produced by three cooperating parts:

| Part | Role |
| --- | --- |
| **Predictor** | Forecasts short-term network degradation from live telemetry |
| **Outage-Window Compiler** | Converts that forecast into per-task decisions under a time budget |
| **Persistence & Recovery** | Saves decisions transactionally on-device, then replays them safely to a server |

Everything in this repository is implemented and exercised by automated tests. Nothing is a mock-up.

---

## 2. Problem Statement — WD-04

Conventional web applications are **connectivity-reactive**. They discover a network problem only when a request already fails, by which point the damage is done:

- **Unsaved edits are lost** — form state lives in memory and dies with the tab or the request.
- **Small critical actions time out behind large ones** — a 600 KB photo upload blocks a 400 ms "save inspection" call, so both fail.
- **Blind retries duplicate work** — after reconnection the client resends without knowing whether the server already committed it.
- **The user is never told what is at risk** — there is no representation of *which* unfinished work is in danger.

WD-04 asks for applications that are **predictive and network-aware**: applications that anticipate degradation and adapt *before* the connection is gone, instead of reacting after it.

---

## 3. SYNAPSE's Proposed Solution

SYNAPSE adds a **decision layer that runs ahead of the network**:

1. **Observe** — 1-second rolling telemetry (latency, throughput, jitter, failure rate) from live browser probes or the built-in fault simulator.
2. **Forecast** — a deterministic EWMA + OLS forecaster estimates degradation probability, a predicted outage window, and a confidence value.
3. **Compile** — the Outage-Window Compiler subtracts an uncertainty-driven safety margin from the predicted window to get a *usable budget*, then schedules the work-dependency DAG against that budget.
4. **Decide** — every unfinished task lands in exactly one bucket: `COMPLETE_NOW`, `PROTECT_LOCALLY`, `DEFER`, or `BLOCKED`.
5. **Persist** — decisions, report edits, checklist state and binary attachments are committed transactionally to IndexedDB with atomic rollback.
6. **Recover** — on reconnection, pending operations are replayed to the backend in dependency order, idempotently, and verified against server-issued acknowledgements.

The user sees this as a countdown, a survival score, and a plain-language explanation of what is about to be protected.

---

## 4. Technical Innovation & Differentiation

### What is genuinely novel here

**1. An explicit, auditable budget for "what fits before the outage."**
Most offline-first applications implement *save-everything-locally* or *queue-and-retry*. SYNAPSE instead computes a **quantified usable time budget** and allocates it. The formula is shown to the user:

```text
usableBudget = max(0, predictedWindow − safetyMargin(predictedConfidence))
```

Low confidence widens the safety margin, so the compiler becomes conservative exactly when the forecast is least trustworthy. This is a real control loop, not a slogan.

**2. Decisions are made *before* the outage, not after it.**
Reactive applications queue work once the request has already failed. SYNAPSE commits its decisions while the link is still up, so the offline period starts from a prepared state rather than an interrupted one.

**3. Dependency-aware replay, not FIFO retry.**
Work is modelled as a DAG. Recovery respects topological order and refuses to sync a task whose prerequisites have not been acknowledged, which prevents the classic "retry the child before the parent" corruption.

**4. Idempotency is enforced server-side, not assumed client-side.**
The backend keys every operation on a client-supplied `idempotency_key` with a `UNIQUE` constraint inside an explicit SQLite transaction. A replay returns the *original* acknowledgement with `duplicate_replayed: true`; reusing an `operation_id` under a different key returns `409 Conflict`. The client cannot forge a `server_ack_id` — the request schema is `extra="forbid"`.

**5. Honesty as a design constraint.**
- The forecaster is labelled `EWMA + OLS Trend-Slope Forecaster` and explicitly described in-product as *"Deterministic statistical time-series forecasting (not an ML model)."*
- Benchmark output carries `isSimulated: true` and a standing notice that all metrics come from executed simulated trials.
- The UI never claims `synced` without a real `serverAckId`; offline work reads `saved locally`.
- Calibration reports `false` precision/recall rather than inventing values while no alerts have resolved.

### How it differs from the usual approach

| Typical offline-first app | SYNAPSE |
| --- | --- |
| Caches responses, retries on failure | Forecasts degradation and acts *before* failure |
| One generic "pending" queue | Four risk-ranked decision buckets |
| Retry in arrival order | Retry in dependency order, budget-constrained |
| Duplicate risk handled by luck | Server-enforced idempotency keys + 409 on conflict |
| Success shown optimistically | Success requires a server acknowledgement |

---

## 5. System Architecture

```text
+-----------------------------------------------------------------------------------+
|                        SYNAPSE Frontend (React + TypeScript + Vite)               |
|                                                                                   |
|  [FieldKit UI] <---> [useSynapseEngine] <---> [Interactive Outage Simulator]      |
|                             |                                                     |
|      +----------------------+----------------------+--------------------+         |
|      v                      v                      v                    v         |
| [EWMA + OLS]        [DAG & Loss Estimator]  [IndexedDB v2]      [Benchmark Lab]   |
|  Predictor          + Outage-Window          + Atomic            Mode 1 Baseline  |
|  + Online             Compiler                 Checkpoints       Mode 2 Reactive  |
|  Calibration        (COMPLETE_NOW /            + Binary Blobs    Mode 3 SYNAPSE   |
|                      PROTECT_LOCALLY /         + Pending Ops                      |
|                      DEFER / BLOCKED)          + Service Worker                   |
+---------------------------------------------------------+-------------------------+
                                                          | HTTPS / JSON (Idempotent)
                                                          v
+-----------------------------------------------------------------------------------+
|                   SYNAPSE Recovery Backend (Python FastAPI + SQLite WAL)          |
|                                                                                   |
|   GET /health   |   POST /api/sync/operations   |   GET /api/sync/status          |
|   - Pydantic v2 strict schema validation (rejects forged ack fields)              |
|   - Explicit BEGIN IMMEDIATE SQLite transactions + UNIQUE(idempotency_key)        |
|   - Upstream dependency check against synced_task_states                          |
+-----------------------------------------------------------------------------------+
```

**Boundary rule:** everything that decides what happens to your work runs on the device. The server is a *witness and a destination*, never a dependency — the application must remain fully usable with the backend switched off.

The interactive architecture diagram in section **07 — System Architecture** on the landing page renders these same seven modules and eight real data-flow edges. It is a pure 2D diagram: no WebGL, fully keyboard navigable, and selecting a module only reads state — it never mutates application data.

---

## 6. Technology Stack

### Frontend

| Layer | Technology |
| --- | --- |
| UI framework | React 19 + TypeScript (strict) |
| Build | Vite 7 |
| Styling | Tailwind CSS v4 (CSS-first `@theme`, no config file) |
| 3D topology | three.js + @react-three/fiber — **lazy-loaded, gated** |
| Charts | recharts (dashboard/benchmark only, code-split) |
| Icons | lucide-react |
| Local persistence | IndexedDB v2 (6 object stores) |
| Offline | Service Worker app-shell caching (`synapse-shell-v1`) |
| Routing | Hash routing (`#/`, `#/dashboard`, `#/fieldkit`, `#/benchmark`) — no router dependency |
| Fonts | Self-hosted woff2: Archivo, Instrument Serif, Inter, JetBrains Mono |

### Backend

| Layer | Technology |
| --- | --- |
| API | FastAPI (Pydantic v2 strict schemas) |
| Database | SQLite in WAL mode, explicit transactions |
| Server | Uvicorn |
| Tests | pytest |

### Verification tooling

`npm run typecheck` · `npm test` (Vitest) · `npm run build` (Vite) · `python -m pytest backend/tests -v`

---

## 7. Network Prediction Explained

**File:** `src/engine/networkPredictor.ts`, `src/engine/calibrationTracker.ts`

### Method

SYNAPSE uses a **deterministic statistical time-series forecaster**, not a trained machine learning model. It combines:

- **EWMA (Exponentially Weighted Moving Average)** with two time constants — fast `τ = 2.2 s` and slow `τ = 7.5 s` — over latency, throughput and failure rate. The fast/slow divergence is itself a degradation signal.
- **OLS (Ordinary Least Squares) trend-slope** analysis over the recent window, giving a slope in units such as `ms/s`.

These combine into a **degradation probability**, a **predicted outage window**, and a **confidence** value.

> **Honest labelling:** the product displays this as *"EWMA + OLS Trend-Slope Forecaster"* and states in-product that it is deterministic statistical forecasting, **not an ML model**. No trained weights, no learned parameters and no claimed real-world accuracy figures exist anywhere in this repository.

### Resilience behaviours

- Isolates contiguous online runs on recovery so a reconnect does not poison the baseline.
- Adjusts decay for timestamp gaps (`missingSampleRatio`).
- Damps isolated single-sample spikes to curb false alarms.
- Reduces `confidence` under volatility or missing samples — so the compiler's safety margin widens automatically when the signal is poor.

### Online calibration

Forward checkpoints at 10-second intervals record `TP`, `FP`, `TN`, `FN`, precision, recall, false-alarm rate, Brier score and observed lead time — computed strictly from verified outcomes. Before any alert has resolved, precision/recall render as `null` rather than a fabricated number.

---

## 8. Outage-Window Compiler Explained

**File:** `src/engine/outageCompiler.ts`

The compiler turns a *forecast* into a *schedule*.

### Step 1 — Establish the budget

```text
usableBudgetMs = max(0, predictedWindowMs − safetyMarginMs(confidence))
```

Confidence is high → small margin → more work can complete.
Confidence is low → large margin → the compiler protects more and commits less.

The landing page shows this as an equation: `Predicted Window − Safety Margin = Usable Budget`.

### Step 2 — Schedule against the DAG

Starting from the dependency-graph frontier, tasks are ranked by **model-estimated interruption loss avoided per second of execution/transfer time**, subject to:

- `Σ time ≤ usableBudget`, and
- topological precedence (a task never schedules ahead of its prerequisites).

### Step 3 — Emit four buckets

| Bucket | Meaning |
| --- | --- |
| **`COMPLETE_NOW`** | Fits inside the remaining budget — finish it while the link holds |
| **`PROTECT_LOCALLY`** | Cannot finish in time — checkpoint it transactionally on-device |
| **`DEFER`** | Safe to postpone; no loss if it waits for the next window |
| **`BLOCKED`** | Cannot proceed — missing prerequisite or unsafe to attempt |

The compiler also guards against duplicate `idempotencyKey` submissions and holds non-idempotent, irreversible operations while the link is unstable.

Every decision is rendered with its arithmetic: estimated time, model loss, remaining budget, and the exact reason it landed in that bucket.

---

## 9. Offline-First & Recovery Workflow

### Persistence layer

**File:** `src/services/indexedDb.ts` — database `synapse_fieldkit_db`, **version 2**, six object stores:

`reports` · `tasks` · `checkpoints` · `attachments` · `pending_ops` · `metadata`

- Schema migration `v1 → v2`
- Binary attachments stored as `Uint8Array`
- **Atomic rollback** on aborted transactions — a half-written report is never observable

### The workflow

```text
 ONLINE                         DEGRAADING                        OFFLINE
  ────                           ──────────                        ───────
  Telemetry ticks      →         Forecast narrows          →      No requests attempted
  Compiler allocates   →         Budget shrinks            →      Edits commit to IndexedDB
  Work completes       →         COMPLETE_NOW drains       →      Checkpoints written
                                                   ↓
                                        Pending ops queued with
                                        idempotency_key + dependencies
                                                   ↓
  ┌──────────────────────── RECONNECT ────────────────────────────┐
  │  1. Detect backend (/health + /api/sync/status)               │
  │  2. Order pending ops by DAG dependencies                     │
  │  3. POST each with idempotency_key                            │
  │  4. Store returned server_ack_id  → state becomes `synced`    │
  │  5. Re-read /api/sync/status and display verified ledger      │
  │  6. On replay, server returns original ack + duplicate_replayed│
  └───────────────────────────────────────────────────────────────┘
```

### Verified behaviours

- **Offline editing** — report edits survive a full browser reload with the server unreachable.
- **Honest state** — while offline the UI reads `saved locally`; `synced` is only ever shown with a real `serverAckId`.
- **Idempotent recovery** — replaying an operation returns the original `ACK-…` with `duplicate_replayed: true`; the record count does not increase.
- **Conflict detection** — reusing an `operation_id` under a different `idempotency_key` returns `409 Conflict`.
- **Service worker** — caches `/`, `/index.html`, `/assets/*` and fonts; network-first for navigations with cache fallback, and bypasses `/api/*` and `/health`.

---

## 10. Benchmark Methodology & Limitations

**Files:** `src/engine/benchmarkEngine.ts`, `src/engine/benchmarkMetrics.ts`

### What it does

Runs three modes against **identical seeded network traces and identical cloned task workloads**:

| Mode | Behaviour |
| --- | --- |
| **Mode 1 — Baseline** | FIFO execution, zero prediction, zero proactive checkpoints, blind retry |
| **Mode 2 — Reactive** | Detects failure only after the request fails, then queues and retries |
| **Mode 3 — SYNAPSE Predictive** | Forecasts, compiles a window, checkpoints proactively, replays idempotently |

### Controls

- **5 network scenarios**, including two deliberate edge cases: `sudden-disconnection` (zero warning lead time) and `noisy-false-alarm` (checkpoint overhead with no real outage).
- **3 task workloads** and **1/3/5/10/20 trial** counts.
- **Mulberry32 deterministic PRNG** with a user-settable seed — the same seed + scenario + workload reproduces results **bit-for-bit**.
- Aggregates mean, median, sample SD and 95% confidence interval (only when `n ≥ 5`), with honest `null` handling for zero denominators.
- **CSV and JSON export** of the full run, including per-trial seeds.

### Limitations — please read before citing results

- **All benchmark results are simulated.** Output carries `isSimulated: true` and the UI displays a standing notice that every metric comes from executed simulated trials.
- **The traces are synthetic**, generated by the in-repo simulator. They are **not** measurements of any real carrier, device or venue.
- **No claim of real-world performance improvement is made or implied.** The benchmark demonstrates the *mechanism* — that predicting and checkpointing early changes the outcome under the modelled conditions — not a field-measured percentage gain.
- **The forecaster is a deterministic heuristic**, not a trained model, and is not evaluated against a labelled production dataset.
- Results depend on the scenario parameters chosen; the noisy-link and sudden-disconnection cases exist specifically to show where SYNAPSE gains little or incurs overhead.

---

## 11. Installation Instructions

### Prerequisites

- **Node.js** 20+ and npm
- **Python** 3.12+
- Git (optional; see §19)

### Frontend

```powershell
npm install
```

### Backend

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt
```

> `pip install` also works without a virtual environment if you prefer; `backend/requirements.txt` pins FastAPI, uvicorn, pydantic, httpx and pytest.

---

## 12. Local Development Instructions

### Terminal 1 — backend

```powershell
uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

### Terminal 2 — frontend

```powershell
npm run dev
```

Open **`http://localhost:5173`**. Vite proxies `/api/*` and `/health` to `http://127.0.0.1:8000`.

### Production preview (what the screenshots use)

```powershell
npm run build
npm run preview          # http://localhost:4173
```

### Verification commands

```powershell
npm run typecheck        # tsc --noEmit across app + node configs
npm test                 # Vitest unit + integration suites
npm run build            # type-check + Vite production build
python -m pytest backend/tests -v
```

### Notes

- **The app is fully usable with the backend stopped.** You will see `FastAPI: Unreachable`, offline editing still works, and sync resumes when the backend returns.
- Without the backend, `/health` and `/api/sync/*` log proxy errors — that is expected, not a regression.
- Service Worker requires a **production build** over `localhost` or HTTPS; it is not active under `npm run dev`.

---

## 13. Backend Setup

**Directory:** `backend/`

### Configuration (from `.env.example`)

| Variable | Purpose | Default |
| --- | --- | --- |
| `SYNAPSE_DB_PATH` | SQLite file path | `backend/synapse_recovery.db` |
| `SYNAPSE_CORS_ORIGINS` | Allowed origins (comma-separated) | localhost dev ports |
| `SYNAPSE_MAX_PAYLOAD_BYTES` | Request body cap | `2097152` (2 MB) |
| `SYNAPSE_REQUEST_TIMEOUT_SEC` | Request timeout | `5.0` |
| `SYNAPSE_LOG_LEVEL` | Logging level | `INFO` |
| `SYNAPSE_API_SECRET` | **Optional** shared secret for `/api/sync/*` | unset (open local demo) |

> **Secrets are read from the environment only.** No credential is hardcoded anywhere in this repository, and no `.env` file is committed — only `.env.example` with empty placeholders.

### Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | SQLite readiness, schema version, uptime |
| `POST` | `/api/sync/operations` | Transactional validation & commit |
| `GET` | `/api/sync/operations/{operation_id}` | Query a persisted operation outcome |
| `GET` | `/api/sync/status` | Aggregate counts, synced task IDs, recent audit entries |

### Data-integrity guarantees

- **Pydantic v2 strict schema** with `extra="forbid"` — a forged `server_ack_id` in the request body is rejected with `422`.
- ID fields are pattern-validated (`^[A-Za-z0-9._:-]+$`) and length-bounded; payload size is capped.
- **`UNIQUE(idempotency_key)`** inside an explicit `BEGIN IMMEDIATE` transaction — a replay returns the original `server_ack_id` with `duplicate_replayed: true`.
- **`409 Conflict`** when an existing `operation_id` is reused under a different key.
- **Upstream dependency check** against `synced_task_states` — a task cannot sync before its prerequisites.
- **Transaction rollback** leaves no partial state on failure.

### Database schema

- `schema_migrations(version, applied_at)`
- `sync_operations(operation_id PK, idempotency_key UNIQUE, operation_type, task_id, report_id, dependencies_json, payload_json, payload_size_bytes, idempotent, reversible, client_created_at, status, server_ack_id, rejection_reason, retry_count, processed_at, created_at)`
- `synced_task_states(task_id PK, report_id, operation_id, server_ack_id, completed_at)`
- `synced_reports(report_id PK, title, site_code, severity, notes, last_operation_id, updated_at)`

---

## 14. Screenshots

Captured from a production build (`npm run preview`) at a 1128 px viewport.

| | |
| --- | --- |
| **Landing page — hero** | ![Landing page hero](docs/screenshots/01-landing-hero.png) |
| **Command Dashboard** | ![Command dashboard](docs/screenshots/02-dashboard.png) |
| **FieldKit workspace** | ![FieldKit workspace](docs/screenshots/03-fieldkit.png) |
| **Benchmark Laboratory** | ![Benchmark laboratory](docs/screenshots/04-benchmark-lab.png) |
| **Architecture section (07)** | ![Architecture section](docs/screenshots/05-architecture-section.png) |
| **Architecture module diagram** | ![Architecture diagram](docs/screenshots/06-architecture-diagram.png) |

---

## 15. Known Limitations

### Scope

- **No authentication.** User login, OAuth and RBAC are outside hackathon scope. `SYNAPSE_API_SECRET` provides *optional* shared-secret protection for the sync routes, but there is no per-user identity, session management or authorization model. **Do not deploy this with real user data as-is.**
- **No multi-tenancy or rate limiting.** The backend is a single-tenant demo service.
- **Simulated telemetry.** Simulator modes and all benchmark trials use deterministic simulated traces. They must not be cited as real RF or carrier measurements.

### Technical

- **Attachment streaming.** File blobs persist intact in client IndexedDB (`attachments` store). The backend stores operation metadata, checksums and report state — it does **not** stream multi-megabyte media binaries to object storage.
- **Predictor is heuristic.** Deterministic EWMA + OLS; not a trained model, not evaluated against a labelled dataset, no claimed accuracy.
- **Three.js bundle weight.** `three-vendor` is **249.40 kB gzip**. It is deliberately *not* removed — the 3D topology is part of the intended experience — but it is strictly lazy-loaded behind four gates (reduced motion → WebGL support → viewport ≥ 768 px → in view + idle) and is never referenced from `index.html`.
- **Dev-dependency advisories.** Three pre-existing advisories in the Vitest/tinypool toolchain (dev-only, not shipped to users); fixing them requires a breaking `vitest@5` upgrade.

### Known non-issues (for reviewers)

- `THREE.Clock: This module has been deprecated. Please use THREE.Timer instead.` — originates inside three r183+ / R3F, not in this codebase.
- `/health` and `/api/sync/*` proxy errors when the backend is not running — expected.

---

## 16. Verification Results

All four gates were executed for this release:

| Check | Command | Result |
| --- | --- | --- |
| Type safety | `npm run typecheck` | **PASS** (exit 0, app + node configs) |
| Unit/integration tests | `npm test` | **PASS** — 12 files, **43 tests** |
| Production build | `npm run build` | **PASS** (exit 0) |
| Backend tests | `python -m pytest backend/tests -v` | **PASS** — **8 tests** |

**Lighthouse** (landing page, production build): **Accessibility 1.00 · Best Practices 1.00 · SEO 1.00 · zero audit failures.**

**Browser-verified:** all four routes direct-load and refresh; Back/Forward history; all six section anchors; Launch Dashboard CTA; mobile menu (47 px targets, Escape closes, focus returns); keyboard tab order with visible focus rings on every stop; reduced-motion and WebGL-disabled fallbacks; offline landing page + offline report editing surviving reload; reconnection with real `ACK-…` server acknowledgements; zero console errors.

### Bundle measurements (production build, gzip)

| Asset | Raw | Gzip | Loading |
| --- | ---: | ---: | --- |
| `index` (app) | 241.39 kB | **67.61 kB** | initial |
| `react-vendor` | 222.01 kB | **69.10 kB** | initial |
| `icons-vendor` | 12.63 kB | **4.64 kB** | initial |
| `index.css` | 61.01 kB | **10.58 kB** | initial |
| **Initial JS total** | | **141.35 kB** | |
| `charts-vendor` (recharts) | 417.76 kB | 112.76 kB | async — dashboard/benchmark only |
| `DashboardPage` | 48.24 kB | 11.23 kB | async — `#/dashboard` |
| `BenchmarkPage` | 22.80 kB | 5.80 kB | async — `#/benchmark` |
| `three-vendor` | 930.88 kB | 249.40 kB | async — 3D gates A–D |
| `GraphScene` | 5.16 kB | 2.08 kB | async — 3D only |

**Fonts:** 10 self-hosted woff2 files totalling **320.08 kB** on disk; a landing-page load fetches only the **4** faces actually used (~149 kB).

**Measured network behaviour:** the landing page issues no `recharts`, `DashboardPage` or `BenchmarkPage` request. Backend connectivity is probed every **8 s** (2 small requests) to drive the live `FastAPI: Connected/Unreachable` indicator — reported here as a deliberate trade-off rather than removed.

---

## 17. Demonstration Script (2–3 minutes)

**0:00 — The problem (20 s)**
Open the landing page. Point at section **02 — The Problem**: an unstable link does not just break a request, it destroys unfinished work. Note the honest framing: SYNAPSE never claims to fix the network.

**0:20 — Prediction (30 s)**
Go to **Command Dashboard**. Highlight `Degradation Probability`, `Confidence`, and the label *"EWMA + OLS Trend-Slope Forecaster (LIVE)"*. State plainly: **this is a deterministic statistical forecaster, not a trained ML model.**

**0:50 — The compiler under pressure (40 s)**
Click **Simulate outage in 15 seconds**. Watch the countdown move `T-13s → T-0s` while the predicted window collapses (60 s → 2 s), the usable budget drains (54 s → 0 s), and **COMPLETE NOW** drops from 5 tasks to 0. This is the core demo: *the decision changes before the outage arrives.*

**1:30 — Offline survival (40 s)**
Switch to **FieldKit App**. Edit report notes and click **Submit Report**. Show the state reads **`saved locally`**, never `Synced`. Reload the browser — the edit persists via IndexedDB.

**2:10 — Verified recovery (30 s)**
Return to the dashboard and click **Sync & Verify**. Show real `ACK-…` server acknowledgements, the `REPLAY-DEDUP` markers, `Retries: 0`, and **0 Failed/Rej**.

**2:40 — Honest benchmark (20 s)**
Open **Benchmark Lab**, run **Gradual Degradation** (`n = 5`). Point at the standing notice: *"All metrics below come strictly from executed simulated trials (never hardcoded)."* Mention that **Noisy Link** and **Sudden Unwarned Disconnection** exist to show where SYNAPSE gains little.

---

## 18. Deployment Instructions

> **No deployment has been performed.** No hosting URL, GitHub URL or submission link is claimed anywhere in this repository. The instructions below are provided for when credentials and hosting become available.

Copy `.env.example` and configure your hosting environment variables (**never commit real secrets**):

1. **Backend** (Render / Railway / Fly.io / VPS):
   - Start command (see `backend/Procfile`): `uvicorn backend.main:app --host 0.0.0.0 --port $PORT`
   - Mount a persistent volume and set `SYNAPSE_DB_PATH=/data/synapse_recovery.db` so SQLite survives container restarts.
   - Set `SYNAPSE_CORS_ORIGINS` to your deployed HTTPS frontend origin.
   - Optionally set `SYNAPSE_API_SECRET` to protect `/api/sync/*`.
2. **Frontend** (Vercel / Netlify / Cloudflare Pages):
   - Build command: `npm run build` · Output directory: `dist`
   - `vercel.json` is included with a `no-cache` header on `/service-worker.js` and SPA fallback.
   - Set `VITE_API_BASE_URL` to your deployed HTTPS FastAPI origin.
   - **HTTPS is required** for Service Worker offline support in production.

---

## 19. Repository Status & Git

**Git has not been initialised in this directory** — there is no `.git` folder and therefore **no commit history to preserve or overwrite**. `git` version 2.54.0 is installed and available.

To initialise and create the first commit:

```powershell
git init
git add .
git commit -m "SYNAPSE: initial submission — predictor, outage-window compiler, offline FieldKit, benchmark lab"
```

`.gitignore` already excludes `node_modules/`, `dist/`, `*.db*`, `__pycache__/`, `.venv/`, `.env*` and editor artifacts, so no build output, local database or environment file will be committed.

**No remote should be added** unless and until a real repository URL exists.

---

## Project Summary (for submission forms)

> **SYNAPSE** is an offline-first, network-aware web application that protects unfinished user work during connectivity loss. A deterministic EWMA + OLS forecaster predicts short-term degradation; an **Outage-Window Compiler** converts that forecast into a quantified time budget and schedules the work-dependency DAG against it, assigning every task to `COMPLETE_NOW`, `PROTECT_LOCALLY`, `DEFER` or `BLOCKED`. Decisions commit transactionally to IndexedDB **before** the outage, then replay to a FastAPI + SQLite backend in dependency order under server-enforced idempotency keys with verifiable `ACK-…` acknowledgements. A seeded 3-mode Benchmark Lab compares the approach against baseline and reactive strategies. The forecaster is a transparent statistical heuristic — **not a trained ML model** — and all benchmark results are explicitly simulated. Verified by 43 frontend tests, 8 backend tests, full type-checking, a production build, and Lighthouse scores of 1.00 for accessibility, best practices and SEO.
