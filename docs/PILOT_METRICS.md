# MetroPulse — Pilot Impact Measurement Framework

## 1. Evaluation Integrity Rules

1. **No Fabricated Gains:** MetroPulse will not invent or cite hypothetical percentage improvements prior to field data collection.
2. **Baseline Comparison:** Impact must be measured by comparing a documented **Pre-Assistance Baseline Period** (reactive dispatch / unguided waiting) against a **MetroPulse-Assisted Pilot Period** across matching weekdays and time slots on the Indiranagar–Whitefield corridor.
3. **Provenance Labeling:** Every reported metric must explicitly carry its provenance tag: `observed` (from real pilot telemetry), `estimated` (model-derived), or `simulated` (synthetic testbed).

## 2. Core Pilot KPIs & Calculation Formulas

| Metric | Definition & Formula | Data Source |
| :--- | :--- | :--- |
| **Average Driver Idle Time** | $\frac{\sum (\text{available\_minutes\_without\_trip})}{\text{active\_driver\_shifts}}$ | `DriverAvailability` state transitions |
| **Average Passenger Wait Time** | $\text{mean}(t_{\text{boarded}} - t_{\text{request\_created}})$ in minutes | `RideRequests` & `RideParticipants` |
| **Driver Utilization Rate** | $\frac{\text{on\_trip\_minutes}}{\text{available\_minutes} + \text{en\_route\_minutes} + \text{on\_trip\_minutes}}$ | `DriverAvailability` + `Rides` |
| **Shared-Ride Matching Rate** | $\frac{\text{shared\_requests\_matched\_and\_consented}}{\text{total\_shared\_requests}}$ | `RideRequests` & `PoolingMatches` |
| **Average Passenger Travel Cost** | $\text{mean}(\text{fareSharePaise}) / 100$ (INR), segmented by solo vs pooled | `RideParticipants` |
| **Ride Cancellation Rate** | $\frac{\text{cancelled\_rides\_or\_accepted\_requests}}{\text{total\_accepted\_rides}}$, segmented by passenger vs driver | `Rides` & `RideRequests` |
| **Pickup Reliability** | $\frac{\text{rides\_boarded\_within\_estimated\_pickup\_window}}{\text{total\_assigned\_rides}}$ | `Rides` & `FareEstimates` |
| **Ride Completion Rate** | $\frac{\text{completed\_rides}}{\text{assigned\_rides}}$ | `Rides` |
| **Est. Unnecessary Vehicle Movement** | Deadhead km driven between unproductive repositioning hops (compared against baseline) | `DriverLocationUpdates` & `PositioningRecommendations` |

---

## Phase 6 Simulation Proxy Evaluation (Synthetic Scenario Harness Only)

Measured reproducibly via `npm --prefix server run simulate:positioning` (`seed=4206`, `server/scripts/simulate-positioning.ts` — `SIMULATED` synthetic scenarios only, **not** observed Bengaluru field outcomes):

- **`crowded_station_herding` (`18` drivers near Indiranagar, zone cap `4`):**
  - Baseline (`nearest_station_greedy`): `18` assigned, `14` over-allocated zone events, `maxZoneConcentrationShare = 1.0`, `5.66 km` deadhead, shortage proxy `168`.
  - Capacity-aware heuristic: `7` assigned + `11` stay-put, `0` over-allocated zone events, `maxZoneConcentrationShare = 0.286`, `18.9 km` deadhead (reflecting dispersion tradeoff away from crowded hub), shortage proxy `155.5`.
- **`unverified_zones_real_mode` (`dataMode=REAL`, seeded `candidate` zones):** Baseline assigned `18` (`14` over-allocations); heuristic fail-closed (`0` assigned, `18` stay-put).
- **`missing_forecast_fallback`:** Heuristic conservatively kept `24/24` drivers stay-put (`0 km` deadhead, `0` over-allocations).
- **Synthetic Snapshot & Scoring Latency (`15` iterations):** `100` drivers: `p50 = 2.04 ms`, `p95 = 3.02 ms`, `mean = 2.18 ms`; `1,000` drivers: `p50 = 15.47 ms`, `p95 = 33.96 ms`, `mean = 17.76 ms`.

---

## Phase 7 Micro-Pooling & Fare Allocation Simulation Proxy (Synthetic Only)

Measured reproducibly via `npm --prefix server run simulate:pooling` (`seed=4207`, `server/scripts/simulate-pooling.ts` — `SIMULATED` synthetic corridor waves and **fictional simulation tariffs only**, not real Bengaluru affordability or operational savings):

- **`compatible_corridor_wave` (`24` intents, `cap=3` seats):**
  - Baseline (`greedy_first_match`): `24/24` matched (`rate = 1.0`), `avgSolo = 6457p`, `avgShared = 3795p`, `0` hard constraint violations, `0` conservation failures.
  - Heuristic (`capacity_aware_multi_stop`): `20/24` matched (`rate = 0.833`) into `8` groups (`avgOccupancySeats = 3.0`, `avgExtraDetourMinutes = 0.75`, `maxExtraDetourMinutes = 2`, `avgSolo = 6366p`, `avgShared = 3097p`, `0` hard constraint violations, `0` conservation failures).
- **`conflicting_directions` (`16` intents):** Heuristic matched `13/16` (`avgOccupancySeats = 2.8`, `avgShared = 2795p`, `0` violations).
- **`strict_detour_caps` (`16` intents):** Heuristic matched `10/16` (`maxExtraDetourMinutes = 1`, `0` violations).
- **Boundary Fail-Closed Scenarios (`disjoint_departure_windows`, `missing_routing_fail_closed`, `zero_vehicle_capacity_fail_closed`):** `0` false matches, `0` violations.
- **Synthetic Matching Scale Benchmark (`5` iterations):** `100` intents `p50 = 21.07 ms` (`p95 = 44.89 ms`, `mean = 29.15 ms`, `95` matched); `1,000` intents `p50 = 236.95 ms` (`p95 = 267.07 ms`, `mean = 213.41 ms`, `985` matched).

---

## Phase 8 Ride Coordination & Offer Dispatch Simulation Proxy (Synthetic Only)

Measured reproducibly via `npm --prefix server run simulate:rides` (`seed=4208`, `server/scripts/simulate-rides.ts` — `SIMULATED` synthetic waves only, **not** measured Bengaluru wait-time savings or commercial earnings):

- `fareConservationVerified: true` across all waves (`0` double-lock violations across every scenario).
- **`corridor_mixed_wave` (`24` requests):**
  - `nearest_baseline`: `20/24` matched (`matchRate = 0.833`, `avgDeadheadMeters = 1656`, `avgSeatUtilization = 0.44`, `doubleLockViolations = 0`).
  - `weighted_phase8`: `20/24` matched (`matchRate = 0.833`, `avgDeadheadMeters = 1740`, `avgSeatUtilization = 0.467`, `doubleLockViolations = 0` — higher seat utilization without double-locking drivers).
- **`driver_scarcity_contention` (`40` requests):** `weighted_phase8` matched `9/40` (`0.225`, `avgDeadheadMeters = 1333`, `avgSeatUtilization = 0.489`, `doubleLockViolations = 0`).
- **Fail-Closed Gate Scenarios (`stale_pool_hold_fail_closed` `12`, `missing_route_fail_closed` `12`, `no_eligible_drivers_fail_closed` `10`):** `0` false matches, `0` violations.
- **Synthetic Dispatch Scale Benchmark (`5` iterations):** `100` drivers / `100` request wave `p50 = 15.24 ms` (`p95 = 19.22 ms`, `mean = 15.82 ms`); `1,000` drivers / `200` request wave `p50 = 1093.79 ms` (`p95 = 1233.95 ms`, `mean = 1122.66 ms`).

---

## Phase 9 Recurring Commute Scheduling Simulation Proxy (Synthetic Only)

Measured reproducibly via `npm --prefix server run simulate:commutes` (`seed=4209`, `server/scripts/simulate-commutes.ts` — `SIMULATED` synthetic waves only, **not** proof of real Bengaluru savings or demand materialization):

- `fareConservationVerified: true` and `duplicateEffects: 0` across all scenarios.
- **`office_college_compatible_wave` (`60` unique occurrences across `12` weekday templates):**
  - `same_station_baseline`: `60` compatible matches across `30` groups (`maxDetourMinutes = 0`, unconstrained greedy baseline), `60` handoffs.
  - `bounded_commute_engine`: `60` compatible matches across `20` feasible shared groups (`maxDetourMinutes = 3` respecting hard 10m caps, `60` handoffs, `0` duplicate effects).
- **`reverse_direction_and_disjoint_windows` (`20` unique occurrences):** `bounded_commute_engine` strictly blocked all `10` reverse `destination_to_station` legs (`expiredOrBlocked = 10`, `0` false reverse dispatches) and cleanly isolated disjoint time windows (`0` compatible matches).
- **`exceptions_paused_expired_and_crash_recovery` (`30` occurrences):** Handled paused/skip exclusions (`11` `skippedOrPaused`), expired/overlapping/revoked blocks (`15` `expiredOrBlocked`), and duplicate-worker crash-recovery retries (`14` unique handoffs, `0` duplicate effects, `maxDetourMinutes = 6`).
- **Synthetic Materialization & Matching Latency (`14`-day horizon, `5` iterations):**
  - `100` templates (`1,000` occurrences): `p50 = 43.5 ms`, `p95 = 97.84 ms`, `mean = 58.29 ms`.
  - `1,000` templates (`10,000` occurrences): `p50 = 292.66 ms`, `p95 = 802.18 ms`, `mean = 419.73 ms`.

## Phase 10 Disruption-Aware Simulation Metrics & Pilot Evaluation Hypotheses

- **Simulation Harness (`npm --prefix server run simulate:disruptions`, `seed=4210`):** Verifies feed fail-closed `disabled`/`unavailable` outcomes, SSRF URL blocking, canonical 16-station Purple Line reachability (`BYPH–KRAM` closure disconnects eastern stations while preserving western uncertainty beyond `IDN`), `<= 8` bounded alternative recommendations on `WHTM` closure with `zero_disruption_surcharge`, and `15.89–30.35 ms` local scenario evaluation runtime.
- **Pilot Hypotheses (Requires Field Evidence, Not Claimed Outcome):** Evaluating during future Phase 15 pilot whether review-only adjacent-station alternatives reduce commuter stranded delays and driver wasted deadheading without inducing herding at secondary pickup bays; all Phase 10 metrics publish into `phase10-to-phase11/v1` partitioned strictly between `SIMULATED` and `REAL`.

---

## Phase 11 Analytics Metric Dictionary & Golden Verification (`analytics-metrics/v1.0.0`)

- **Authoritative Versioned Registry:** Implemented across `METRIC_DEFINITIONS` (`AnalyticsMetricDefinitionVersions`), explicit half-open UTC/IST daily boundaries, weighted numerator/denominator storage (`AnalyticsRollups`), `k >= 5` complementary suppression, and forward-only `DriverAvailabilityIntervals` (never backfilling missing pre-Phase 11 intervals).
- **Golden Fixture & Scale Verification (`npm --prefix server run simulate:analytics`, `seed=4211` — Synthetic Harness Only):**
  - `60`-minute covered online fixture (`15m` repositioning + `20m` occupied with 2 pooled riders + `25m` idle): verified exact non-overlapping union (`coveredOnlineSeconds: 3600`, `occupiedSeconds: 1200`, `idleSeconds: 1500`, `utilizationRate: 0.3333`, `idleShare: 0.4167`) and single-count integer-paise conservation (`3334 + 3334 + 3333 = 10001` paise).
  - IST midnight split: `23:50–00:10 IST` cleanly partitioned `[600s, 600s]`.
  - Forecast evaluation anti-leakage: excluded future-issued row (`excludedContaminatedCount: 1`), `MAE = 2`, `RMSE = 2`, `WAPE = 0.25` in synthetic harness (`REAL` mode accuracy explicitly `unavailable` due to `0` real `StationDemandObservations`).
  - Pure reducer benchmark (`5` iterations): `100` drivers / `2,000` events -> `p50 = 2.83 ms` (`p95 = 4.42 ms`); `1,000` drivers / `20,000` events -> `p50 = 29.47 ms` (`p95 = 35.72 ms`).
- **Baseline Period Comparison Guardrails:** `computeBaselineComparison` permits comparisons only for matched `(metricVersion, dataMode, granularity)` and reports `relativeChangePct: null` whenever baseline value equals `0`.


## Phase 12 local safety preview

Track unavailable previews, revocation lag, unauthorized disclosures, duplicate drill effects and unknown outcomes separately. Only aggregate privacy-safe counts. Do not treat a recorded event or simulated delivery as response, provider delivery, harm prevention or a readiness signal.

See the [design](TRUST_SAFETY_DESIGN.md) and [verification report](PHASE_12_IMPLEMENTATION.md).
