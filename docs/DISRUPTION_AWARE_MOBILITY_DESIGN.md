# MetroPulse Phase 10 — Disruption-Aware Mobility Architecture & Design

## 1. Purpose & Product Guardrails
Phase 10 connects BMRCL service disruption awareness across the Indiranagar–Whitefield Purple Line pilot corridor into forecasting (Phase 5), driver positioning (Phase 6), micro-pooling (Phase 7), real-time ride coordination (Phase 8), and recurring commute scheduling (Phase 9).

MetroPulse maintains five strict safety boundaries:
1. **No Fake Normal Status:** When authorized live BMRCL alert feeds are unavailable, disabled, or failing, the corridor status explicitly reports `unknown` — never "trains running normally".
2. **Mode Isolation (`REAL` vs `SIMULATED`):** Read-only reviewed official informational notices (`dataMode: "REAL"`, `verificationStatus: "reviewed_advisory"`) remain isolated from synthetic `SIMULATED` disruption scenarios (`dataMode: "SIMULATED"`).
3. **Fail-Closed Operational Gate (`DISRUPTIONS_ALLOW_REAL_OPERATIONAL=false`):** Because all 16 corridor pickup zones remain `candidate` (`capacity: null`) and no live authorized BMRCL alert stream is active, real operational disruption alternatives remain disabled.
4. **Boarded Ride Safety Invariant:** Active `in_progress` rides with boarded participants NEVER auto-stop, auto-reroute, auto-cancel, or auto-unboard on disruption events; they receive scoped informational alerts (`disruption.journey.affected`) only.
5. **No Disruption Surcharges & Review-Only Confirmation:** Ranked alternatives reuse Phase 7 baseline fare policies (`zero_disruption_surcharge`), enforce hard exclusions before scoring, cap lists at `<= 8`, and invalidate selections (`409 DISRUPTION_ASSESSMENT_STALE`) if active disruptions change before confirmation.

## 2. Transit Source Investigation & Provider Architecture
- **Static Schedules (`Vonter/bmrcl-gtfs`, ODbL-1.0, `feedVersion=20261205`):** Covers timetable & station geometry only; contains zero service alerts.
- **BMRCL / IUDX Alert Channels:** Official operational disruptions appear on `english.bmrc.co.in` press notices or restricted IUDX AAA feeds. No open unauthenticated GTFS-RT alert endpoint exists.
- **`DisruptionProvider` Adapters (`server/src/modules/disruptions/disruptionProviders.ts`):**
  1. `AuthorizedFeedAdapter` (strict HTTPS allowlist `DISRUPTIONS_FEED_ALLOWED_HOSTS`, private IP SSRF block, 3s timeout, `128 KiB` response limit, Zod validation, `sanitizePlainText`, disabled by default).
  2. `ManualReviewedNoticeAdapter` (administrator-submitted notices referencing BMRCL press advisories with HTTPS allowlist validation and no automated remote scraping).
  3. `DeterministicSimulationProvider` (4 reproducible Purple Line scenarios strictly tagged `SIMULATED`).
  4. `UnavailableProvider` (fail-closed `unavailable` state yielding `unknown`).

## 3. Canonical Corridor Graph & Alternative Ranking
- `corridorGraph.service.ts` models all 16 ordered Purple Line stations (`corridorOrder: 1..16`), explicitly preserving western continuation uncertainty beyond Indiranagar (`IDN`, `isLineTerminus: false`) vs the eastern terminal at Whitefield (`WHTM`, `isLineTerminus: true`).
- `alternativeEngine.service.ts` filters out closed stations, restricted pickup zones, rejected/deactivated bays, and non-`field_verified` real bays BEFORE scoring, explicitly distinguishing `route_estimate` (SyntheticCorridor) vs `straight_line_fallback`, keeping `waitEstimateAvailable: false`, and marking reverse `destination_to_station` legs `planning_only` (`422`).

## 4. Standalone-Safe Concurrency & Cross-Phase Integrations
- **Models (`server/src/models/`):** `DisruptionPolicyVersion`, `DisruptionSource`, `ServiceDisruption`, `DisruptionRevision`, `DisruptionAssessment`, `DisruptionAlternative`, `DisruptionJobLease`, `DisruptionDelivery`, `DisruptionIdempotencyRecord`.
- **Resurrection & Conflict Guard:** `dedupKey` & `(dataMode, sourceKey, upstreamEventId)` prevent duplicate entries; late upstream updates cannot silently reactivate `resolved`, `withdrawn`, or `superseded` incidents (`resurrection_blocked`); contradictory notices set `conflictFlag: true` and block publication (`409 DISRUPTION_CONFLICT_UNRESOLVED`).
- **Phases 5–9 Hooks:**
  - **Phase 5:** Sets `disruption_flag` & `disruptionContext` per station at `originUtc` without leaking future disruptions or modifying `.joblib` artifacts / `StationDemandObservations` `REAL`.
  - **Phase 6:** Excludes disrupted zones from positioning candidates (`excludedReasons.disruptedZoneOrStation`) and clears driver `cooldownUntilUtc` on affected cancellation.
  - **Phase 7:** Supersedes incompatible `pending_consent` proposals and releases `PoolingCapacityHold` + `PoolingCapacityPool` seats; blocks new intents at restricted zones (`409 DISRUPTION_PICKUP_BLOCKED`).
  - **Phase 8:** Expires pending offers on blocked zones without affecting boarded `in_progress` rides.
  - **Phase 9:** Consumes `phase9-to-phase10/v1`, resets pre-handoff `CommuteOccurrence` consent (`DISRUPTION_RE_REVIEW_REQUIRED`), and preserves `destination_to_station` planning-only locks.
  - **Phase 11 Handoff:** `GET /api/v1/disruptions/phase11-contract` (`phase10-to-phase11/v1`).
