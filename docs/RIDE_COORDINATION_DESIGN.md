# MetroPulse — Real-Time Ride Coordination Design (Phase 8)

**Status:** Development / Demo Complete (`SIMULATED` Only — Real Dispatch & Settlement Locked)  
**Pilot Corridor:** Indiranagar (`INDN`) ↔ Whitefield (Kadugodi) (`WHTF`) — Namma Metro Purple Line  
**Branch:** `phase-8/real-time-ride-coordination` (derived from verified Phase 7 tip `f1a3d43` + prerequisite hardening `3dd4ad5`)

---

## 1. Architectural Boundaries & Operational Mode Lock

- **Fail-Closed Real Gate (`evaluateRealRideGate`):** `RIDES_ALLOW_REAL_OPERATIONAL=false` defaults closed across `env.ts`, `RidePolicyVersion`, HTTP routes, Socket handlers, and background reconciliation. Startup fails if an operator combines unsafe real-mode dispatch flags without verified commercial transport authorization, approved tariff policy, licensed road routing, field-verified pickup bays, active operator approvals, and unresolved dependency upgrade completion.
- **No Financial Settlement or Fake Bookings:** All rides persist `dataMode: "SIMULATED"` and lock read-only estimate snapshots in integer paise without creating payable invoices, payment gateways, cash collection tracking, surge multipliers, or fake real-world driver earnings.
- **Provenance Separation:** Route estimates preserve `SIMULATED` provenance from the Phase 7 synthetic corridor router while operational ride states (`assigned -> in_progress -> completed`) carry explicit non-dispatch simulation disclosures across every Passenger, Driver, Operator, and Admin view.

---

## 2. Authoritative State Machines & Lifecycle Flow

```mermaid
flowchart LR
    P7["Phase 7 Proposal (ready_for_phase8_handoff)"] -->|"POST /rides/requests/from-proposal/:id (unique sourceProposalId)"| CONSENT["awaiting_dispatch_consent"]
    IND["Individual Fare Preview"] -->|"POST /rides/requests/individual"| SEARCH["searching"]
    CONSENT -->|"All parties acceptDispatch"| SEARCH
    SEARCH -->|"Offer created (45s TTL)"| OFFER["offer_pending"]
    OFFER -->|"All candidates declined/expired"| NODRV["no_driver"]
    NODRV -->|"POST /retry-offer"| OFFER
    OFFER -->|"acceptDriverOffer CAS + Locks"| ASSIGNED["assigned"]
    ASSIGNED -->|"en-route"| ENROUTE["driver_en_route"]
    ENROUTE -->|"arrive"| ARRIVED["driver_arrived"]
    ARRIVED -->|"board (HMAC 6-digit code) / no-show"| BOARDING["boarding"]
    BOARDING -->|"start (1+ boarded)"| PROGRESS["in_progress"]
    PROGRESS -->|"ordered drop-offs -> complete"| COMPLETED["completed"]
    ASSIGNED -.->|"pre-board cancel / interrupt"| CANCELLED["cancelled / interrupted"]
```

### Key State Machine Rules (`ALLOWED_RIDE_TRANSITIONS` & `version` CAS)
1. **Strict Monotonic Version Compare-and-Set:** Every lifecycle transition increments `Ride.version` atomically via `findOneAndUpdate({ _id, state: expectedState, version: expectedVersion })`. Stale client requests return canonical `409 RIDE_CONFLICT` payloads with current state/version so the UI resynchronizes seamlessly.
2. **Pre-Board Cancellation vs Post-Board Interruption:** Cancelling before any passenger boards cleanly transitions to `cancelled` and releases locks. Once `state === "in_progress"` or any participant has `boarded`, rides can only transition via audited interruption (`interrupted`) unless all boarded riders are cleanly dropped off via ordered stops prior to `complete`.
3. **Pickup Confirmation & No-Show Enforcement:** Drivers cannot jump directly to `in_progress` without at least one `boarded` participant verified by their keyed HMAC 6-digit code (or explicit `no_show` resolution for other expected riders at the pickup bay).

---

## 3. Standalone-MongoDB Concurrency, Hold Transfer & Compensating Rollback

Local development runs standalone MongoDB (without multi-document replica-set transactions). Phase 8 guarantees race-free invariants via **partial unique active indexes + atomic CAS + explicit saga compensation**:

1. **At-Most-One Conversion Per Phase 7 Proposal:** `RideRequests` enforces sparse unique `{ sourceProposalId: 1 }` alongside `RideIdempotencyRecords` (`{ actorUserId, operation, idempotencyKey }`). Once converted, the active `PoolingCapacityHold` is tagged to the `RideRequest` rather than released prematurely; cancellation or pre-assignment expiration releases the hold safely back into `PoolingCapacityPool`.
2. **Driver, Vehicle, and Passenger Single-Active-Ride Locks:**
   - `DriverOffers`: Partial unique active indexes on `{ rideRequestId: 1 }` and `{ driverProfileId: 1 }` (`active: true`).
   - `Rides`: Partial unique active indexes on `{ driverProfileId: 1 }` and `{ vehicleId: 1 }` (`active: true`), plus unique `rideRequestId`.
   - `RideParticipants`: Partial unique active index on `{ passengerUserId: 1 }` (`active: true`).
3. **Offer Acceptance Saga & Compensation:** When `acceptDriverOffer` acquires the driver offer atomically, it re-verifies driver approval, active operator membership (if affiliated), vehicle operational status, available seats >= request `totalSeats`, and Phase 6 `DriverAvailability`. If downstream lock acquisition (`Ride` or `RideParticipants`) hits a duplicate key (`11000`) or invalid state, compensating writes revert the partial artifacts and roll back availability cleanly without leaving orphan locks.

---

## 4. Candidate Selection, Keyed HMAC Pickup Security & Scoped Rooms

- **Weighted Candidate Driver Ranking (`selectCandidateDrivers`):** Scores eligible verified online drivers using pickup station proximity (fresh opt-in GPS or explicit manual station fallback), spare seat fit against vehicle capacity, active Phase 6 `repositioning` alignment toward the request station, and stale-heartbeat exclusions.
- **Keyed HMAC-SHA256 Boarding Codes (`pickupCode.service.ts`):**
  - 6-digit codes are generated with `crypto.randomInt(100000, 1000000)` and salted + hashed with `HMAC-SHA256(secret, salt || code)` using `crypto.timingSafeEqual` for verification.
  - Plaintext codes are **never logged**, **never persisted**, **never returned to drivers/operators/admins**, and expire after `900s` (default) or `5` failed verification attempts (`423`/`409`).
- **Scoped 1-on-1 Chat & Socket.IO Authorization:**
  - `ChatThreads` are keyed uniquely by `{ rideId, passengerUserId }`, isolating each party's driver conversation even in a 3-party pooled trip.
  - `subscribe_ride` validates active participant/driver/admin access before joining `ride:${rideId}`. Socket events send lightweight IDs/versions (`ride.status.updated`, `ride.chat.message`, `notification.created`) while REST endpoints enforce full response sanitization (`coParticipants` scrubbed of private coordinates/codes).
  - Account suspension (`invalidateRidesOnAccountSuspension`) cancels/interrupts affected active rides, closes chat threads, releases driver/vehicle locks, and ejects open sockets via `disconnectUserFromRideRoom`.

---

## 5. Deterministic Reconciliation & Versioned Phase 9 Handoff

- **Startup & Periodic Sweeps (`reconcileExpiredRidesAndOffers`):** Executed cleanly on server boot (`server.ts`) and every `30s` (plus on-demand via `POST /api/v1/admin/rides/reconcile`), expiring past-due `DriverOffers`, timed-out `RideRequests`, stalled holds, and closing post-completion chat threads after `1800s` grace.
- **Phase 9 Contract (`GET /api/v1/rides/phase9-contract`):** Exposes `contractVersion: "phase8-to-phase9/v1"`, linking future recurring `ScheduledCommutes` wave orchestration into `createIndividualRideRequest` / `createRideRequestFromProposal`, `PickupConfirmations`, and append-only `RideEvents` telemetry while preserving `realOperationalAllowed: false`.
