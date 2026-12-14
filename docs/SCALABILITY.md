# MetroPulse — Scalability & Low-Network Architecture

## 1. Long-Term Capacity Target

MetroPulse is architected to grow toward **>20,000 registered users** along Bengaluru's metro corridors. In accordance with engineering integrity, **no concurrency or throughput claims are made until verified by formal load testing in Phase 13**.

## 2. Database & Query Optimization

- **Compound & Geospatial Indexing:** `2dsphere` indexes on `MetroStations`, `PickupZones`, `DriverAvailability`, and `RideRequests` paired with compound status/time indexes (`{ stationId: 1, status: 1 }`).
- **Connection Pooling:** Mongoose connection pool configured (`maxPoolSize` tuned per Render instance memory/CPU limits).
- **Pagination & Projections:** Cursor/limit pagination on all list endpoints; narrow field projections to avoid shipping unnecessary payload bytes.
- **TTL Bounded Collections:** Automated purging on `RefreshSessions`, `DriverLocationUpdates` (7d), `DemandForecasts` (30d), `Notifications` (60d), and `MetroArrivalRecords` (90d).

## 3. Batched Geospatial & Real-Time Scaling

- **Throttled Telemetry:** Driver GPS updates throttled (e.g., every 5–10 seconds while on trip, 20–30 seconds while idle/available) to prevent write amplification.
- **Batched Corridor Snapshots:** Demand heatmaps and station availability counts aggregated at fixed intervals (15–30 seconds) rather than recomputed per client request.
- **Future Redis Integration:** When single-instance horizontal scaling is required, introduce Redis for shared Socket.IO adapter (`@socket.io/redis-adapter`), rate-limit store, and short-TTL station demand caches.
- **Background Workers:** Decouple forecast polling, scheduled commute matching waves, and analytics rollups into scheduled worker jobs.

## 4. Low-Network Design (Bengaluru Commuter & Auto Driver Reality)

1. **Lightweight Payloads:** Strip verbose metadata in `?compact=1` / low-network API responses.
2. **Reduced Map Rendering:** Toggleable text-first driver interface replacing interactive Leaflet map tiles with station/gate text instructions.
3. **PWA App Shell & Stale Indicators:** Vite PWA service worker caches static shell assets; cached API snapshots display a mandatory **"Last updated / Possibly Stale"** timestamp so cached data is **never** confused with live metro or driver availability.
4. **Connection Recovery:** Socket.IO exponential backoff reconnection with automatic state resync on reconnect.

---

## 5. Phase 4 Implemented Low-Network & Geospatial Indexing Controls

- **MongoDB `2dsphere` Index Execution:** Verified `executionStats` on `metropulse_dev.MetroStations` confirms `$geoNear` executes via `GEO_NEAR_2DSPHERE` (`location_2dsphere`, `executionTimeMillisEstimate: 6` ms for 16 corridor stations / 3 matches within 3 km).
- **Bounded Queries & Caching:** Nearby queries clamp `radiusMeters` (`50..15000`) and `limit` (`1..20`); `MetroArrivalRecords` uses compound uniqueness + 30-day TTL (`freshnessExpiresAtUtc`).
- **Low-Data First Client UI:** `/passenger/stations` defaults to lightweight List Mode (`PassengerPages.tsx`), deferring Leaflet/OSM tile loading until Map Mode is clicked and displaying an accessible fallback banner if tiles fail offline. `/api/*` continues using `NetworkOnly` in Workbox (`client/vite.config.ts`) to prevent stale transit caching.

---

## 6. Phase 5 Forecasting Caching & Performance Baselines

- **Batched 16-Station Corridor Inference:** Express aligns queries to 5-minute UTC boundaries and requests all 16 stations in a single FastAPI batch (`POST /api/v1/forecast`), caching all `48` `(station × 5/15/30m)` rows in `DemandForecasts` (`FORECAST_CACHE_TTL_SECONDS=300`) so subsequent station/corridor requests hit MongoDB directly without re-invoking Python inference.
- **Measured CPU Training & Batch Inference:**
  - `70`-day simulation (`322,560` rows across `16` stations): total training + evaluation + calibration runtime `47.43s`.
  - Warm `16`-station inference batch (measured on stress-scenario evaluation): `53.62 ms`.
- **Bounded History & TTL Retention:** Station historical forecast queries cap `days` (`1..7`) and `limit` (`<=100`); `DemandForecasts` automatically expire via MongoDB TTL on `{ expiresAtUtc: 1 }`.

---

## 7. Phase 6 Positioning Concurrency, Freshness & Low-Data Architecture

- **Synthetic Supply Snapshot & Scoring Latency (`simulate:positioning`, `15` iterations):** `100` drivers measured `p50 = 2.04 ms` (`p95 = 3.02 ms`); `1,000` drivers measured `p50 = 15.47 ms` (`p95 = 33.96 ms`).
- **Low-Data Driver UI & Manual Station Fallback:** `/driver/positioning` defaults to lightweight List Mode and supports corridor station selection without requiring GPS or map tiles. Availability heartbeats (`90s` default TTL) and location fixes (`120s` default TTL) auto-expire stale drivers cleanly before supply snapshot computation.
- **Zero Duplicate Cross-Station Counting:** Supply aggregation (`supplySnapshot.service.ts`) assigns each fresh eligible driver to at most one nearest corridor station within `stationCaptureRadiusMeters` (`1500m`) and synchronizes atomic `ZoneAllocationCounters` headroom leases across standalone MongoDB.

---

## 8. Phase 7 Bounded Compatibility Matching & Standalone-MongoDB Concurrency

- **Bounded Candidate Search & Permutations:** `searchCompatibleGroupsForAnchor` restricts candidate scans via compound index `{ dataMode, pickupZoneCode, state, requestedDepartureUtc }`, limits candidate evaluation to `POOLING_MAX_CANDIDATE_EVALS` (`12` default), limits groups to `POOLING_MAX_GROUP_SIZE` (`3` parties), and bounds route insertion checks to `<= 3!` drop-off permutations.
- **Measured Simulation Scale Latency (`simulate:pooling`, `seed=4207`, `5` iterations):** `100` intents measured `p50 = 21.07 ms` (`p95 = 44.89 ms`, `mean = 29.15 ms`); `1,000` intents measured `p50 = 236.95 ms` (`p95 = 267.07 ms`, `mean = 213.41 ms`).
- **Standalone-MongoDB Lockless Capacity Handoff:** `PoolingCapacityPool` compare-and-set + `PoolingCapacityHold` partial unique multikey indexes enforce seat caps and single-intent-per-hold uniqueness without replica-set multi-document transactions, paired with 24-hour TTL cleanup on `PoolingIdempotencyRecords`.

---

## 9. Phase 8 Bounded Dispatch, Atomic Concurrency & Recovery Architecture

- **Bounded Candidate Scoring & Lockless Saga Rollback:** `selectCandidateDrivers` evaluates indexed fresh `DriverAvailability` + opt-in location records capped by zone/corridor bounds (`limit = 20`), then `acceptDriverOffer` creates `DriverOffer` / `Ride` / `RideParticipant` locks guarded by MongoDB partial unique active indexes (`active: true` on `driverProfileId`, `vehicleId`, `passengerUserId`, and `rideRequestId`). On any write conflict or eligibility change on standalone MongoDB, deterministic compensating rollback restores prior availability/pool state cleanly (`doubleLockViolations = 0`).
- **Lightweight Event Hints & Cursor Resync:** Socket.IO (`ride.*`, `notification.created`) broadcasts lightweight IDs/version invalidation hints while clients re-fetch authoritative state over REST (`sinceSequence` event cursors) on reconnect, preventing dropped UI transitions during transient mobile network loss.
- **Deterministic Restart & Periodic Reconciliation:** Both server startup (`server.ts`) and a 30-second background sweep invoke `reconcileExpiredRidesAndOffers()` to expire timed-out offers/requests, release lingering Phase 7 holds or Phase 6 commitments, and keep active seat/driver locks consistent across crashes.

---

## 10. Phase 9 Bounded Materialization, Scheduler Leases & Simulation Latency

- **Bounded Rolling Horizon & Indexed Scans:** `CommuteOccurrence` generation enforces `defaultHorizonDays = 14` (`maxHorizonDays = 30`), avoiding multi-year table bloat. Worker sweeps (`runCommuteSchedulerTick`) use indexed compound scans (`{ active: 1, status: 1, nextActionAtUtc: 1 }`) bounded to `workerBatchSize` (`25`), protected by singleton CAS `CommuteJobLeases` and deduplicated `Notification.eventKey` reminders.
- **Measured Synthetic Materialization & Match Wave Latency (`simulate:commutes`, `seed=4209`, `5` iterations on local Windows node CPU):**
  - `100` templates (`14`-day horizon -> `1,000` materialized occurrences): `p50 = 43.5 ms`, `p95 = 97.84 ms`, `mean = 58.29 ms`.
  - `1,000` templates (`14`-day horizon -> `10,000` materialized occurrences): `p50 = 292.66 ms`, `p95 = 802.18 ms`, `mean = 419.73 ms`.

## Phase 10 Bounded Disruption Ingestion & Reconciliation Architecture

- **Lease-Protected Bounded Ticks:** A single active `DisruptionJobLease` enforces `DISRUPTIONS_RECONCILE_INTERVAL_SECONDS=30` expiration & propagation sweeps capped at `DISRUPTIONS_WORKER_BATCH_SIZE=50`, while optional external feed polling runs on `DISRUPTIONS_POLL_INTERVAL_SECONDS=120` (disabled unless partner credentials exist) with `3s` HTTP abort and `128 KiB` payload limits.
- **Standalone Idempotent Deliveries:** Cross-phase invalidations and alerts write to `DisruptionDeliveries` keyed uniquely by `eventKey` (`dsp:<id>:v<ver>:<targetType>:<targetId>:<uid>`) without replica-set transaction requirements or duplicate fan-out.

## Phase 11 Bounded Aggregation, Reconciliation & Pure Reducer Latency

- **Bounded Query Windows & Materialized Rollups:** Interactive queries reject spans `> 90` days (`ANALYTICS_MAX_QUERY_DAYS=90`), use compound-indexed `AnalyticsRollups` buckets, lazy-load Recharts in dedicated frontend chunks (`BarChart` `389.51 kB` / `107.29 kB` gzip split from list views), and run lease-fenced background rollup ticks (`120s` interval, `25` buckets/batch, `180s` `AnalyticsJobLease`).
- **Measured Pure Reducer Scale (`simulate:analytics`, `seed=4211`, `5` iterations on local Windows node CPU):** `100` drivers / `2,000` events -> `p50 = 2.83 ms` (`p95 = 4.42 ms`); `1,000` drivers / `20,000` events -> `p50 = 29.47 ms` (`p95 = 35.72 ms`). Future Redis caching / read replicas remain documented for Phase 13/14 load expansion.


## Phase 12 local safety preview

Safety reads revalidate access on each exchange and workers process bounded batches. The simulation tests 100 and 1,000 expired grants on a single local MongoDB instance, including an empty final sweep. This does not measure concurrent rider capacity. The low-data option avoids optional maps and the demand chart during navigation. Workbox installation still downloads the precache.

See the [design](TRUST_SAFETY_DESIGN.md) and [verification report](PHASE_12_IMPLEMENTATION.md).
