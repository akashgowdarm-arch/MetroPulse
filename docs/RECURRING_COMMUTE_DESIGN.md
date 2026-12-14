# MetroPulse — Recurring Commute Scheduling Design (Phase 9)

**Status:** Development / Demo Complete (`SIMULATED` Only — Real Activation Locked)  
**Pilot Corridor:** Indiranagar (`INDN`) ↔ Whitefield (Kadugodi) (`WHTF`) — Namma Metro Purple Line  
**Branch:** `phase-9/recurring-commute-scheduling` (from Phase 8 tip `15844ff`)

---

## 1. Operational Boundaries & Honesty Principles

- **Fail-Closed `REAL` Gate (`COMMUTES_ALLOW_REAL_OPERATIONAL=false`):** Server policy evaluates `evaluateRealCommuteGate()` across upstream Phase 6/7/8 blockers, `COMMUTES_ALLOW_REAL_OPERATIONAL`, `CommutePolicyVersion.allowRealOperationalCommutes`, and field-verified pickup zone availability (`0` verified zones in `metropulse_dev`).
- **Direction Honesty (`station_to_destination` vs `destination_to_station`):** Because Phase 7 `PoolingIntent` and Phase 8 `RideRequest`/`PickupZone` contracts model pickup at station bays (`station_to_destination`), reverse `destination_to_station` feeder templates are persisted as explicit **`planning_only`** (`dispatchSupported: false`), displaying schedule dates and route estimates while strictly blocking pooling/dispatch (`422 REVERSE_DIRECTION_DISPATCH_UNSUPPORTED`).
- **Four Distinct Planning Stages (Never Auto-Booked Days Ahead):**
  1. `ScheduledCommute`: Commuter preferences & validity dates (`<= 90d`).
  2. `CommuteOccurrence`: Concrete dated intention inside a bounded `14d` rolling horizon (`<= 30d`).
  3. `review_available -> consented`: Fresh per-occurrence fare/route check (`quoteHash` + `version` CAS) inside lead windows; general schedule creation is **never** permission to charge or dispatch.
  4. `handoff_pending -> handed_off -> fulfilled`: Only verified Phase 8 completion derives `fulfilled` — never elapsed wall time.

---

## 2. Recurrence, Timezone & Calendar Semantics (`commuteTime.ts`)

```mermaid
flowchart LR
    TPL["ScheduledCommute (Asia/Kolkata, weekdays, 90d max)"] -->|"Bounded 14d materializer + CommuteException check"| OCC["CommuteOccurrence (unique template:leg:localDate)"]
    OCC -->|"Inside 45m match lead"| REV["review_available (solo/shared quoteHash, TTL 30m)"]
    REV -->|"Explicit per-occurrence consent + 20m dispatch lead"| CON["consented -> handoff_pending"]
    CON -->|"Reuse Phase 7 PoolingIntent/Proposal or Phase 8 RideRequest"| HAND["handed_off (linked via sourceCommuteOccurrenceId)"]
    HAND -->|"Phase 8 Ride COMPLETED"| FUL["fulfilled"]
    OCC -.->|"Skip date / Template pause"| SKIP["skipped / cancelled (never cancels live Ride)"]
```

- **Strict Calendar & `Asia/Kolkata` Conversion:** Rejects nonexistent dates (e.g., `2026-02-29` non-leap year, `2026-04-31`) and nonexistent/ambiguous DST wall times (`zonedWallClockToUtc` rejects DST spring-forward/fall-back ambiguity cleanly without silent time shifting).
- **Separate Transit Service Day (`serviceDateIst`):** Early morning journeys (`00:00–03:59 IST`, e.g., Sunday-to-Monday `2026-12-07 00:15 IST` -> `2026-12-06T18:45:00.000Z`) retain the user's true calendar `localDate` (`2026-12-07`) while recording the BMRCL `04:00 IST` transit rollover date in `serviceDateIst` (`2026-12-06`).
- **"This Date Only" vs "This & Future Dates":** Single-date skips and overrides write `CommuteException` (`{ scheduledCommuteId, localDate, legLabel }` unique); series edits bump `ScheduledCommute.templateVersion` and refresh only unconsented future occurrences (`planned` / `review_available`), leaving consented/handed-off trips and `hasDateOverride` exceptions untouched.

---

## 3. Scheduler Recovery, Crash Safety & K-Anonymity Demand Signals

- **Lease-Protected Bounded Tick (`runCommuteSchedulerTick`):** Acquires singleton `CommuteJobLease` (`commute_scheduler_tick`), enforces `workerBatchSize` (`25`), processes incremental 14d materialization, overdue expirations, deduplicated in-app `Notification` reminders (`eventKey: commute-rem:...` partial unique per user — no destination pins or boarding codes), quote reviews, and consented dispatches. Disabled by default in `NODE_ENV=test` unless invoked with an explicit test clock.
- **Standalone-MongoDB Crash Recovery (`handoffOccurrenceToRide`):** Before creating a downstream `RideRequest`, checks `RideRequestModel.findOne({ "participants.sourceCommuteOccurrenceId": occ._id })` and links back to `occ.rideRequestId` if a previous worker crashed between downstream write and link update. Combined with partial unique `{ rideRequestId: 1, passengerUserId: 1 }` on `CommuteOccurrences` and `{ "participants.sourceCommuteOccurrenceId": 1 }` on `RideRequests`, one occurrence can belong to at most one dispatch request cleanly (even when 2 commuters share one pooled `RideRequest`).
- **Privacy-Safe Forecast Signal (`getScheduledCommuteDemandSignal`):** Suppresses granular counts when a 30-min bucket cohort contains fewer than 2 unique occurrences (`low_cohort_suppressed`), keeps `waitEstimateAvailable: false`, and never writes scheduled intents to `StationDemandObservations`.
- **Phase 10 Integration Contract (`GET /api/v1/commutes/phase10-contract`, `phase9-to-phase10/v1`):** Exposes upcoming occurrences (`stationCode`, `pickupZoneCode`, `direction`, `desiredDepartureUtc`, `status`, `dataMode`) requiring explicit re-review before disruption re-routing or cancellation.
