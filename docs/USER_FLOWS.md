# MetroPulse — Core User Flows

## 1. Passenger Ride Lifecycle

```mermaid
stateDiagram-v2
    [*] --> StationSelected : Select Metro Station & Destination
    StationSelected --> FareEstimated : View Solo vs Shared Estimate & Wait Time
    FareEstimated --> RequestOpen : Submit RideRequest
    RequestOpen --> PoolingReview : Compatible Shared Match Found
    PoolingReview --> RequestOpen : Consent Declined / Expired
    PoolingReview --> DriverMatching : All Passengers Consented
    RequestOpen --> DriverMatching : Solo Request Dispatched
    DriverMatching --> Cancelled : Passenger Cancels / Timeout
    DriverMatching --> DriverAssigned : Driver Accepts Ride
    DriverAssigned --> DriverArriving : Driver Approaches Pickup Zone
    DriverArriving --> InProgress : Pickup Confirmed (PIN/OTP)
    InProgress --> Completed : Drop-off Reached
    DriverAssigned --> Cancelled : Authorized Cancellation
    Completed --> Reviewed : Rating / Safety Feedback Submitted
    Reviewed --> [*]
    Cancelled --> [*]
```

## 2. Driver Shift & Positioning Flow

1. Driver authenticates and confirms verified vehicle & active seat count.
2. Driver toggles availability (`available`) and optionally enables **Low-Network Mode**.
3. Platform displays nearest station demand forecast (explicitly tagged `scheduled` / `estimated` / `simulated`) and optional positioning recommendation with pickup gate and confidence.
4. Driver accepts or dismisses positioning guidance; if accepted, status transitions to `en_route_station` and reserves supply capacity.
5. Upon receiving a solo or compatible pooled `RideRequest`, driver reviews pickup zone, destination direction, and estimated fare before accepting.

## 3. Mobility Operator Flow

1. Operator logs into fleet console.
2. Monitors corridor-wide station demand-supply gaps (e.g., Indiranagar, KR Puram, Hoodi, Pattandur Agrahara, Whitefield).
3. Reviews active fleet vehicles, shuttle capacity, and driver utilization metrics.
4. Coordinates shift allocations for scheduled IT park / campus feeder waves.

## 4. Administrator Flow

1. Administrator logs into internal console (accounts provisioned securely, never via public registration).
2. Reviews pending `VerificationDocuments` via private signed links and approves/rejects driver/vehicle KYC.
3. Manages `MetroStations`, `PickupZones`, and `ServiceDisruptions`.
4. Audits `SafetyReports`, `SupportTickets`, and immutable `AuditLogs`.

## 5. Implemented Phase 3 UI Entry & Onboarding Journeys

- **Public -> Auth:** `/` -> `/register?role=passenger|driver|operator` or `/login` -> role-aware redirect (`/passenger`, `/driver`, `/operator`, `/admin`). Cross-role deep links redirect to `/forbidden`; expired/revoked sessions redirect to `/session-expired`.
- **Driver Onboarding UI:** `/driver` (checklist) -> `/driver/profile` (masked licence & stations) -> `/driver/vehicles` (register vehicle) -> `/driver/verification` (private JPEG/PNG/PDF upload + signed preview + submit `under_review`).
- **Operator Onboarding UI:** `/operator` -> `/operator/organizations` -> `/operator/verification` -> `/operator/members` (invitations gated until `approved`, invitee accept/decline, cross-org isolation).
- **Administrator Review UI:** `/admin` -> `/admin/drivers|vehicles|operators` (signed private doc preview + approve/reject with required reason) -> `/admin/users` (suspend/restore/revoke sessions) -> `/admin/audit-logs`.

## 6. Implemented Phase 4 Metro & Geospatial Journeys

- **Passenger Station Discovery & Nearby Lookup (`/passenger/stations`):** Browse all 16 verified Purple Line stations ordered 1..16 (List Mode default; Map Mode optional Leaflet schematic view), search aliases (`KR Puram`, `Nallurhalli`, Kannada script), opt into browser `"Use My Location"` (`$geoNear` with out-of-corridor / denied-permission handling and straight-line distance disclaimer), switch eastbound/westbound directions, inspect `SCHEDULED`/`ESTIMATED`/`SIMULATED` arrival provenance, and view reviewed/candidate pickup zones.
- **Driver Corridor Station Preferences (`/driver/profile` & `/driver/demand`):** Drivers select verified Purple Line stations (`canonicalName` / `stationCode`) and inspect station schedule windows & pickup-zone bays while automated ML demand/positioning remains locked until Phases 5–6.
- **Operator Corridor Reference (`/operator/fleet` & `/operator/analytics`):** Operators view the 16 pilot corridor stations and field-verified pickup-zone counts without fabricated shuttle telemetry.
- **Administrator Metro Governance (`/admin/metro`):** Admins inspect data source status/imports, approve/review corridor stations, create pickup zones, promote candidates to `field_verified`, and soft-deactivate zones with confirmation modal + mandatory `reviewReason`.

## 7. Implemented Phase 5 Demand Forecasting Journeys

- **Driver Demand Intelligence (`/driver/demand`):** Drivers view conspicuous `SIMULATED` banner warnings, switch cumulative horizons (`5`, `15`, `30` min), toggle between Low-Data List View and Leaflet Corridor Map Overlay (with station demand markers + legend), inspect Recharts cumulative horizon charts with calibrated lower/upper uncertainty bounds and model explanation drivers, or see honest unavailable/stale messages on ML degradation. Automated positioning/dispatch stays locked pending Phase 6.
- **Passenger & Operator Demand Context:** `/passenger/stations` displays non-binding aggregate 15-min demand category context alongside schedule arrivals without fake waiting times or ride pricing. `/operator/fleet` shows bounded corridor demand outlooks across stations while keeping vehicle allocation deferred.
- **Admin ML Oversight (`/admin/forecast`):** Administrators inspect FastAPI readiness, active/validated model evaluation metrics (`MAE`, `RMSE`, `WAPE`, `Bias`, empirical 80% coverage), observation partition counts (`0` real vs simulated rows), safe registry sync, and activation/rollback controls with a hard block on promoting `SIMULATED` artifacts to `REAL` operation.

## 8. Implemented Phase 6 Driver Positioning Journeys

- **Driver Eligibility, Availability & Opt-In Location (`/driver/positioning`):** Drivers inspect a 6-point server-evaluated Readiness Checklist (pending drivers are cleanly blocked from going online). Approved active drivers declare seat capacity (`<= seatingCapacity`), switch between `available`, `temporarily_unavailable`, and `offline`, grant explicit location consent, use browser GPS or Low-Data Manual Station Fallback, or wipe stored location & revoke consent immediately via `Delete Location & Consent`.
- **Explainable Voluntary Recommendations & Commitment Lifecycle:** Drivers inspect ranked corridor pickup zones (List Mode default; Map & Supply view optional) showing separate forecasted ride requests vs present/incoming vehicle seats, straight-line geodesic distance, stay-put advisories when hubs are balanced/full, and explicit unavailable wait-time notices. Drivers may voluntarily Accept (`repositioning` with `ZoneAllocationCounters` headroom reservation), Decline, Report Arrival, or Cancel under an 8-minute anti-churn cooldown.
- **Operator Org-Scoped Readiness (`/operator/fleet`) & Admin Policy Governance (`/admin/positioning`):** Approved operators inspect aggregated org vehicle/seat readiness and incoming station counts without driver GPS leakage; admins review zone readiness blockers, supply snapshots, and audit-logged immutable positioning policy updates (`ConfirmDialog` + required reason). Passengers continue seeing zero individual driver locations.

## 9. Implemented Phase 7 Micro-Pooling & Fare Allocation Journeys

- **Passenger Planning Intent & Quote Consent (`/passenger/rides`):** Authenticated passengers view clear `SIMULATED` and non-booking disclaimers, choose a Purple Line metro station + pickup bay, enter party size, departure flexibility, max detour bounds, coarse destination landmark cluster (never residential addresses), and explicit sharing opt-in. After creating an intent and running match discovery, each rider compares **Solo vs Shared** fictional integer-paise totals, sanitized drop-off order, extra detour time/distance, and co-rider consent count before voluntarily accepting, declining, or cancelling.
- **Material Change Re-Consent & Cancellation:** Modifying detour/time limits bumps `intentVersion` and invalidates prior proposals; cancelling an open/committed plan immediately releases `PoolingCapacityHold` and decrements `PoolingCapacityPool` seats.
- **Driver, Operator & Admin Contexts:** Approved drivers (`/driver/positioning`) and verified operators (`/operator/fleet`) inspect strictly aggregate zone planning seat/fare counts (zero peer coordinates/identities and explicit disabled-earnings notices); admins (`/admin/pooling`) monitor real-mode release blockers, run stale hold reconciliation, and tune simulation tariffs/thresholds behind `ConfirmDialog` + audit reason.

## 10. Implemented Phase 8 Real-Time Ride Coordination Journeys

- **Passenger Individual & Pooled Dispatch (`/passenger/rides` & `/passenger/notifications`):**
  1. Passengers switch seamlessly across three workspace tabs: **Micro-Pooling Planner**, **Individual Simulated Ride**, and **Active Ride & Chat**.
  2. For individual trips, passengers review server-computed synthetic routing distance/duration, estimated fictional fare, and expiry before clicking **Confirm Simulated Dispatch**.
  3. For mutually consented pooled proposals (`ready_for_phase8_handoff`), passengers click **Convert to Dispatch Handoff** and confirm all-party dispatch (`dispatchConsentAccepted`), transferring the Phase 7 seat hold atomically without duplicate creation.
  4. Once a verified driver accepts, the passenger receives real-time Socket/Notification updates, views masked driver vehicle metadata, reveals a private **6-digit Boarding Code**, chats 1-on-1 with their driver (isolated from co-riders), and tracks ordered stop completion or pre-board cancellation.
- **Driver Coordination Cockpit (`/driver/positioning`):** Verified online drivers see incoming targeted `DriverOffer` countdown cards with transparent scoring factors, station/zone origin, passenger count, and vehicle fit, and execute **Accept / Decline**, **Mark En Route**, **Arrive at Bay**, **Verify 6-Digit Boarding Code / No-Show**, **Start Trip**, **Complete Drop-Off**, and **Complete Ride** with atomic CAS protections and private per-party chat tabs.
- **Operator & Admin Oversight (`/operator/fleet` & `/admin/rides`):** Approved operators inspect organization-scoped simulated ride aggregates without private passenger pins or chat bodies; administrators audit `RIDES_ALLOW_REAL_OPERATIONAL=false` release blockers, inspect participant/stop timelines, trigger manual offer/ride reconciliation, execute audited emergency **Interrupt/Cancel** actions, or update policy TTLs/scoring weights.

## 11. Implemented Phase 9 Recurring Commute Scheduling Journeys

- **Passenger Recurring Schedule & Occurrence Workspace (`/passenger/commutes`):**
  1. Passengers view clear `SIMULATED` and planning-only disclosures, define separate **Morning** / **Evening** / **Custom** recurring legs (`station_to_destination` dispatchable vs `destination_to_station` explicitly labelled `Planning-Only`), choose weekdays, local `HH:mm IST`, date bounds (`<= 90d`), station + bay, coarse destination landmark, detour/fare limits, and preview eligible dated instances before saving.
  2. Passengers toggle **List / Calendar** views across the rolling 14-day horizon, inspect compatible multi-date corridor match suggestions, execute **Pause / Resume / Duplicate / Archive** (preserving active Phase 8 rides), **Skip Date**, **Change Time** (single-date exception), **Review Current Quote**, **Prepare Pool Match**, and explicitly opt into each occurrence before handoff to `/passenger/rides`.
- **Driver & Operator Signals (`/driver/positioning` & `/operator/fleet`):** Approved drivers and verified operators inspect privacy-masked (`< 2` cohort suppressed) upcoming commute window seat aggregates with explicit unavailable wait-time and disabled-earnings notices.
- **Admin Commute Governance (`/admin/commutes`):** Administrators inspect locked `COMMUTES_ALLOW_REAL_OPERATIONAL=false` release gates, scheduler lease state, status breakdowns, recent safe error codes, dry-run/execute reconciliation previews, and versioned scheduling policy updates requiring an audit reason.

## Phase 10 Disruption-Aware Flows

- **Passenger Stations, Pooling & Commutes (`/passenger/stations`, `/passenger/rides`, `/passenger/commutes`):** Passengers inspect separated real BMRCL feed knowledge status (`unknown` unless reviewed notices exist) alongside isolated `SIMULATED` disruptions, open review-only alternative stations/bays (`<= 8` options with distance-basis disclosures and zero disruption surcharges), confirm selection (`quoteHash` + digest lock), and re-consent when recurring commute occurrences are invalidated by disruptions.
- **Driver & Operator Advisories (`/driver/positioning`, `/operator/fleet`):** Verified drivers view corridor disruption advisories and cancel impacted repositioning commitments without cooldown penalty; verified mobility operators view aggregate fleet disruption counts isolated to their organization.
- **Admin Disruption Console (`/admin/disruptions`):** Administrators inspect fail-closed `REAL` blockers, source health, deterministic simulation triggers, manual reviewed notice entry, conflict resolution lifecycle transitions, and bounded cross-phase reconciliation.

## Phase 11 Driver, Operator & Admin Analytics Flows

- **Driver Analytics & Estimated Fare Activity (`/driver/earnings`):** Drivers inspect `SIMULATED` or read-only `REAL` mode summaries across `7d`/`30d`/`90d` windows, view covered online / occupied / idle intervals, review estimate-only fare activity (never cash settlement or payouts), inspect recent rides, toggle lazy Recharts charts vs low-data IST daily tables, and export formula-safe CSVs.
- **Operator Fleet Analytics (`/operator/analytics`):** Approved organization members select active organizations, inspect fleet utilization and station cohorts protected by `k >= 5` complementary suppression, review commute/disruption summaries, and export organization-scoped CSVs.
- **Admin Analytics & Pilot Readiness (`/admin/analytics`):** Administrators inspect corridor completion/wait reliability, anti-leakage ML forecast error (`MAE`/`RMSE`/`WAPE`, `unavailable` in `REAL` mode), `AnalyticsDataQualityIssues`, the honest `Pilot Readiness Evidence-Gap Checklist`, and dry-run / audited rollup reconciliation.


## Phase 12 local safety preview

Open Emergency help from the public page or Safety & privacy in a workspace. Use the device dialer directly in immediate danger. For a simulated active ride, review the preview, grant consent, copy the local link and revoke it in the same panel. Removing a contact revokes linked grants. Reports, support tickets and local drills are different actions. Operators see only authorized summaries. Administrators record a reason and version for case transitions.

See the [design](TRUST_SAFETY_DESIGN.md) and [verification report](PHASE_12_IMPLEMENTATION.md).
