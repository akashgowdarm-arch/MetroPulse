# MetroPulse — Security Architecture

## 1. Threat Model & Implemented Phase 2 Controls

MetroPulse processes user accounts, geolocation streams, driver KYC documents, and operational controls. Security controls are designed around least privilege and defense in depth:

| Control Area | Implementation Status & Strategy |
| :--- | :--- |
| **Password Hashing** | Implemented (`bcrypt` v6 with SHA-256 -> Base64 pre-hashing so passphrases >72 bytes are supported safely without truncation; cost 12 in dev/prod, 10 in test). |
| **Token & Session Lifecycle** | Implemented: 15m Access JWT (`tokenType: "access"`, `iss`, `aud`, `tokenVersion`) + rotating HttpOnly Refresh JWT (`RefreshSessions` stores SHA-256 hash) with family-wide **reuse detection**. |
| **Role-Based Access Control (RBAC)** | Implemented: `requireAuth`, `requireActiveAccount`, `requireRole`, `requireVerifiedDriver`, `requireVerifiedOperator`, `requireResourceOwnership`, `requireOperatorMembership`. Admins cannot self-register. |
| **Input & Injection Defense** | Implemented: Strict `.strict()` Zod schemas prevent mass assignment; `preventNoSqlInjection` recursively rejects `$` keys, `.` keys, and prototype-pollution keys; `sanitizePlainText` strips HTML tags. |
| **HTTP & XSS Hardening** | Implemented: `helmet`, strict `cors` origin allowlisting, `100kb` JSON body limits, `cache-control: no-store` on private documents, zero `dangerouslySetInnerHTML`. |
| **CSRF & Cookies** | Implemented: Double-submit `mp_csrf_token` cookie + `X-CSRF-Token` header verification + `Origin` check on cookie-authenticated auth routes. |
| **Rate Limiting** | Implemented: Global `/api/v1` rate limit + stricter `authRateLimiter` on login, register, forgot/reset password, and verification endpoints. |
| **Private KYC Storage** | Implemented interface + dev fallback: `5 MB` max, JPEG/PNG/PDF MIME + magic-byte validation, UUID keys, `120s` HMAC-signed URLs. External Supabase credentials remain an integration blocker. |
| **Socket.IO Security** | Implemented handshake Access JWT + `tokenVersion` + suspension checks; sockets bound to `user:<id>` and `role:<role>`, arbitrary `join_room` blocked. |
| **Audit Logging & Suspension** | Implemented immutable `AuditLogs` with recursive secret scrubbing; suspended accounts blocked across login, REST, refresh, and Socket.IO. |
| **Secret Management** | `.env` excluded via `.gitignore`; `pino` redacts `authorization`, `x-csrf-token`, tokens, passwords, and connection strings; production startup rejects missing/weak/duplicate secrets. |
| **Frontend Session & PWA Safety** | Phase 3: Access JWT stored strictly in React memory (never `localStorage`); single-flight refresh dedupes concurrent 401s without auto-retrying writes; `mp_session_hint` skips anonymous refresh 401s; `isSafeInternalPath` blocks open redirects; Workbox enforces `NetworkOnly` on `/api/*` so private responses are never cached; private document preview `blob:` URLs are revoked via `URL.revokeObjectURL` on modal close. |

## 2. Remaining Security Risks & Limitations (Phase 2)

1. **Email Delivery Unconfigured:** `EMAIL_PROVIDER=disabled` until an authorized SMTP/API provider is connected; email verification and password reset tokens are stored hashed in `AuthActionTokens` without live mail dispatch.
2. **External Private Storage Pending:** Supabase Storage bucket is unconfigured in this environment (dev/test uses isolated `server/.private-storage-dev/`; production blocks unconfigured uploads).
3. **Production Dependency Advisories:** `zod <4.6.6` (high), `react-router-dom <7.18.7` (high), and `ws 8.0.0 - 8.22.2` inside `socket.io-client` (high) remain pending planned major-version upgrade validation to avoid unverified breaking changes. Open-redirect paths are mitigated via `isSafeInternalPath`.
4. **Local Single-Node Rate Limiting:** Current `express-rate-limit` uses in-memory store; Phase 13/14 horizontal scaling requires a shared Redis store.

## 3. Emergency & Safety Disclaimers

- MetroPulse safety features (live trip-share links, emergency contact notifications, and in-app `SafetyReports`) **must never claim automatic police dispatch or guaranteed emergency response** unless formally authorized and integrated with official emergency services.

---

## Phase 4 Authentication Remediation & Geospatial Security Controls

1. **`mp_session_hint` & Cross-Origin CSRF Verification:** Confirmed and hardened `server/src/modules/auth/auth.controller.ts`, `server/src/middleware/csrf.ts`, and `client/src/context/AuthContext.tsx` so failed/401 `/auth/refresh` attempts clear any stale non-HttpOnly `mp_session_hint` cookie; verified in `server/tests/security-socket.test.ts` that forged `mp_session_hint=1` requests return `401 MISSING_REFRESH_TOKEN` and cross-origin `POST /auth/refresh` requests are blocked with `403 CSRF_ORIGIN_MISMATCH`.
2. **Location Privacy & Log Redaction:** Query parameters (`lat`, `lng`, `minLat`, `maxLat`, `minLng`, `maxLng`) are scrubbed (`[REDACTED]`) by the `pinoHttp` request serializer in `server/src/app.ts`, and user query coordinates passed to `/api/v1/metro/stations/nearby` or `/pickup-zones/nearby` are evaluated transiently in `$geoNear` without persistence.
3. **Production Import & RBAC Guardrails:** `import-metro-corridor.ts` refuses `NODE_ENV=production` or database name `metropulse` without `--confirm-production`; `/api/v1/admin/metro/*` enforces `requireAuth`, `requireActiveAccount`, and `requireRole("admin")`, recording `AuditLogs` on all station edits, pickup-zone verifications/deactivations, and `METRO_PROVIDER_FALLBACK` events.

---

## Phase 5 ML & Forecasting Security Controls

1. **Server-to-Server ML Authentication (`X-Service-Token`):** FastAPI `POST /api/v1/forecast` validates `X-Service-Token` via `hmac.compare_digest` against `ML_SERVICE_AUTH_TOKEN`, returning `503` if unset or `401` on mismatch; Express requires `ML_SERVICE_AUTH_TOKEN` (>=16 chars) in production and never exposes it in `VITE_*` variables.
2. **Artifact Integrity & Deserialization Protection:** Before calling `joblib.load`, `ml-service/app/ml/registry.py` enforces path confinement inside `artifacts/registry/versions/`, verifies `featureSchemaVersion == "1.0.0"`, validates SHA-256 checksums against `index.json`, and raises `RegistrySecurityError` on tampered binaries or any attempt to promote a `SIMULATED` model into `activeRealVersion`.
3. **Forecast Authorization & Rate Limiting:** `/api/v1/forecast/stations/:id/history` requires `requireAuth`, `requireActiveAccount`, and verified driver/active-approved operator or admin status. `apiRateLimiter` uses configurable `API_RATE_LIMIT_MAX` (`default: 120` req/min in dev/prod). No personal coordinates or phone/email PII enter ML feature payloads.

---

## Phase 6 Positioning Privacy, Consent & Concurrency Security Controls

1. **Server-Authoritative Eligibility & Automatic Revocation:** `/drivers/me/availability`, `/drivers/me/location`, and `/positioning/me/*` verify active account status, `approved` `DriverProfile` with zero restrictions, and owned/assigned `approved + active` `Vehicle`. Logout, account suspension, and admin revocation of driver/vehicle/operator verification immediately mark availability `offline`, wipe `DriverCurrentLocations`, cancel active commitments, release `ZoneAllocationCounters`, and emit `positioning:invalidated`.
2. **Location Consent & Redaction:** Coordinate writes require explicit `locationConsentGranted: true` (`403 LOCATION_CONSENT_REQUIRED`), enforce Bengaluru bounds (`OUT_OF_CORRIDOR_BOUNDS`), monotonic `clientSequence`, and jump checks, and permit instant deletion via `DELETE /drivers/me/location`. `logger.ts` and `AuditLogs` strictly omit raw `lat`/`lng`/`coordinates`.
3. **Passenger & Cross-Operator Isolation:** `/positioning/corridors/:id/supply` and `/positioning/stations/:id/supply` return aggregate counts only (zero driver IDs or GPS points). `/operators/:id/positioning/overview` enforces verified `requireOperatorMembership` isolation and exposes org aggregates only. Socket.IO handshakes auto-join server-verified `operator:${operatorId}` rooms and reject `join_room`.

---

## Phase 7 Micro-Pooling Privacy, Consent & Financial Integrity Controls

1. **Private Destination Pin Protection & Log Redaction:** `PoolingIntent.destinationPoint` (`[lng, lat]`) is scrubbed (`[REDACTED]`) across [logger.ts](../server/src/config/logger.ts), withheld from co-rider `coParticipantsSummary` and sanitized route stop labels, withheld from driver/operator aggregate pooling APIs, and omitted from Socket.IO `user:${userId}` planning hints.
2. **All-Party Quote-Pinned Consent & Re-Consent:** Material intent edits bump `intentVersion` and supersede pending proposals (`409` on stale quote accept). Concurrent final-accept races are isolated atomically via `PoolingCapacityPool` compare-and-set + `PoolingCapacityHold` partial unique multikey index (`{ intentIds: 1 }` where `{ active: true }`) + compensating rollback without losing held capacity or double-committing an intent.
3. **Server-Side Suspension Invalidation & Fail-Closed Real Gate:** Account suspension immediately invokes `invalidatePassengerPoolingOnAccountSuspension` (cancelling open/committed intents, releasing holds, and decrementing pools). `POOLING_ALLOW_REAL_OPERATIONAL=false` fails closed on startup checks in production and blocks unverified/unregulated `REAL` pooling without fallback to `SIMULATED`.
4. **Dependency Audit Status (`npm audit --omit=dev`):** Re-verified in Phase 7 (`server`: `1` high `zod` + `2` critical `mongodb` SRV/`timeoutMS` advisories via `mongoose@8.24.12`, mitigated locally by direct `127.0.0.1` connection without `timeoutMS` while deferring breaking `mongoose@9` / `zod@4` upgrades; `client`: `6` advisories `1` moderate + `5` high, `0` critical).

---

## Phase 8 Real-Time Ride Coordination & Prerequisite Remediation Controls

1. **Loopback Binding & MongoDB Driver URI Guard (`3dd4ad5`):** [env.ts](../server/src/config/env.ts) and [db.ts](../server/src/config/db.ts) enforce `validateSafeMongoUri(uri, nodeEnv)` rejecting `mongodb+srv://`, `timeoutMS=`, and non-loopback hosts in dev/test before driver connection, neutralizing `GHSA-qmhq-mh7j-xr7c` and `GHSA-77w5-j825-v4qm` in local environments while retaining the production release blocker until SemVerMajor `mongoose@9` / `zod@4` upgrades are validated. Express (`127.0.0.1:5000`) and Vite (`127.0.0.1:5173`) bind strictly to loopback.
2. **Keyed HMAC-SHA256 Boarding Confirmation Security:** [pickupCode.service.ts](../server/src/modules/rides/pickupCode.service.ts) generates 6-digit confirmation codes via `crypto.randomInt`, stores only keyed `HMAC-SHA256(secret, salt || code)` digests in `PickupConfirmations` (never plaintext), compares using `crypto.timingSafeEqual`, enforces a `5`-attempt brute-force lockout (`423`/`409`), marks codes single-use on verification, and returns raw codes exclusively to the owning passenger on `GET /api/v1/rides/:id/pickup-code`.
3. **Log Redaction, Socket Isolation & Private Chat Boundaries:** [logger.ts](../server/src/config/logger.ts) redacts `pickupCode`, `codeDigest`, `RIDE_PICKUP_HMAC_SECRET`, and `req.body.code`/`pickupCode`/`body`/`message`. Socket room `subscribe_ride` validates active passenger ownership, assigned driver identity, or admin authorization; `disconnectUserFromRideRoom` and `invalidateRidesOnAccountSuspension` strip rooms and release locks upon suspension/revocation. `ChatThreads` are keyed uniquely by `{ rideId, passengerUserId }` so pooled co-riders never see each other's driver messages or private destination coordinates.
4. **Fail-Closed `REAL` Ride Lock:** `RIDES_ALLOW_REAL_OPERATIONAL=false` is enforced server-side with startup failure if unsafe real operational flags are combined with missing routing/tariff/permit/verified-zone prerequisites (`evaluateRealRideGate`).

---

## Phase 9 Recurring Commute Scheduling Privacy, Consent & Crash-Recovery Controls

1. **Schedule Destination Redaction & K-Anonymity Suppression:** [logger.ts](../server/src/config/logger.ts) redacts `originPoint`, `overrideDestinationPoint`, and `req.body.originLat/Lng`; personal schedules are never cached in browser `localStorage` or service-worker runtime caches; Driver/Operator future demand signals suppress small cohort buckets (`< 2` distinct occurrences -> `low_cohort_suppressed`) so routine home/work windows cannot expose individual commuters.
2. **Per-Occurrence Quote-Pinned Consent & Direction Safety:** General schedule setup or reminders never authorize dispatch. Each date requires explicit `perOccurrenceConsentGranted: true` matched to fresh `expectedVersion` + `expectedQuoteHash` inside bounded windows, while `destination_to_station` feeder schedules fail closed (`422 REVERSE_DIRECTION_DISPATCH_UNSUPPORTED`).
3. **Standalone-MongoDB Crash Recovery & Lease Safety:** `CommuteJobLeases` CAS + partial unique `{ rideRequestId: 1, passengerUserId: 1 }` and `RideRequest.participants[].sourceCommuteOccurrenceId` guarantees zero duplicate intents/requests under concurrent workers, crash restarts, or double clicks, paired with `invalidatePassengerCommutesOnSuspension` on admin account suspension.
4. **Fail-Closed `REAL` Gate & Audit Baseline:** `COMMUTES_ALLOW_REAL_OPERATIONAL=false` enforces upstream Phase 6–8 gates plus verified corridor zones; production audits remain unchanged (`server`: `3` vulnerabilities — `GHSA-qmhq-mh7j-xr7c`, `GHSA-77w5-j825-v4qm`, `GHSA-mrhx-c7xc-m3w5`; `client`: `6` vulnerabilities, `0` critical) blocking public cloud deployment until SemVerMajor dependency upgrades are validated.

## Phase 10 Disruption Ingestion & Feed Security Controls

1. **SSRF & Allowlist URL Defense:** External feed and manual notice `evidenceUrl` inputs reject non-`HTTPS` schemes, credentials, loopback/private/link-local CIDRs (`127.0.0.1`, `10/8`, `169.254/16`, `172.16/12`, `192.168/16`, `fe80::`), and hosts outside `DISRUPTIONS_FEED_ALLOWED_HOSTS` (with `redirect: "error"`, `3s` abort timeout, and `128 KiB` byte cap).
2. **XSS / Log Redaction & Resurrection Protection:** Untrusted plain-text titles/summaries pass through `sanitizePlainText`; `logger.ts` redacts raw source payloads/headers/coordinates; late upstream events cannot resurrect `resolved`/`withdrawn`/`superseded` incidents silently.
3. **Fail-Closed Operational Mode:** `DISRUPTIONS_ALLOW_REAL_OPERATIONAL=false` prevents real-mode operational disruption alternatives until verified partner feeds, field-verified positive-capacity `PickupZones`, and upstream Phase 6–9 gates are satisfied.

## Phase 11 Analytics Privacy, Suppression & Export Security Controls

1. **Strict Scope & Membership Revalidation:** Driver endpoints derive identity exclusively from `req.authUser!._id`; operator analytics re-verify `verificationStatus === "approved"`, `operationalStatus === "active"`, and active `OperatorMembership` on every summary/trend/station/export call; past independent driver shifts without matching `operatorId` are never attributed to a newly joined organization.
2. **K-Anonymity (`k >= 5`) & Complementary Suppression:** Station and small fleet breakdowns suppress cohorts `< 5` and apply complementary suppression to the next-smallest non-zero cell when a single bucket is suppressed, preventing differencing against totals.
3. **Spreadsheet Formula-Injection Defense & No Offline Cache Leakage:** CSV exports escape leading `=`, `+`, `-`, `@`, `\t`, and `\r` with `'`, enforce `500`-row caps and `X-Content-Type-Options: nosniff`, log audit metadata without payload bodies, and keep all analytics data out of `localStorage` and service-worker caches.
4. **Fail-Closed Operational Mode & Audits:** `ANALYTICS_ALLOW_REAL_OPERATIONAL=false` cannot override downstream real locks; production audit blockers (`server`: `3` — `GHSA-qmhq-mh7j-xr7c`, `GHSA-77w5-j825-v4qm`, `GHSA-mrhx-c7xc-m3w5`; `client`: `6`, `0` critical) remain tracked cleanly for Phase 13 major dependency migration.


## Phase 12 local safety preview

Local safety links are bearer capabilities. Keep the independent HMAC key outside Git. Never log URLs, clipboard contents, contact destinations, notes or report text. Simulated previews use fragment-to-POST exchange. A flag cannot enable public viewing or provider delivery. Keep the service on loopback and review the outstanding production audit findings before any release.

See the [design](TRUST_SAFETY_DESIGN.md) and [verification report](PHASE_12_IMPLEMENTATION.md).
