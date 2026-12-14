# MetroPulse Phase 11 — Analytics Architecture & Metric Design (`ANALYTICS_DESIGN.md`)

## 1. Design Principles & Safety Boundaries
- **Descriptive Intelligence Only:** Phase 11 transforms existing demand forecasts, forward availability intervals, positioning commitments, pooling proposals/quotes, rides, recurring commutes, and disruption records into explainable KPIs. Analytics never enables `REAL` commercial dispatch, processes payments/payouts, asserts real Bengaluru earnings, or ranks drivers punitively.
- **Mode & Provenance Separation:** Every aggregation, rollup canonical key, cache entry, and CSV export enforces explicit `dataMode` isolation (`SIMULATED` vs `REAL`) paired with provenance tags (`SIMULATED`, `ESTIMATED`, `LIVE`, `HISTORICAL`, `SCHEDULED`). Unknown or uncollected denominators return `null` (`status: "unavailable"`), never coerced to `0`.
- **Windowing & Midnight Semantics:** Storage uses UTC (`[windowStartUtc, windowEndUtc)` half-open intervals); presentation & daily buckets use `Asia/Kolkata` (`YYYY-MM-DD`, capped at `ANALYTICS_MAX_QUERY_DAYS=90`), kept distinct from the `04:00 IST` transit service-day rollover.

## 2. Canonical Source-to-Metric Matrix (`analytics-metrics/v1.0.0`)

| Metric ID | Source Models & Transitions | Formula & Unit | Missing-Data / Attribution Rule |
| :--- | :--- | :--- | :--- |
| `driver_covered_online_seconds` | `DriverAvailabilityIntervals` (`startedAtUtc`, `endedAtUtc`, `expiresAtUtc`, `operatorId`) | `sum(union(online intervals clipped to [start, end)))` (`seconds`) | Open intervals clamp at `expiresAtUtc`; pre-Phase 11 gap reports `unavailable` |
| `driver_idle_seconds` / `driver_idle_share` | `DriverAvailabilityIntervals`, `Rides`, `RideParticipants` | `covered_online - occupied - repositioning`; share `/ covered_online` (`seconds`, `ratio`) | Mutually exclusive intervals; `null` when `covered_online_seconds === 0` |
| `driver_occupied_seconds` / `driver_utilization_rate` | `Rides` (`startedAtUtc`/`completedAtUtc`), `RideParticipants` (`boardedAtUtc`/`droppedOffAtUtc`) | Union of intervals with `>= 1` boarded party (never summed twice per pooled rider) (`seconds`, `ratio`) | Negative pairs excluded into `AnalyticsDataQualityIssues` |
| `completed_ride_estimated_fare_total_paise` | `Rides` (`status === 'completed'`, `totalEstimatedFarePaise`, `farePolicyVersionTag`) | Counted once per unique `rideId` (`paise`, INR) | Never adds group total + shares; incomplete quotes tracked separately; `realMoneySettledStatus: "unavailable"` |
| `estimated_fare_per_covered_online_hour_paise` | `Rides` + `DriverAvailabilityIntervals` | `round((completed_fare_paise * 3600) / covered_online_seconds)` (`paise_per_hour`) | `null` when `covered_online_seconds === 0`; gross estimate only |
| `ride_completion_rate` / `ride_cancellation_rate` | `Rides`, `RideRequests` | `completed / mature_terminal_rides`; cancelled mature requests / mature requests (`ratio`) | Excludes active/unsettled open cohorts to prevent right-censoring |
| `passenger_pickup_wait_median_seconds` / `p90` | `RideParticipants` (`boardedAtUtc - confirmedAtUtc`) | Exact median & `p90` over positive pairs (`seconds`) | Historical wait only; `waitEstimateAvailable` remains `false` for ops predictions |
| `pooling_accepted_match_rate` / `pooled_ride_share` / `estimated_pooling_savings_total_paise` | `PoolingIntents`, `Rides`, `RideParticipants` (`soloComparablePaise - estimatedFarePaise`) | Deduplicated per unique `intentId` / `rideId` (`ratio`, `paise`) | Preserves negative differences; `null` if no valid comparable pairs |
| `positioning_acceptance_rate` | `PositioningRecommendations`, `PositioningCommitments` | `accepted / non_superseded_issued` (`ratio`) | `null` when `issued === 0`; deadhead uses synthetic/geodesic disclosure |
| `forecast_mae` / `rmse` / `signedBias` / `wape` | `DemandForecasts` paired to `StationDemandObservations` | Evaluated strictly per matching `(stationCode, horizonMinutes, dataMode)` where `computedAtUtc <= targetWindowEndUtc` | Excludes future leakage & null observations; `REAL` reports `unavailable` with `0` real obs |
| `commute_fulfillment_rate` | `CommuteOccurrences` (`direction === 'station_to_destination'`) | `fulfilled / mature_dispatch_eligible` (`ratio`) | Reverse `destination_to_station` `planning_only` cohort kept strictly separate |
| `disruption_unique_incidents` | `ServiceDisruptions`, `DisruptionAssessments`, `DisruptionDeliveries` | Distinct `disruptionCode` per `dataMode` (`count`) | Preserves `REAL` live feed `unknown` caveat; zero disruption surcharges |

## 3. Standalone-MongoDB Rollup & Privacy Model
- **Forward Telemetry Without Backfill:** `availabilityTelemetry.service.ts` records `DriverAvailabilityIntervals` on authoritative transitions (online, status change, heartbeat, timeout expiry, offline, suspension/revocation) preserving historical `operatorId` without backfilling fake pre-Phase 11 shifts.
- **Privacy & Suppression (`ANALYTICS_K_ANONYMITY_MIN=5`):** Operator fleet/station breakdowns enforce `k >= 5` plus **complementary suppression** (when 1 non-zero bucket falls below `k`, the next-smallest bucket is also suppressed to block subgroup differencing). Past independent driver rides are never attributed to a newly joined operator.
- **Formula-Safe Exports:** Direct authenticated CSV exports escape leading `=`, `+`, `-`, `@`, `\t`, and `\r` characters with `'`, cap rows (`<= 500`), include `X-Content-Type-Options: nosniff`, and write metadata-only `AuditLogs`.
- **Lease-Fenced Reconciliation:** `AnalyticsJobLease` (`180s` lease, `120s` interval, `25` dirty buckets/batch) guards atomic `AnalyticsRollups` replacement with dry-run defaults (`POST /api/v1/admin/analytics/reconcile`).
