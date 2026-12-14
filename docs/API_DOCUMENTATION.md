# MetroPulse — API Documentation (v1)

**Base Path:** `/api/v1`  
**Swagger / OpenAPI UI:** `GET /api/v1/docs`  
**Error Envelope:** `{ "code": "STABLE_ERROR_CODE", "message": "Human readable message", "details"?: ... }`

---

## 1. Health
- `GET /api/v1/health` — Returns application status (`ok | degraded`), `dataMode`, `demoMode`, `dependencies.database`, and `dependencies.mlService`.

## 2. Authentication (`/api/v1/auth`)
- `GET /auth/csrf` — Issues `mp_csrf_token` cookie and JSON `{ csrfToken }`.
- `POST /auth/register` — Registers `passenger`, `driver`, or `operator` (`admin` blocked `403`; duplicate email `409`). Issues Access JWT, HttpOnly `mp_refresh_token` cookie, and CSRF token.
- `POST /auth/login` — Authenticates email/password; blocks `suspended` accounts (`403 ACCOUNT_SUSPENDED`).
- `POST /auth/refresh` — Requires `mp_refresh_token` cookie + matching `X-CSRF-Token` header. Rotates refresh token; detects reuse of rotated/revoked tokens and revokes the entire `tokenFamilyId` (`401 TOKEN_REUSE_DETECTED`).
- `POST /auth/logout` — Revokes current refresh session and clears cookies.
- `POST /auth/logout-all` — Requires Bearer Access JWT + CSRF; increments `tokenVersion`, revokes all user `RefreshSessions`, disconnects Socket.IO sessions.
- `GET /auth/me` — Returns safe user object (no `passwordHash`).
- `POST /auth/change-password` — Validates current password, updates hash, revokes prior sessions, issues fresh session.
- `POST /auth/forgot-password` — Uniform non-enumerating `200` response; hashes reset token in `AuthActionTokens` (30 min TTL).
- `POST /auth/reset-password` — Single-use hashed token verification; revokes all sessions on reset.
- `POST /auth/verify-email` — Single-use hashed token email verification.
- `POST /auth/resend-verification` — Uniform queue response.
- `GET /auth/sessions` — Lists active non-revoked refresh sessions for current user.
- `DELETE /auth/sessions/:id` — Revokes a specific session owned by the caller.

## 3. Users (`/api/v1/users`)
- `GET /users/me` — Returns current user profile.
- `PATCH /users/me` — Updates permitted fields (`fullName`, `phone`, `preferredLanguage` `en|kn`) via strict Zod schema.

## 4. Drivers (`/api/v1/drivers`) — `role: "driver"`
- `GET /drivers/me` — Retrieves or initializes driver profile (`pending`).
- `PATCH /drivers/me` — Updates category, experience, masked license, preferred stations/zones, or owned `activeVehicleId`.
- `POST /drivers/me/verification` — Submits driver profile for admin review (`under_review`).
- `GET /drivers/me/verification` — Returns verification status, review notes/rejection reason, and linked document summaries.
- `GET /drivers/me/operational-readiness` — Enforces `requireVerifiedDriver` (`403 DRIVER_NOT_VERIFIED` until approved).

## 5. Vehicles (`/api/v1/vehicles`)
- `POST /vehicles` (`driver | operator`) — Registers vehicle (`pending`, `inactive`), rejecting duplicate `registrationNumber` (`409`).
- `GET /vehicles/me` (`driver | operator | admin`) — Paginated user-owned vehicles.
- `GET /vehicles/:id` — Owner or admin only (`403 OWNERSHIP_REQUIRED` otherwise).
- `PATCH /vehicles/:id` — Updates permitted vehicle metadata; cannot self-approve.

## 6. Mobility Operators (`/api/v1/operators`)
- `POST /operators` (`operator`) — Creates organization (`pending`, `inactive`) and `owner` membership.
- `GET /operators/me` — Lists organizations owned or joined by caller.
- `PATCH /operators/:id` — `owner | manager` membership required.
- `POST /operators/:id/verification` — Submits organization for admin review (`under_review`).
- `POST /operators/:id/members/invite` — Requires **verified & active** operator + `owner | manager` membership.
- `GET /operators/:id/members` — Paginated organization members (`owner | manager | dispatcher` of that org only).
- `PATCH /operators/:id/members/:memberId` — Invitee accept/decline, or verified `owner | manager` role/status update.

## 7. Verification Documents (`/api/v1/verification-documents`)
- `POST /verification-documents` — `multipart/form-data` (`file` + `entityType`, `entityId`, `documentCategory`). Validates max `5 MB`, JPEG/PNG/PDF MIME + magic bytes, entity ownership.
- `GET /verification-documents/me` — Paginated owner document metadata.
- `GET /verification-documents/:id/access` — Owner or admin only; generates `120s` HMAC-signed access path.
- `GET /verification-documents/:id/content?token=...` — Validates HMAC signature and streams private file bytes with `Cache-Control: no-store`.

## 8. Administration (`/api/v1/admin`) — `role: "admin"`
- `GET /admin/users` — Paginated user listing (`?role=&status=&page=&limit=`).
- `GET /admin/drivers` — Paginated driver verification queue.
- `GET /admin/vehicles` — Paginated vehicle verification queue.
- `GET /admin/operators` — Paginated operator verification queue.
- `PATCH /admin/users/:id/status` — Suspend/activate user (revokes sessions + sockets on suspension).
- `POST /admin/drivers/:id/review` — Approve/reject/suspend driver (`rejectionReason` required on `rejected`).
- `POST /admin/vehicles/:id/review` — Approve/reject/suspend vehicle.
- `POST /admin/operators/:id/review` — Approve/reject/suspend operator.
- `POST /admin/users/:id/revoke-sessions` — Revokes all sessions for target user.
- `GET /admin/audit-logs` — Paginated immutable audit log stream.

---

## Metro, Geospatial & Admin Metro Endpoints (Phase 4)

### 6. Metro Registry & Arrivals (`/api/v1/metro`)
- `GET /metro/stations` — List Indiranagar–Whitefield Purple Line stations ordered by `corridorOrder`, with pagination, alias/Kannada/code `search`, `reviewState`/`operationalStatus` filters, `pickupZoneSummary`, and `ProvenanceEnvelope`.
- `GET /metro/stations/nearby?lat=...&lng=...&radiusMeters=...&limit=...` — Validate WGS84 coordinates, enforce Bengaluru pilot bounds (`outOfCorridor: true` when outside), run MongoDB `$geoNear` over `2dsphere` index, and return straight-line geodesic distances (query coordinates are never persisted or logged).
- `GET /metro/stations/:id` — Fetch station detail by Mongo `ObjectId` or uppercase `stationCode` (`IDN`..`WHTM`), entrances, endpoint vs terminus flags, and directional metadata.
- `GET /metro/stations/:id/arrivals?direction=...&horizonMinutes=...&mode=...&atUtc=...` — Compute directional train schedule windows / headway-derived estimates (`SCHEDULED`/`ESTIMATED`/`HISTORICAL`/`SIMULATED`) via `MetroDataProvider`, recording `METRO_PROVIDER_FALLBACK` in `AuditLogs` when `LIVE` falls back to `SCHEDULED`.
- `GET /metro/stations/:id/pickup-zones?includeCandidates=true|false` — List station pickup bays (`reviewed`/`field_verified`, plus `candidate` when requested).
- `GET /metro/pickup-zones/nearby` — Geodesic nearby pickup-zone search.
- `GET /metro/data-status` — Non-secret report of active provider mode, capabilities, dataset validity window, DB counts, and latest `MetroSourceImport`.
- `GET /metro/phase5-contract` — Read-only `StationDemandObservations` schema and explicitly labelled synthetic sample row for Phase 5 ML integration.

### 7. Geospatial Corridor Geometry (`/api/v1/geo`)
- `GET /geo/corridors/:id` — Returns ordered station list and GeoJSON `LineString` marked `geometryType: "schematic_station_to_station"` with non-track disclaimer.
- `GET /geo/stations/bbox?minLng=...&minLat=...&maxLng=...&maxLat=...` — MongoDB `$geoWithin` `$box` query.
- `GET /geo/stations/nearby` & `GET /geo/pickup-zones/nearby` — Geospatial proximity aliases.

### 8. Admin Metro Governance (`/api/v1/admin/metro`, Admin Role Required)
- `GET /admin/metro/sources` — Source metadata, provider health, DB counts, and recent imports.
- `GET /admin/metro/imports` — Paginated `MetroSourceImports` history.
- `POST /admin/metro/stations` & `PATCH /admin/metro/stations/:id` — Controlled station creation/edits requiring `reviewReason` for coordinate changes, closures, or archival, with `AuditLog` entries.
- `GET /admin/metro/pickup-zones`, `POST /admin/metro/pickup-zones`, `PATCH /admin/metro/pickup-zones/:id` — Create, review, field-verify, reject, or soft-deactivate pickup zones (mandatory `reviewReason` on rejection/deactivation).

---

## Demand Forecasting & ML Governance Endpoints (Phase 5)

### 9. Demand Forecasting (`/api/v1/forecast`)
- `GET /forecast/status` — Allowed forecast mode (`SIMULATED | REAL`), ML `/ready` status, observation counts, and Phase 6 supply availability note.
- `GET /forecast/stations/:stationId?horizon=5|15|30&allowStale=true|false` — Latest cumulative demand estimates, calibrated uncertainty bounds, provenance badge, freshness, and driver explanations (serving MongoDB cache when fresh, or safe stale/unavailable state on ML outage).
- `GET /forecast/corridors/:corridorId?horizon=5|15|30` — Batched corridor demand outlook across all 16 Purple Line stations.
- `GET /forecast/stations/:stationId/history` — Protected endpoint (`requireAuth`, `requireActiveAccount`, verified `driver`, active approved `operator`, or `admin`) returning bounded historical predictions separately from observed ground-truth labels.
- `GET /forecast/phase6-handoff` — Phase 6 integration payload combining 5/15/30-min expected demand, bounds, and reviewed pickup zones with `availableDriversCount: null`, `demandSupplyGap: null`.

### 10. Admin Forecast Governance (`/api/v1/admin/forecast`, Admin Role Required)
- `GET /admin/forecast/models` & `POST /admin/forecast/models/sync` — Inspect and synchronize validated artifact registry entries, validation metrics, and active mode pointers.
- `POST /admin/forecast/models/activate` — Safely activate/rollback a validated model for its matching mode with mandatory `reason` and `AuditLog` (`403` when attempting to promote a `SIMULATED` model into `REAL` mode).
- `GET /admin/forecast/data-quality` — Observation partition coverage breakdown, cache stats, and recent forecast governance audits.

### 11. Internal Python ML Service (`ml-service/`)
- `GET /health` & `GET /ready` — Safe readiness status (`ready`, `active_mode`, `real_model_loaded`, `simulated_model_loaded`, `feature_schema_version`).
- `POST /api/v1/forecast` — Authenticated via constant-time `X-Service-Token` (`ML_SERVICE_AUTH_TOKEN`), rejecting unknown/untrusted fields (`422`) and returning `503` if real mode is requested without an active verified real artifact.

---

## Intelligent Driver Positioning Endpoints (Phase 6)

### 12. Driver Availability & Location Consent (`/api/v1/drivers/me/*`, Driver Role + CSRF)
- `GET /drivers/me/availability` — Returns server-evaluated operational readiness checklist, active vehicle summary, availability state, location status, active commitment, and operational gate state.
- `PATCH /drivers/me/availability` — Transitions availability (`offline | available | repositioning | temporarily_unavailable`), declares seats (`<= vehicle.seatingCapacity`), updates location consent (`locationConsentGranted`), preferences, or deadhead cap (`403 DRIVER_NOT_ELIGIBLE`, `409 VEHICLE_ALREADY_ACTIVE` / `VERSION_CONFLICT`).
- `POST /drivers/me/availability/heartbeat` — Renews `expiresAtUtc` TTL while re-checking live eligibility.
- `POST /drivers/me/location` — Records consent-gated GPS fix or `manual_fallback` corridor station selection with Bengaluru bounds, timestamp TTL, accuracy, monotonic sequence, and jump detection (`isUncertain`).
- `DELETE /drivers/me/location?revokeConsent=true|false` — Immediately deletes stored driver coordinates and optionally revokes consent.

### 13. Driver Positioning, Aggregate Supply & Phase 7 Handoff (`/api/v1/positioning/*`)
- `GET /positioning/me/status` — Unified driver readiness, active commitment, cooldown countdown, and current offered recommendation.
- `GET /positioning/me/recommendations` & `POST /positioning/me/recommendations/refresh?horizon=5|15|30` — Generates explainable ranked zone options or stay-put advice (requires eligibility, active status, fresh non-uncertain location, and elapsed cooldown).
- `POST /positioning/me/recommendations/:id/accept` — Voluntarily commits driver to a candidate zone with atomic `ZoneAllocationCounters` headroom reservation and optional `idempotencyKey`.
- `POST /positioning/me/recommendations/:id/decline`, `POST /positioning/me/commitments/:id/cancel`, `POST /positioning/me/commitments/:id/arrival` — Voluntary recommendation/commitment resolution releasing headroom atomically while enforcing anti-churn cooldown.
- `GET /positioning/me/history` — Driver's recent recommendations and commitments.
- `GET /positioning/corridors/:corridorId/supply?horizon=5|15|30` & `GET /positioning/stations/:stationId/supply` — Authenticated public-safe aggregate station supply vs comparable demand snapshots (strictly omits all driver IDs and coordinates).
- `GET /positioning/phase7-contract` — Phase 7 schema contract listing passenger-safe station supply fields and prohibited driver location fields.

### 14. Operator & Admin Positioning Governance
- `GET /api/v1/operators/:id/positioning/overview?horizon=5|15|30` — Requires verified approved operator + `requireOperatorMembership`, returning org-scoped aggregate online fleet counts, declared seats, incoming station commitments, and corridor demand-supply totals (zero driver GPS coords).
- `GET /api/v1/admin/positioning/status`, `GET /admin/positioning/policies`, `PATCH /admin/positioning/policies`, `GET /admin/positioning/diagnostics` — Admin readiness gate inspection, immutable versioned policy updates with mandatory `reason`, and fleet/zone diagnostics (`409 REAL_PREREQUISITES_UNMET` when attempting ungrounded real-mode activation).

---

## Micro-Pooling & Fare Allocation Endpoints (Phase 7)

### 15. Passenger Pooling Intents & Consent Proposals (`/api/v1/pooling/*`, Auth + CSRF on writes)
- `GET /pooling/policies/active` — Returns effective `SIMULATED|REAL` gate status, active `PoolingPolicyVersion`, and fictional simulation `FarePolicyVersion` assumptions.
- `POST /pooling/intents` — Creates passenger planning intent with Bengaluru bounds, explicit `sharingOptIn`, solo baseline quote, and `idempotencyKey` conflict check (`409 IDEMPOTENCY_PAYLOAD_MISMATCH` on divergent replay).
- `GET /pooling/intents/me` — Returns authenticated passenger's planning intents and current mode gate status.
- `PATCH /pooling/intents/:id` — Updates mutable tolerances/departure window; automatically bumps `intentVersion` and supersedes active proposals requiring re-consent.
- `POST /pooling/intents/:id/cancel` — Cancels open/proposed/committed intent cleanly and releases any active `PoolingCapacityHold` + `PoolingCapacityPool` seats atomically.
- `POST /pooling/intents/:id/matches` — Executes bounded compatibility scoring + integer-paise fare allocation for opt-in open intents, emitting `pooling.proposal.updated` notices or returning explicit `noMatchReasons`.
- `GET /pooling/proposals/me` & `GET /pooling/proposals/:id` — Returns participant-sanitized proposals (`coParticipantsSummary` without peer coordinates/userIds) with solo vs shared quote comparison (`403 NOT_PROPOSAL_PARTICIPANT` for non-members).
- `POST /pooling/proposals/:id/accept` — Verifies matching `quoteVersion`, updates caller consent, and once all participants accept, atomically acquires `PoolingCapacityPool` seats + `PoolingCapacityHold` (`ready_for_phase8_handoff`), rolling back cleanly on contention.
- `POST /pooling/proposals/:id/decline` & `POST /pooling/proposals/:id/cancel` — Declines pending quote or cancels active group plan and releases any held capacity.
- `GET /pooling/phase8-contract` — Exposes Phase 8 dispatch handoff schema contract explicitly prohibiting raw peer destination coordinates and PII.

### 16. Driver, Operator & Admin Pooling Contexts (`/api/v1/drivers/*`, `/operators/*`, `/admin/*`)
- `GET /drivers/me/pooling-context` — Requires `requireVerifiedDriver`; returns aggregate zone planning demand, average estimated group fare/seat metrics, privacy notice, and disabled-earnings disclosure (zero passenger identities/coords).
- `GET /operators/:id/pooling/overview` — Requires verified approved operator + `requireOperatorMembership`; returns station/zone aggregate holds and open intent seat counts.
- `GET /admin/pooling/diagnostics`, `POST /admin/pooling/reconcile`, `PATCH /admin/pooling/policies` — Admin gate inspection, stale state sweep, and immutable pooling/fictional-tariff policy updates requiring `reason`.

### 17. Phase 7 Socket.IO Planning Events (`user:${userId}` Participant Rooms Only)
- `pooling.intent.updated`, `pooling.proposal.updated`, `pooling.quote.expired`, `pooling.capacity.invalidated` — Lightweight cache-invalidation hints containing IDs/state/version only (zero passenger coordinates or personal contact fields).

### 18. Phase 8 Real-Time Ride Coordination (`/api/v1/rides/*`)
- `GET /rides/status` & `GET /rides/phase9-contract` — Ride service real-mode gate status (`RIDES_ALLOW_REAL_OPERATIONAL=false`), policy defaults, data mode provenance, and versioned Phase 9 recurring commute handoff schema (`phase8-to-phase9/v1`).
- `GET /rides` & `GET /rides/:id` — Lists/retrieves caller-scoped requests and rides (`passenger`, assigned `driver`, `operator` org-aggregate/ride view, or `admin`) with private pin filtering (`coParticipants` scrubbed) and `timeline` cursor replay (`sinceSequence`).
- `POST /rides/requests/individual` & `POST /rides/requests/from-proposal/:proposalId` — Creates validated individual simulated dispatch request (after server fare/route review) or atomically converts a `ready_for_phase8_handoff` Phase 7 proposal into a multi-party dispatch request (`idempotencyKey` guarded).
- `POST /rides/requests/:id/confirm-dispatch`, `POST /rides/requests/:id/retry-offer`, `POST /rides/requests/:id/cancel` — Explicit participant dispatch confirmation (including `acceptDispatch`), bounded manual retry on `no_driver` / expiry, and pre-assignment cancellation releasing Phase 7 holds safely.
- `POST /rides/:id/cancel` — Pre-board ride cancellation (passenger or assigned driver) with explicit `reason` and atomic driver/vehicle/participant lock release.
- `POST /rides/:id/interrupt` — Post-board interruption (`reason`) with participant state finalization and safe lock cleanup.
- `GET /rides/:id/pickup-code` — Passenger-owner-only freshly minted (or rotated) 6-digit HMAC-protected boarding confirmation code.

### 19. Driver Ride Operations & Notifications (`/api/v1/drivers/me/*`, `/api/v1/notifications/*`)
- `GET /drivers/me/rides/active` & `POST /drivers/me/rides/offers/:offerId/accept` / `:offerId/decline` — Verified driver active offer/ride cockpit and atomic standalone-MongoDB offer acceptance saga (`409` on expired offer/stale eligibility/vehicle lock conflict).
- `POST /drivers/me/rides/:id/en-route`, `:id/arrive`, `:id/participants/:participantId/board`, `:id/participants/:participantId/no-show`, `:id/start`, `:id/participants/:participantId/drop-off`, `:id/complete` — Server-CAS state machine transitions enforcing monotonic `expectedVersion`, keyed HMAC boarding code verification, ordered drop-off stops, and all-party completion checks.
- `GET /rides/:id/chat`, `POST /rides/:id/chat/messages` — Private 1-on-1 driver ↔ party messaging (pooled co-riders strictly isolated across separate `ChatThread` records).
- `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all` — Owner-scoped notification center with pagination and read markers.

### 20. Operator & Admin Ride Oversight + Phase 8 Socket Rooms (`/api/v1/operators/*`, `/api/v1/admin/rides/*`)
- `GET /operators/:id/rides/overview` — Approved organization-scoped aggregate ride counts and active fleet coordination metrics (zero passenger destinations/codes/chat bodies).
- `GET /admin/rides/diagnostics`, `GET /admin/rides/:id`, `POST /admin/rides/:id/intervene`, `POST /admin/rides/reconcile`, `PATCH /admin/rides/policies` — Real-mode readiness audit, ride inspection, audited emergency interrupt/cancel, deterministic expiry sweep, and immutable policy updates requiring `reason`.
- **Socket.IO (`subscribe_ride`, `unsubscribe_ride`):** Server validates passenger ownership, assigned driver, or admin role on `subscribe_ride` before joining `ride:${rideId}` and forcibly leaves unauthorized/revoked sockets via `disconnectUserFromRideRoom`. Emitted hints (`ride.offer.created`, `ride.offer.expired`, `ride.assigned`, `ride.status.updated`, `ride.participant.updated`, `ride.cancelled`, `ride.completed`, `ride.chat.message`, `notification.created`) contain IDs/state/version only — never pickup codes, message text, or private coordinates.

### 21. Phase 9 Recurring Commute Scheduling (`/api/v1/commutes/*`, Driver/Operator Signals & `/admin/commutes/*`)
- `GET /commutes/status` & `GET /commutes/phase10-contract` — Real-mode gate status (`COMMUTES_ALLOW_REAL_OPERATIONAL=false`), reverse-direction mode (`planning_only`), and versioned Phase 10 disruption-aware contract (`phase9-to-phase10/v1`).
- `POST /commutes/preview`, `GET/POST /commutes`, `GET/PATCH /commutes/:id`, `POST /commutes/:id/duplicate`, `/pause`, `/resume`, `/archive` — Passenger-owned template lifecycle (`idempotencyKey` and `expectedVersion` CAS).
- `GET /commutes/:id/occurrences`, `/occurrences/upcoming`, `/occurrences/:occurrenceId`, `:occurrenceId/skip`, `:occurrenceId/override`, `:occurrenceId/review`, `:occurrenceId/prepare-pool`, `:occurrenceId/confirm`, and `GET /commutes/:id/suggestions` — Calendar materialization, single-date exceptions, multi-date compatibility suggestions (zero peer coordinates/IDs), fresh per-occurrence quote reviews, and Phase 7/8 dispatch handoffs (`422 REVERSE_DIRECTION_DISPATCH_UNSUPPORTED` on reverse direction).
- `GET /drivers/me/commute-demand` & `GET /operators/:id/commutes/overview` — Privacy-safe k-anonymous (`cohort >= 2`) upcoming commute windows with explicit unavailable wait-time/earnings notices.
- `GET /admin/commutes/diagnostics`, `POST /admin/commutes/reconcile` (`dryRun` supported), `PATCH /admin/commutes/policies` — Audited scheduler/policy governance.
- **Socket.IO Phase 9 Hints (`user:${userId}`):** `commute.occurrence.updated`, `commute.match.available`, `commute.review.expired`, `commute.handoff.updated` (IDs/status/version only; REST stays authoritative).

## Phase 10 Disruption-Aware Mobility Endpoints (`/api/v1/disruptions/*` & Cross-Role Integrations)

- **Public & Contract Discovery:** `GET /api/v1/disruptions/status`, `GET /api/v1/disruptions/phase11-contract` (`phase10-to-phase11/v1`), `GET /api/v1/disruptions/overview` (and `GET /api/v1/metro/disruptions`), `GET /api/v1/metro/stations/:id/service-status`.
- **Assessment & Review-Only Alternatives:** `POST /api/v1/disruptions/assess`, `GET /api/v1/disruptions/assessments/:id`, `POST /api/v1/disruptions/alternatives` (CSRF; `<= 8` options, hard exclusions before scoring, zero surcharges), `POST /api/v1/disruptions/alternatives/:id/select` (CSRF; verifies live `disruptionRevisionDigest` + `quoteHash` -> `409 DISRUPTION_ASSESSMENT_STALE` on drift; `422` for `destination_to_station`).
- **Role-Scoped Views:** `GET /api/v1/drivers/me/disruption-advisories` (verified driver, includes penalty-free commitment cancel flag), `GET /api/v1/operators/:id/disruptions/overview` (verified active org member, aggregate metrics).
- **Administrator Governance (`/api/v1/admin/disruptions/*`):** `GET /diagnostics`, `POST /manual-notices`, `POST /simulate`, `POST /:id/transition` (CAS `version` + conflict gate `409 DISRUPTION_CONFLICT_UNRESOLVED`), `POST /reconcile` (lease-protected tick & cross-phase propagation), `PATCH /policies` (`409 DISRUPTION_REAL_MODE_LOCKED` if `allowRealOperational: true`).
- **Socket.IO Phase 10 Hints (`role:*` / `user:${userId}`):** `disruption.status.updated`, `disruption.assessment.invalidated`, `disruption.alternative.expired`, `disruption.journey.affected`.

## Phase 11 Analytics & Pilot Readiness Endpoints (`/api/v1/analytics/*`, Driver/Operator/Admin Scopes)

- **Metadata & Phase 12 Contract:** `GET /api/v1/analytics/definitions` (`analytics-metrics/v1.0.0`), `GET /api/v1/analytics/phase12-contract` (`phase11-to-phase12/v1` with explicit missing safety/complaint/SOS telemetry).
- **Driver Analytics (`/api/v1/drivers/me/analytics/*`):** `GET /summary` (`?dataMode=SIMULATED|REAL&days=7|30|90&startDate&endDate&comparePrevious`), `GET /trends`, `GET /rides`, `GET /positioning`, `GET /fare-activity` (estimate-only INR paise, `realMoneySettledStatus: "unavailable"`), `GET /export` (formula-escaped CSV, `X-Content-Type-Options: nosniff`).
- **Operator Fleet Analytics (`/api/v1/operators/:id/analytics/*`):** Membership-checked `GET /summary`, `GET /fleet`, `GET /stations` (`k >= 5` + complementary suppression), `GET /trends`, `GET /export`.
- **Administrator Analytics & Reconciliation (`/api/v1/admin/analytics/*`):** `GET /overview`, `GET /data-quality`, `GET /pilot-readiness`, `POST /reconcile` (CSRF + required audit reason, `dryRun: true` default).
- **Socket.IO Phase 11 Hint:** `analytics.updated` emitted into authorized `user:${userId}`, `operator:${operatorId}`, and `role:admin` rooms.


## Phase 12 local safety preview

All paths below follow /api/v1. See server/src/config/swagger.ts for route metadata. Use the existing authenticated access token, account and CSRF middleware for protected operations. Safety responses require no-store. Clients must not automatically replay writes.

| Scope | Methods and relative paths |
| --- | --- |
| Public | GET /safety/capabilities and /safety/phase13-contract, POST /safety/share/exchange with JSON token |
| Account | GET and PATCH /safety/me/preferences |
| Passenger and driver | GET and POST /safety/me/contacts, PATCH and DELETE /safety/me/contacts/:id |
| Grant owner | GET and POST /rides/:id/shares, POST /safety/shares/:id/revoke (admin also permitted to revoke) |
| Drill | POST /safety/assistance, GET /safety/me/assistance, POST /safety/assistance/:id/resolve |
| Case owner | POST /safety/reports or /safety/tickets, GET /safety/me/reports or /safety/me/tickets, GET /safety/me/reports/:id, POST its /reply or /withdraw |
| Operator | GET /operators/:id/safety/readiness with verified organization and permitted membership |
| Admin | GET /admin/safety/reports, /admin/safety/reports/:id and /admin/safety/readiness. POST /admin/safety/reports/:id/transition or /internal-notes and /admin/safety/reconcile (dry run by default) |

Creation requires consentGranted=true. Optional scopes are status_only, pickup_station_label and masked_vehicle. Save no plaintext bearer. Replays omit the secret. Expired and revoked grants return 410. An in-progress idempotency reservation returns 409. Admin transitions require expectedVersion, reason and toStatus. A recorded drill returns externalDelivered=false.

See the [design](TRUST_SAFETY_DESIGN.md) and [verification report](PHASE_12_IMPLEMENTATION.md).
