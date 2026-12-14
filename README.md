# MetroPulse

**AI-Powered Mobility Intelligence and Last-Mile Connectivity Platform**

> **Predict. Connect. Move.**

MetroPulse is a predictive, demand-driven last-mile urban mobility platform designed for Bengaluru, starting with the **Indiranagar – Whitefield (Kadugodi)** corridor of the Namma Metro Purple Line. Rather than replicating reactive taxi-hailing apps, MetroPulse combines metro arrival patterns, station-level demand observations, driver availability, and geospatial intelligence to anticipate demand-supply imbalances, guide independent auto-rickshaw and shuttle positioning, and coordinate compatible shared last-mile rides.

---

## Phase 12 local preview

Open /safety/help for public guidance or Safety & privacy in the passenger, driver, operator or administrator workspace. Local previews and drills are simulated. No emergency service, contact or public viewer is connected. See [implementation and limitations](docs/PHASE_12_IMPLEMENTATION.md) and the [safety design](docs/TRUST_SAFETY_DESIGN.md).

## Historical status through Phase 6

- **Phase 1 (Complete on `main`):** Monorepo, React/Vite/Tailwind PWA shell, Express/TS/Mongoose health API, FastAPI ML stub, 19 architecture docs, CI/Render blueprints.
- **Phase 2 (Complete on `phase-2/auth-core-backend`):** Core MongoDB schemas & indexes, bcrypt/JWT auth, rotating HttpOnly refresh tokens + reuse detection, RBAC, driver/vehicle/operator onboarding, private document storage, admin APIs, authenticated Socket.IO.
- **Phase 3 (Complete on `phase-3/frontend-role-dashboards`):** Public website, full auth UI, lazy-loaded role dashboards, onboarding & private document UI, admin review queues, WCAG AA & Playwright verification.
- **Phase 4 (Complete on `phase-4/metro-data-geospatial`):**
  - Verified 16-station Indiranagar (`IDN`) – Whitefield (`WHTM`) Purple Line registry from ODbL BMRCL GTFS (`feed_version=20261205`) + OSM entrances, reconciled aliases, and 16 candidate pickup zones
  - Four-tier `MetroDataProvider` (`LIVE`, `SCHEDULED`, `HISTORICAL`, `SIMULATED`) with strict `ProvenanceEnvelope`, `ESTIMATED` headway interpolation, and `Asia/Kolkata` service-day rollover
  - MongoDB `2dsphere` `$geoNear` / `$geoWithin` geospatial services, idempotent dry-run/apply/rollback CLI (`npm run import:metro`), REST APIs (`/api/v1/metro/*`, `/api/v1/geo/*`, `/api/v1/admin/metro/*`), Phase 5 ML handoff contract (`StationDemandObservations`), interactive Leaflet `CorridorMap`, Passenger station discovery, and Admin metro governance (`/admin/metro`)
- **Phase 5 (Development/Demo Complete on `phase-5/ml-demand-forecasting`; Real Operational Validation Pending):**
  - Upgraded 5-min UTC/IST `StationDemandObservations` ingestion/export CLI (`npm run import:observations`) with real vs simulated isolation and rollback
  - Versioned point-in-time feature pipeline (`v1.0.0`), purged chronological evaluation comparing `TimeslotBaseline` vs `Ridge`, `PoissonRegressor`, and `HistGradientBoostingRegressor`, plus validation-only 80% conformal interval calibration
  - SHA-256 verified Joblib model registry (`ml-service/app/ml/registry.py`), authenticated FastAPI `POST /api/v1/forecast` & `GET /ready`, Express `DemandForecasts` caching/APIs (`/api/v1/forecast/*`, `/api/v1/admin/forecast/*`), Driver Demand Intelligence (`/driver/demand`) with Leaflet map demand overlay, and Admin ML Governance (`/admin/forecast`) keeping simulated models strictly blocked from real operation
- **Phase 6 (Development/Demo Complete on `phase-6/intelligent-driver-positioning`; Real Operational Activation Locked):**
  - Server-authoritative driver & vehicle operational eligibility gate with instant logout/suspension/revocation cleanup
  - Driver availability state machine (`DriverAvailability`), consent-gated `DriverCurrentLocations` (`2dsphere` + Bengaluru bounds + jump detection + manual station fallback), and immediate deletion controls
  - Deduplicated station supply snapshots (`StationSupplySnapshots`) separating passenger seats from ride requests, honest `unknown` real coverage, and explicit request-serving capacity conversion
  - Explainable multi-factor scorer, anti-herding `ZoneAllocationCounters` compare-and-set reservation on standalone MongoDB, cooldown/TTL enforcement, reproducible simulation harness (`npm --prefix server run simulate:positioning`), `/driver/positioning`, `/operator/fleet`, `/admin/positioning`, and Phase 7 privacy-strict contract (`/api/v1/positioning/phase7-contract`)

---

## Repository Structure

```text
metropulse/
├── client/          # React 18 + Vite + TypeScript + Tailwind CSS (PWA)
├── server/          # Node.js + Express + TypeScript + Mongoose + Socket.IO
├── ml-service/      # Python + FastAPI + scikit-learn/pandas/numpy foundation
├── docs/            # System architecture, DB, API, ML, UI, and Phase 1 docs
├── .github/
│   └── workflows/   # GitHub Actions CI pipeline
├── .gitignore
├── render.yaml      # Render deployment blueprint template (not deployed in Phase 1)
└── README.md
```

---

## Quick Start (Local Development)

### 1. Backend (`server/`)
```bash
cd server
cp .env.example .env
# Set MONGODB_URI=mongodb://127.0.0.1:27017/metropulse_dev (or Atlas URI)
npm install
npm run dev
```
- Health endpoint: `GET http://localhost:5000/api/v1/health`
- OpenAPI docs: `http://localhost:5000/api/v1/docs`

### 2. Frontend (`client/`)
```bash
cd client
cp .env.example .env
npm install
npm run dev
```
- Local UI: `http://localhost:5173`

### 3. ML Service (`ml-service/`, optional in Phase 1)
```bash
cd ml-service
cp .env.example .env
python -m venv .venv
# Activate venv, then:
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
- Health endpoint: `GET http://localhost:8000/health`

---

## Commit Conventions

MetroPulse follows [Conventional Commits](https://www.conventionalcommits.org/):
- `feat:` new feature or module foundation
- `fix:` bug fix
- `docs:` architecture or documentation changes
- `chore:` tooling, dependencies, or configuration
- `test:` test additions or updates
- `ci:` GitHub Actions or deployment template updates
- `refactor:` code restructuring without behavior change

---

## Documentation Index

- [Project Proposal](docs/PROJECT_PROPOSAL.md)
- [Problem Statement](docs/PROBLEM_STATEMENT.md)
- [Product Requirements](docs/PRODUCT_REQUIREMENTS.md)
- [System Architecture](docs/SYSTEM_ARCHITECTURE.md)
- [Database Design](docs/DATABASE_DESIGN.md)
- [API Design](docs/API_DESIGN.md)
- [ML Architecture](docs/ML_ARCHITECTURE.md)
- [Metro Data Strategy](docs/METRO_DATA_STRATEGY.md)
- [Driver Positioning Design](docs/DRIVER_POSITIONING_DESIGN.md)
- [Micro-Pooling Design](docs/MICRO_POOLING_DESIGN.md)
- [User Flows](docs/USER_FLOWS.md)
- [UI Design System](docs/UI_DESIGN_SYSTEM.md)
- [Security Architecture](docs/SECURITY.md)
- [Scalability Plan](docs/SCALABILITY.md)
- [Pilot Metrics](docs/PILOT_METRICS.md)
- [Business Model](docs/BUSINESS_MODEL.md)
- [Development Roadmap](docs/DEVELOPMENT_ROADMAP.md)
- [Phase 1 Report](docs/PHASE1_REPORT.md)
- [Phase 2 Implementation & Backlog](docs/PHASE_2_IMPLEMENTATION.md)
- [Implemented Database Schema](docs/DATABASE_SCHEMA.md)
- [API Documentation](docs/API_DOCUMENTATION.md)
- [Authentication Architecture](docs/AUTHENTICATION_ARCHITECTURE.md)
- [User Role & Permission Matrix](docs/USER_ROLE_PERMISSIONS.md)
- [Driver & Operator Verification Flow](docs/DRIVER_VERIFICATION_FLOW.md)
- [Environment Setup Guide](docs/ENVIRONMENT_SETUP.md)
- [Test Report](docs/TEST_REPORT.md)
- [Phase 3 Implementation & Backlog](docs/PHASE_3_IMPLEMENTATION.md)
- [Phase 7 Implementation Summary](docs/PHASE_7_IMPLEMENTATION.md)
- [Phase 8 Implementation Summary](docs/PHASE_8_IMPLEMENTATION.md)
- [Phase 8 Ride Coordination Design](docs/RIDE_COORDINATION_DESIGN.md)
- [Phase 9 Implementation Summary](docs/PHASE_9_IMPLEMENTATION.md)
- [Phase 9 Recurring Commute Scheduling Design](docs/RECURRING_COMMUTE_DESIGN.md)
- [Phase 10 Implementation Summary](docs/PHASE_10_IMPLEMENTATION.md)
- [Phase 10 Disruption-Aware Mobility Design](docs/DISRUPTION_AWARE_MOBILITY_DESIGN.md)
- [Phase 11 Implementation Summary](docs/PHASE_11_IMPLEMENTATION.md)
- [Phase 11 Analytics & Metric Design](docs/ANALYTICS_DESIGN.md)
