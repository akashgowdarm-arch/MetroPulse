# MetroPulse — System Architecture

## 1. Architectural Style

MetroPulse adopts a **modular monolith** backend (`server/`) paired with a **Progressive Web App (PWA)** frontend (`client/`) and an **independent Python FastAPI ML service** (`ml-service/`). This avoids premature microservice operational overhead (no Kubernetes in MVP) while keeping ML inference/training isolated in Python's scientific ecosystem.

## 2. Overall System Architecture

```

## 5. Phase 4 Metro Data & Geospatial Integration Boundaries

- **Metro Data Providers (`server/src/services/metroProviders.ts`):** Four-tier provider abstraction (`LiveBmrclProvider`, `PublishedScheduleProvider`, `HistoricalObservationProvider`, `DeterministicSimulationProvider`) returning strict `ProvenanceEnvelope` metadata (`LIVE | SCHEDULED | ESTIMATED | HISTORICAL | SIMULATED`) and `Asia/Kolkata` (`UTC+05:30`) 04:00 service-day rollover.
- **Geospatial Service (`server/src/services/geospatial.service.ts`):** MongoDB `2dsphere` `$geoNear` and `$geoWithin` queries with WGS84 coordinate validation, Bengaluru corridor bounds checking, and straight-line geodesic distance disclaimers (`distanceType: "straight_line_geodesic"`).
- **Idempotent Data Governance (`server/scripts/import-metro-corridor.ts`):** Dry-run preview, idempotent upserts preserving admin-reviewed/approved stations and field-verified/deactivated pickup zones, record quarantine, rollback snapshots (`MetroSourceImports`), and production confirmation guardrails.
- **Frontend Map & Low-Network Support (`client/`):** Lazy-loaded Leaflet `CorridorMap` rendering GeoJSON `[lng, lat]` -> `[lat, lng]` schematic polylines and station/bay markers with OSM tile failure fallback, alongside default text-first List Mode on `/passenger/stations` and `/admin/metro`.

## 6. Phase 5 ML Demand Forecasting Boundaries

- **Point-in-Time Express-to-FastAPI Bridge (`server/src/modules/forecast/forecast.service.ts`):** Express floors requests to aligned 5-minute UTC boundaries, queries backward-only `StationDemandObservations` (`availableAtUtc <= originUtc`), joins Phase 4 ODbL schedules, and invokes FastAPI `POST /api/v1/forecast` via server-to-server `X-Service-Token`.
- **Caching & Honest Outage Behavior:** Valid predictions persist idempotently in `DemandForecasts` (`validUntilUtc` cache window). If ML inference is unavailable, Express returns `stale` cached predictions only when permitted or explicit `unavailable` states without synthesizing zero demand or real-mode fallbacks.
- **Role-Based Visualizations:** Live simulated demand charts, cumulative 5/15/30-min horizons, and station-marker corridor overlays operate in `/driver/demand`, `/passenger/stations`, `/operator/fleet`, and `/admin/forecast` with clear `SIMULATED` badges.

## 7. Phase 6 Intelligent Driver Positioning Boundaries

- **Positioning Domain Modules (`server/src/modules/positioning/`):** Modular separation across `policy.service.ts` (real-mode lock & operational gate), `eligibility.service.ts` (server-authoritative driver/vehicle/operator readiness & revocation cleanup), `availability.service.ts` (heartbeat-bounded state machine), `location.service.ts` (opt-in GPS/manual station fallback & spoof checks), `supplySnapshot.service.ts` (nearest-station deduplicated vehicle/seat snapshots vs service-rate conversion), `positioningScoring.service.ts` (deterministic explainable ranker), and `coordination.service.ts` (atomic `ZoneAllocationCounters` headroom leases, cooldowns, and Phase 7 contract).
- **Scoped Socket.IO Hints (`server/src/sockets/index.ts`):** Emits lightweight invalidation notices (`availability:updated`, `positioning:updated`, `positioning:invalidated`, `supply:updated`) strictly to `user:${userId}`, `operator:${operatorId}`, and `role:admin` rooms — never coordinates or passenger-facing driver data.
- **Role-Scoped UI & Fail-Closed Defaults:** `/driver/positioning`, `/operator/fleet`, and `/admin/positioning` operate in `SIMULATED` mode while `POSITIONING_ALLOW_REAL_OPERATIONAL=false` locks real-world activation pending field-verified zones, verified service-rate telemetry, and real demand labels.mermaid
flowchart TB
    subgraph Clients["Client Applications (PWA - Dark/Light)"]
        WEB["React + Vite + TypeScript\nTailwind CSS + Leaflet + Recharts"]
    end

    subgraph Edge["API Gateway & Real-Time Layer (Node.js / Express / TS)"]
        API["REST API (/api/v1)\nHelmet, CORS, Rate Limit, Zod, JWT"]
        WS["Socket.IO Server\nLive Ride & Availability Events"]
        MODS["Modular Monolith Domains\nAuth | Metro | Positioning | Rides\nPooling | Commutes | Geo | Safety | Admin"]
    end

    subgraph ML["Independent ML Service (Python / FastAPI)"]
        MLAPI["FastAPI Endpoints (/health, /api/v1/*)"]
        MLPIPE["Forecasting, Clustering & Compatibility\nPandas | NumPy | Scikit-learn | Joblib"]
    end

    subgraph Data["Data & External Services"]
        MONGO[("MongoDB Atlas / Local\nmetropulse_dev | metropulse\n2dsphere GeoJSON Indexes")]
        SUPA["Supabase Storage (Planned)\nPrivate Driver KYC & Vehicle Docs"]
        TRANSIT["Metro Data Providers\nGTFS Static / Scheduled / Simulation\n(Future Authorized Live Feed)"]
    end

    WEB -- "HTTPS REST (Axios + TanStack Query)" --> API
    WEB -- "WSS / WebSocket" --> WS
    API --> MODS
    WS --> MODS
    MODS -- "Mongoose ODM" --> MONGO
    MODS -- "Internal HTTP + Service Token (Optional/Resilient)" --> MLAPI
    MLAPI --> MLPIPE
    MODS -- "Signed URLs (Future)" --> SUPA
    MODS -- "Provider Abstraction" --> TRANSIT
```

## 3. Modular Monolith Boundaries

### Phase 2 Implemented Core Domains
- `auth` (`/api/v1/auth`): Registration, bcrypt login, Access/Refresh JWT rotation, reuse detection, CSRF, session listing/revocation, hashed email verification & password reset tokens.
- `users` (`/api/v1/users`): Safe profile reads and permitted personal/language (`en`/`kn`) updates.
- `drivers` (`/api/v1/drivers`): Driver profile lifecycle, verification submission, and `requireVerifiedDriver` operational gate.
- `vehicles` (`/api/v1/vehicles`): Unique registration validation, capacity metadata, ownership isolation.
- `operators` (`/api/v1/operators`): Organization onboarding, verification gating, invitation/membership isolation.
- `verificationDocuments` (`/api/v1/verification-documents`): Magic-byte validated private uploads and short-lived HMAC-signed access.
- `admin` (`/api/v1/admin`): Paginated user/driver/vehicle/operator queues, review decisions, account suspension, session revocation, audit logs.

### Phase 3 Implemented Frontend Architecture (`client/src/`)
- **Layouts & Lazy Routing (`routes/AppRouter.tsx`):** `PublicLayout`, `AuthLayout`, and role-scoped `DashboardLayout` with `React.lazy()` code splitting per role (`PassengerPages`, `DriverPages`, `OperatorPages`, `AdminPages`, `CorridorMap`, `ProfileSettingsView`).
- **State & Auth Coordination:** `AuthContext` (in-memory Access JWT, single in-flight refresh, `mp_session_hint` anonymous guard, TanStack Query cache clear on logout/role switch) + `useAuthenticatedSocket` (`socket.io-client` lifecycle).
- **PWA Boundary (`vite.config.ts`):** Precache static shell assets only; `NetworkOnly` runtime rule for `/api/*`.

Inside `server/src/modules/`, domain logic is separated from HTTP controllers and persistence models:

1. **Authentication (`auth`)**: Registration, bcrypt password hashing, JWT access + refresh session rotation, RBAC.
2. **Metro Intelligence (`metro`)**: Corridor station registry, arrival intervals, provider abstraction, disruption alerts.
3. **Demand Forecasting (`forecasting`)**: Feature aggregation and resilient orchestration with `ml-service`.
4. **Driver Positioning (`positioning`)**: Demand-supply gap scoring, anti-herding allocation caps, explainable recommendations.
5. **Ride Management (`rides`)**: Ride requests, assignment, cancellation, lifecycle state machine.
6. **Micro-Pooling (`pooling`)**: Route compatibility, detour constraints, consent workflow, fare splitting in paise.
7. **Scheduled Commutes (`commutes`)**: Recurring office/college trip templates and matching windows.
8. **Geospatial (`geospatial`)**: `2dsphere` proximity queries, pickup zones, heatmap binning, OSM/Leaflet geometry.
9. **Real-Time Communication (`realtime`)**: Socket.IO rooms, ride status broadcasts, bounded chat threads.
10. **Mobility Operator (`operators`)**: Fleet memberships, shuttle inventory, operator analytics.
11. **Analytics (`analytics`)**: Pilot impact metrics, utilization, idle time, cost comparisons.
12. **Trust & Safety (`safety`)**: Verification document workflows, trip-sharing links, safety reports.
13. **Administration (`admin`)**: Moderation queues, station/zone management, audit logging.

## 4. Deployment Architecture (Target Blueprint)

```mermaid
flowchart LR
    DEV["Developer Push / PR"] --> GH["GitHub Repository (metropulse)"]
    GH --> GHA["GitHub Actions CI\nTypecheck | Build | Vitest | Pytest | Secret Check"]
    GHA -- "Auto/Manual Deploy (Phase 14)" --> RENDER

    subgraph RENDER["Render Platform (Singapore Region)"]
        FE["Static Site\nmetropulse-client (Vite dist)"]
        BE["Web Service\nmetropulse-api (Node/Express)"]
        MLS["Web Service\nmetropulse-ml (FastAPI/Uvicorn)"]
    end

    FE --> BE
    BE --> MLS
    BE --> ATLAS[("MongoDB Atlas\nmetropulse_dev / metropulse")]
    BE --> SUPA["Supabase Private Buckets\n(Planned Verification Docs)"]
```

## 5. Phase 4 Metro Data & Geospatial Integration Boundaries

- **Metro Data Providers (`server/src/services/metroProviders.ts`):** Four-tier provider abstraction (`LiveBmrclProvider`, `PublishedScheduleProvider`, `HistoricalObservationProvider`, `DeterministicSimulationProvider`) returning strict `ProvenanceEnvelope` metadata (`LIVE | SCHEDULED | ESTIMATED | HISTORICAL | SIMULATED`) and `Asia/Kolkata` (`UTC+05:30`) 04:00 service-day rollover.
- **Geospatial Service (`server/src/services/geospatial.service.ts`):** MongoDB `2dsphere` `$geoNear` and `$geoWithin` queries with WGS84 coordinate validation, Bengaluru corridor bounds checking, and straight-line geodesic distance disclaimers (`distanceType: "straight_line_geodesic"`).
- **Idempotent Data Governance (`server/scripts/import-metro-corridor.ts`):** Dry-run preview, idempotent upserts preserving admin-reviewed/approved stations and field-verified/deactivated pickup zones, record quarantine, rollback snapshots (`MetroSourceImports`), and production confirmation guardrails.
- **Frontend Map & Low-Network Support (`client/`):** Lazy-loaded Leaflet `CorridorMap` rendering GeoJSON `[lng, lat]` -> `[lat, lng]` schematic polylines and station/bay markers with OSM tile failure fallback, alongside default text-first List Mode on `/passenger/stations` and `/admin/metro`.

## 6. Phase 5 ML Demand Forecasting Boundaries

- **Point-in-Time Express-to-FastAPI Bridge (`server/src/modules/forecast/forecast.service.ts`):** Express floors requests to aligned 5-minute UTC boundaries, queries backward-only `StationDemandObservations` (`availableAtUtc <= originUtc`), joins Phase 4 ODbL schedules, and invokes FastAPI `POST /api/v1/forecast` via server-to-server `X-Service-Token`.
- **Caching & Honest Outage Behavior:** Valid predictions persist idempotently in `DemandForecasts` (`validUntilUtc` cache window). If ML inference is unavailable, Express returns `stale` cached predictions only when permitted or explicit `unavailable` states without synthesizing zero demand or real-mode fallbacks.
- **Role-Based Visualizations:** Live simulated demand charts, cumulative 5/15/30-min horizons, and station-marker corridor overlays operate in `/driver/demand`, `/passenger/stations`, `/operator/fleet`, and `/admin/forecast` with clear `SIMULATED` badges.

## 7. Phase 6 Intelligent Driver Positioning Boundaries

- **Positioning Domain Modules (`server/src/modules/positioning/`):** Modular separation across `policy.service.ts` (real-mode lock & operational gate), `eligibility.service.ts` (server-authoritative driver/vehicle/operator readiness & revocation cleanup), `availability.service.ts` (heartbeat-bounded state machine), `location.service.ts` (opt-in GPS/manual station fallback & spoof checks), `supplySnapshot.service.ts` (nearest-station deduplicated vehicle/seat snapshots vs service-rate conversion), `positioningScoring.service.ts` (deterministic explainable ranker), and `coordination.service.ts` (atomic `ZoneAllocationCounters` headroom leases, cooldowns, and Phase 7 contract).
- **Scoped Socket.IO Hints (`server/src/sockets/index.ts`):** Emits lightweight invalidation notices (`availability:updated`, `positioning:updated`, `positioning:invalidated`, `supply:updated`) strictly to `user:${userId}`, `operator:${operatorId}`, and `role:admin` rooms — never coordinates or passenger-facing driver data.
- **Role-Scoped UI & Fail-Closed Defaults:** `/driver/positioning`, `/operator/fleet`, and `/admin/positioning` operate in `SIMULATED` mode while `POSITIONING_ALLOW_REAL_OPERATIONAL=false` locks real-world activation pending field-verified zones, verified service-rate telemetry, and real demand labels.

## 8. Phase 7 Micro-Pooling & Fare Allocation Boundaries

- **Pooling Domain Modules (`server/src/modules/pooling/`):** Clean separation across `routing.service.ts` (typed `RoutingProvider` with synthetic circuity & fail-closed disabled provider), `poolingPolicy.service.ts` (versioned policies + 6-point fail-closed `REAL` gate), `fareEngine.service.ts` (bigint rational `segment_seat_proportional` / `equal_party_split` paise engine with solo comparisons), `compatibilityEngine.service.ts` (bounded multi-stop insertion & hard detour/capacity filters), and `poolingCoordination.service.ts` (intent CRUD, mutual consent, standalone-MongoDB CAS capacity pools/holds, reconciliation, and Phase 8 contract).
- **Privacy & Dispatch Boundaries:** `PoolingIntent.destinationPoint` coordinates are scrubbed from Pino logs and stripped from co-rider/driver/operator/Socket payloads. Mutually accepted plans advance only to `ready_for_phase8_handoff` without creating live rides, automatic driver dispatch, payment capture, or earnings.

---

## 9. Phase 8 Real-Time Ride Coordination Boundaries

- **Ride Coordination Modules (`server/src/modules/rides/`):** Structured across `ridePolicy.service.ts` (versioned `RidePolicyVersion` + 6-point fail-closed `REAL` gate), `pickupCode.service.ts` (`crypto.randomInt` 6-digit code + HMAC-SHA256 `timingSafeEqual` + lockout), `driverSelection.service.ts` (reuses Phase 6 eligibility + opt-in/manual location fallback + seat capacity + weighted candidate scorer), `rideHelpers.ts` (transition matrix, idempotency, telemetry `RideEvent`, notifications, scoped sockets, and startup/periodic `reconcileExpiredRidesAndOffers`), `rideRequests.service.ts` (individual requests + atomic Phase 7->8 proposal conversion), `rideCoordination.service.ts` (offer accept saga w/ rollback compensation, boarding, ordered drop-off, completion/interruption, suspension cleanup), and `rideCommsTelemetry.service.ts` (1-on-1 chat, admin governance, and `phase8-to-phase9/v1` handoff contract).
- **Strict Boundaries Preserved:** All Phase 8 rides run strictly in `SIMULATED` mode (`RIDES_ALLOW_REAL_OPERATIONAL=false`). Estimates are read-only snapshots (no payment gateway, wallet, commercial collection, settlement, or real driver earnings). Cross-phase contracts remain additive: Phase 6 supply/positioning excludes active ride drivers cleanly, and Phase 9 feeds ride completions back into scheduled occurrences cleanly.

---

## 10. Phase 9 Recurring Commute Scheduling Boundaries

- **Commute Domain Modules (`server/src/modules/commutes/`):** Organized cleanly across `commuteTime.ts` (strict calendar/IANA `Asia/Kolkata` conversion + DST guard + `04:00 IST` rollover metadata), `commutePolicy.service.ts` (`COMMUTES_ALLOW_REAL_OPERATIONAL=false` fail-closed gate & `planning_only` reverse direction rule), `commuteSync.service.ts` (authoritative Phase 8 `Ride` outcome sync & account suspension invalidation), `commuteMatching.service.ts` (bounded multi-date overlap via Phase 7 compatibility/fare engines), `commutes.service.ts`, `commuteLifecycle.service.ts` (per-occurrence review/consent, crash-recovering Phase 7/8 handoff, lease-guarded scheduler tick), and `commuteOversight.service.ts` (k-anonymous upcoming demand signals, Admin governance, and `phase9-to-phase10/v1`).
- **Strict Separation from Demand Observations & Bookings:** Scheduled plans/occurrences run strictly in `SIMULATED` mode, never write to real `StationDemandObservations`, never charge fees or issue multi-week holds, and remain decoupled from disruption intelligence until Phase 10 consumes `phase9-to-phase10/v1`.

---

## 11. Phase 10 Disruption-Aware Mobility Boundaries

- **Disruption Domain Modules (`server/src/modules/disruptions/`):** Organized across `corridorGraph.service.ts` (Purple Line adjacency & western non-terminus uncertainty beyond `IDN`), `disruptionProviders.ts` (typed adapters with SSRF/size/schema enforcement & honest `unknown` failure semantics), `disruptionPolicy.service.ts` (`DISRUPTIONS_ALLOW_REAL_OPERATIONAL=false` fail-closed gate), `disruptionIngestion.service.ts` (dedup, CAS lifecycle, conflict detection & late-update resurrection guard), `disruptionAssessment.service.ts`, `alternativeEngine.service.ts` (hard-exclusion review-only `<=8` ranker without disruption surcharges), `disruptionPropagation.service.ts` (lease worker & Phases 5–9 propagation), and `disruptionOversight.service.ts` (`phase10-to-phase11/v1`).
- **Cross-Phase Safety Guarantees:** Sets `disruption_flag` cleanly in Phase 5 inference at `originUtc`, excludes disrupted bays & waives penalty cooldowns in Phase 6, releases affected pending pooling holds in Phase 7, expires blocked unassigned offers while leaving boarded Phase 8 `in_progress` rides strictly untouched (`boarded_informational_alert_only`), and requires fresh Phase 9 per-occurrence consent before dispatch.

---

## 12. Phase 11 Analytics & Pilot Readiness Boundaries

- **Analytics Domain Modules (`server/src/modules/analytics/`):** Pure deterministic reducers (`analyticsReducers.service.ts`), versioned metric dictionary (`metricDictionary.service.ts`), read-only source adapters (`analyticsIngestion.service.ts`), forward availability interval logger (`availabilityTelemetry.service.ts`), standalone-safe lease reconciliation (`analyticsReconciliation.service.ts`), permission-scoped queries/CSV exports (`analyticsQuery.service.ts`), and `phase11-to-phase12/v1` contract.
- **Descriptive Read-Only Separation:** Analytics queries never trigger dispatch, override `DISRUPTIONS_ALLOW_REAL_OPERATIONAL=false` / `RIDES_ALLOW_REAL_OPERATIONAL=false`, fabricate real payouts, or expose driver GPS / passenger home coordinates.


## Phase 12 local safety preview

The existing Express safety module shares authentication, ride participants, verification, audit events, MongoDB and Socket.IO. A bounded lease worker reconciles deadlines. The React help and preview entry points bypass authentication startup. Only the authenticated workspace uses the normal API client. No external provider or new service is required.

See the [design](TRUST_SAFETY_DESIGN.md) and [verification report](PHASE_12_IMPLEMENTATION.md).
