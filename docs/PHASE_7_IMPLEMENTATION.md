# MetroPulse — Phase 7 Implementation Summary

**Phase:** 7 — Micro-Pooling and Fare Allocation  
**Branch:** `phase-7/micro-pooling-fare-allocation`  
**Status:** Development/Demo Complete (`SIMULATED` Operational Mode Active; `POOLING_ALLOW_REAL_OPERATIONAL=false` Fail-Closed Pending Regulatory Shared-Carriage Verification, Authorized Road Routing, Approved Real Fare Policy & Phase 6 Real Positioning)

---

## 1. Phase 6 Prerequisite & Security Gate Verification
- Verified clean Phase 6 tip `5b8255d` (`phase-6/intelligent-driver-positioning`) and intact `metropulse_dev` counts (`16` `MetroStations`, `16` `PickupZones` all `candidate` with `capacity: null`, `0` real `StationDemandObservations`, `48` `SIMULATED` `DemandForecasts`).
- Confirmed fail-closed defaults (`POSITIONING_ALLOW_REAL_OPERATIONAL=false`, `POOLING_ALLOW_REAL_OPERATIONAL=false`, `ML_MODE=simulation`, external Atlas/Supabase/SMTP/GitHub remote unconfigured in isolated local dev).
- Re-verified Phase 6 test baselines cleanly (`server` `22/22`, `client` `13/13`, `ml-service` `7/7`) and checked production dependency audits (`server` `3` advisories including `zod` high and `mongodb` SRV/timeoutMS advisories via `mongoose@8.x`; `client` `6` advisories; zero forced breaking upgrades).

---

## 2. Consent-Based Intents, Routing Provenance & Compatibility Engine
- **Passenger Planning Intents ([PoolingIntent.model.ts](../server/src/models/PoolingIntent.model.ts)):** Server-owned intents requiring active account, explicit `sharingOptIn`, Bengaluru corridor bounds, pilot station + eligible pickup zone validation, integer `partySize` (`1..3`), departure window flexibility (`departureFlexMinutes`), detour tolerances (`maxExtraDetourMinutes`, `maxExtraDetourMeters`), idempotency keys (`PoolingIdempotencyRecord`), and automatic invalidation of stale quotes requiring re-consent upon material edit (`intentVersion` bump). Private destination `[lng, lat]` coordinates are redacted from logs (`logger.ts`) and never exposed to co-riders, drivers, or operators.
- **Typed Routing Provider Abstraction ([routing.service.ts](../server/src/modules/pooling/routing.service.ts)):** `SyntheticCorridorRoutingProvider` (`synthetic-corridor-circuity-v1`, `1.32x` straight-line circuity at `18 km/h` plus `45s` stop dwell, strictly `SIMULATED`) paired with fail-closed `DisabledRoutingProvider`. Every estimate carries provenance and explicit non-navigation disclaimers; missing routing fails closed without synthetic `REAL` matches.
- **Bounded Explainable Compatibility Heuristic ([compatibilityEngine.service.ts](../server/src/modules/pooling/compatibilityEngine.service.ts)):** Evaluates indexed zone candidates up to `3` parties (`<= vehicleCapacity` on every segment across up to `3!` drop-off permutations), enforcing hard preconditions (same corridor/zone, overlapping departure flexibility, bearing/route alignment, per-rider absolute detour duration/distance limits, non-negative solo affordability sanity) and weighted scoring (`0..100` normalized across route overlap, detour efficiency, time alignment, direction alignment, and seat utilization), plus explicit `noMatchReasons` on rejection.

---

## 3. Integer Paise Fare Allocation, Mutual Consent & Concurrency Control
- **Exact Paise Conservation ([fareEngine.service.ts](../server/src/modules/pooling/fareEngine.service.ts)):** Computes versioned INR integer-paise totals (`FarePolicyVersion`) using fictional simulation defaults (`3000p` base + `1500p/km` above `1.5 km`) via bigint rational math (`segment_seat_proportional` default, `equal_party_split` alternate) with deterministic largest-remainder residual allocation ensuring `sum(participantSharesPaise) === totalGroupPaise`, paired with solo baseline estimates and transparent zero/negative-savings flags (`savingsAvailable`).
- **Mutual All-Party Consent & Capacity Holds ([poolingCoordination.service.ts](../server/src/modules/pooling/poolingCoordination.service.ts)):** Supports `quoteVersion`-pinned all-party consent (`pending_consent -> ready_for_phase8_handoff`), standalone-MongoDB atomic compare-and-set on `PoolingCapacityPool`, partial unique multikey intent index (`{ intentIds: 1 }` where `{ active: true }`) on `PoolingCapacityHold`, compensating rollback on conflict, account-suspension cleanup hook (`invalidatePassengerPoolingOnAccountSuspension`), and deterministic reconciliation (`expireStalePoolingStates`).

---

## 4. Role APIs, Scoped Socket.IO, Dashboards & Phase 8 Handoff
- **REST & OpenAPI Routes:** Added `/api/v1/pooling/*`, `GET /api/v1/drivers/me/pooling-context`, `GET /api/v1/operators/:id/pooling/overview`, `GET/PATCH /api/v1/admin/pooling/*`, and `GET /api/v1/pooling/phase8-contract`.
- **Scoped Socket Events ([sockets/index.ts](../server/src/sockets/index.ts)):** Emits sanitized ID/state events (`pooling.intent.updated`, `pooling.proposal.updated`, `pooling.quote.expired`, `pooling.capacity.invalidated`) exclusively to participant user rooms (`user:${userId}`), never leaking coordinates or peer PII.
- **Frontend UI (`client/`):** Implemented [PassengerPoolingPage.tsx](../client/src/pages/passenger/PassengerPoolingPage.tsx) (`/passenger/rides`), [AdminPoolingPage.tsx](../client/src/pages/admin/AdminPoolingPage.tsx) (`/admin/pooling`), plus aggregate context cards on [DriverPositioningPage.tsx](../client/src/pages/driver/DriverPositioningPage.tsx) and [OperatorPages.tsx](../client/src/pages/operator/OperatorPages.tsx).

---

## 5. Regulatory Release Blockers & Phase 8 Next Steps
- **Real Operational Activation Remains Blocked By:** Verified Karnataka/Bengaluru shared auto/shuttle commercial carriage authorization, approved production road-routing provider credentials, field-verified zone capacities (`Phase 6`), regulated tariff policy sign-off, and `POOLING_ALLOW_REAL_OPERATIONAL=true`.
- **Phase 8 Boundary:** Mutual planning commitments (`ready_for_phase8_handoff`) expose sanitized zone/seat/route summaries via `/api/v1/pooling/phase8-contract` without creating fake trips, driver dispatch, OTP pickup flows, payments, or driver earnings.
