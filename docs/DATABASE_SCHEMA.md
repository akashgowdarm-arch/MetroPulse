# MetroPulse — Implemented Database Schema (Phase 2)

> **Database Naming:** `metropulse_dev` (development), `metropulse_test` (automated test isolation), `metropulse` (future production).  
> **Standards:** All timestamps stored in UTC (`Date`); local presentation converts to `Asia/Kolkata`. Future financial fields use integer paise.

## 1. Implemented Phase 2 Collections (9 Collections)

### 1.1 `Users`
- **Fields:** `_id`, `fullName`, `email` (lowercase trimmed), `phone` (optional E.164), `passwordHash` (`select: false`), `role` (`passenger|driver|operator|admin`), `status` (`active|suspended|pending_verification`), `emailVerified`, `phoneVerified`, `profileImageRef`, `preferredLanguage` (`en|kn`), `tokenVersion`, `lastLoginAtUtc`, `createdAt`, `updatedAt`.
- **Indexes:**
  - `{ email: 1 }` (`unique`) — prevents duplicate accounts and accelerates login lookups.
  - `{ phone: 1 }` (`unique`, partial filter `string`) — prevents duplicate phones while permitting omitted phone.
  - `{ role: 1, status: 1, createdAt: -1 }` — supports paginated admin filtering.

### 1.2 `AuthActionTokens`
- **Fields:** `_id`, `userId` (`Users`), `purpose` (`email_verification|password_reset`), `tokenHash` (SHA-256), `expiresAt`, `usedAtUtc`, `createdAt`.
- **Indexes:**
  - `{ tokenHash: 1 }` (`unique`)
  - `{ userId: 1, purpose: 1, usedAtUtc: 1 }`
  - `{ expiresAt: 1 }` (`expireAfterSeconds: 0` TTL auto-purge)

### 1.3 `DriverProfiles`
- **Fields:** `_id`, `userId` (`Users`), `driverCategory` (`auto_rickshaw|shared_shuttle|cab`), `drivingExperienceYears`, `licenseNumberMasked`, `verificationStatus` (`pending|under_review|approved|rejected|suspended`), `documentIds[]`, `preferredStations[]`, `preferredZones[]`, `activeVehicleId`, `operatorId`, `availabilityStatus`, `reviewInfo`, `restrictions[]`, `createdAt`, `updatedAt`.
- **Indexes:**
  - `{ userId: 1 }` (`unique`)
  - `{ verificationStatus: 1, updatedAt: -1 }` — admin verification queue.
  - `{ operatorId: 1, verificationStatus: 1 }`.

### 1.4 `Vehicles`
- **Fields:** `_id`, `ownerUserId` (`Users`), `assignedDriverId` (`DriverProfiles`), `operatorId` (`MobilityOperators`), `vehicleCategory` (`auto_rickshaw|electric_auto|shared_shuttle|van|cab`), `registrationNumber` (normalized uppercase), `manufacturer`, `modelName`, `seatingCapacity`, `verificationStatus`, `documentIds[]`, `permitInfo`, `operationalStatus` (`inactive|active|maintenance|suspended`), `reviewInfo`, `createdAt`, `updatedAt`.
- **Indexes:**
  - `{ registrationNumber: 1 }` (`unique`)
  - `{ ownerUserId: 1, verificationStatus: 1 }`
  - `{ verificationStatus: 1, updatedAt: -1 }`
  - `{ operatorId: 1, operationalStatus: 1 }`

### 1.5 `MobilityOperators`
- **Fields:** `_id`, `organizationCode` (slug), `organizationName`, `ownerUserId` (`Users`), `operatorCategory`, `contactEmail`, `contactPhone`, `operatingRegions[]`, `verificationStatus`, `operationalStatus`, `documentIds[]`, `reviewInfo`, `createdAt`, `updatedAt`.
- **Indexes:** `{ organizationCode: 1 }` (`unique`), `{ ownerUserId: 1 }`, `{ verificationStatus: 1, updatedAt: -1 }`.

### 1.6 `OperatorMemberships`
- **Fields:** `_id`, `operatorId` (`MobilityOperators`), `userId` (`Users`), `membershipRole` (`owner|manager|dispatcher|fleet_driver`), `status` (`invited|active|declined|removed|suspended`), `invitedByUserId`, `invitedAtUtc`, `acceptedAtUtc`, `permissions[]`, `createdAt`, `updatedAt`.
- **Indexes:** `{ operatorId: 1, userId: 1 }` (`unique`), `{ userId: 1, status: 1 }`.

### 1.7 `VerificationDocuments`
- **Fields:** `_id`, `ownerUserId` (`Users`), `entityType` (`driver|vehicle|operator|profile`), `entityId`, `documentCategory`, `storageProvider`, `storageBucket`, `storageObjectKey` (UUID key, never public URL), `originalFilenameSanitized`, `mimeType`, `sizeBytes`, `sha256Checksum`, `verificationStatus`, `reviewerUserId`, `reviewedAtUtc`, `rejectionReason`, `retentionUntilUtc`, `uploadedAtUtc`, `createdAt`, `updatedAt`.
- **Indexes:** `{ storageObjectKey: 1 }` (`unique`), `{ ownerUserId: 1, entityType: 1, createdAt: -1 }`, `{ entityType: 1, entityId: 1, verificationStatus: 1 }`, `{ verificationStatus: 1, uploadedAtUtc: 1 }`.

### 1.8 `RefreshSessions`
- **Fields:** `_id`, `userId` (`Users`), `tokenHash` (SHA-256), `tokenFamilyId`, `parentTokenHash`, `replacedByTokenHash`, `expiresAt`, `revokedAtUtc`, `revocationReason`, `reuseDetectedAtUtc`, `deviceMetadata` (`userAgent`, `ipMasked`), `createdAt`.
- **Indexes:** `{ tokenHash: 1 }` (`unique`), `{ userId: 1, revokedAtUtc: 1, expiresAt: 1 }`, `{ tokenFamilyId: 1 }`, `{ expiresAt: 1 }` (`expireAfterSeconds: 0` TTL).

### 1.9 `AuditLogs`
- **Fields:** `_id`, `actorUserId`, `actorRole`, `actionType`, `targetResource`, `targetId`, `safeMetadata`, `correlationId`, `result` (`success|failure|denied`), `timestampUtc`.
- **Indexes:** `{ timestampUtc: -1 }`, `{ actorUserId: 1, timestampUtc: -1 }`, `{ actionType: 1, timestampUtc: -1 }`, `{ targetResource: 1, targetId: 1, timestampUtc: -1 }`.

## 2. Preserved Future Collections (Phases 4–12)

Architectural designs remain preserved in [DATABASE_DESIGN.md](DATABASE_DESIGN.md) for `DemandForecasts`, `DriverAvailability`, `DriverLocationUpdates`, `PositioningRecommendations`, `RideRequests`, `Rides`, `RideParticipants`, `PoolingMatches`, `FareEstimates`, `ScheduledCommutes`, `ServiceDisruptions`, `Notifications`, `ChatThreads`, `ChatMessages`, `Reviews`, `SafetyReports`, and `SupportTickets`.

---

## Implemented Phase 4 Metro & Geospatial Collections

### 10. `MetroStations` ([MetroStation.model.ts](../server/src/models/MetroStation.model.ts))
- **Fields:** `stationCode` (uppercase, unique), `canonicalName`, `kannadaName`, `aliases[]`, `line` (`"purple"`), `corridorId`, `corridorOrder`, `isCorridorEndpoint`, `isLineTerminus`, `location` (`GeoJSON Point [lng, lat]`), `coordinatePrecision`, `operationalStatus`, `entrances[]` (OSM entrance `Point` nodes), `eastboundOffsetSecondsFromIdn`, `westboundOffsetSecondsFromWhtm`, `sourceRef`, `datasetVersion`, `reviewState` (`candidate | reviewed | approved | archived`), `version`, `lastVerifiedAtUtc`, `reviewedByAdminId`, `reviewedAtUtc`, `reviewReason`.
- **Indexes:** `{ stationCode: 1 }` unique, `{ location: "2dsphere" }`, `{ corridorId: 1, corridorOrder: 1 }` unique, `{ line: 1, reviewState: 1, operationalStatus: 1 }`, `{ aliases: 1 }`.

### 11. `PickupZones` ([PickupZone.model.ts](../server/src/models/PickupZone.model.ts))
- **Fields:** `zoneCode` (uppercase, unique), `stationId` (ref `MetroStation`), `stationCode`, `name`, `entranceReference`, `location` (`GeoJSON Point [lng, lat]`), `suggestedPickupType`, `vehicleSuitability[]`, `accessibilityNotes`, `capacity` (nullable until field verification), `parkingPermissions` (nullable), `accessConstraints` (nullable), `reviewStatus` (`candidate | reviewed | field_verified | rejected | deactivated`), `operationalStatus`, `provenance`, `sourceRef`, `datasetVersion`, `reviewedByAdminId`, `reviewedAtUtc`, `reviewReason`, `softDeactivatedAtUtc`.
- **Indexes:** `{ zoneCode: 1 }` unique, `{ location: "2dsphere" }`, `{ stationId: 1, reviewStatus: 1, operationalStatus: 1 }`, `{ stationCode: 1, reviewStatus: 1 }`, `{ reviewStatus: 1, updatedAt: -1 }`.

### 12. `MetroArrivalRecords` ([MetroArrivalRecord.model.ts](../server/src/models/MetroArrivalRecord.model.ts))
- **Fields:** `stationId`, `stationCode`, `direction`, `serviceDateIst`, `serviceId`, `scheduledTimeUtc`, `estimatedTimeUtc`, `observedTimeUtc`, `headwaySeconds`, `providerId`, `dataMode`, `confidence`, `freshnessExpiresAtUtc`, `ingestionRunId`, `dedupKey`, `sourceMetadata`.
- **Indexes:** `{ providerId: 1, dataMode: 1, dedupKey: 1 }` unique, `{ stationId: 1, direction: 1, serviceDateIst: 1, dataMode: 1 }`, TTL index on `{ freshnessExpiresAtUtc: 1 }` (`expireAfterSeconds: 2592000`).

### 13. `MetroSourceImports` ([MetroSourceImport.model.ts](../server/src/models/MetroSourceImport.model.ts))
- Tracks dry-run, apply, and rollback snapshots (`importRunId`, `sourceId`, `publisher`, `license`, `datasetVersion`, `archiveSha256`, `counts`, `quarantinedRecords[]`, `previousSnapshot`, `executedBy`, `executedAtUtc`).

### 14. `StationDemandObservations` ([StationDemandObservation.model.ts](../server/src/models/StationDemandObservation.model.ts))
- Upgraded in Phase 5 with 5-minute aligned UTC/IST buckets (`bucketMinutes: 5 | 15 | 30`), `targetUnit: "distinct_new_ride_requests"`, `coverageState`, `observationStatus`, `sourceId`, `availableAtUtc` (point-in-time finality guard), `revision`, and `importRunId`.
- **Indexes:** `{ dedupKey: 1 }` unique, `{ stationId: 1, windowStartUtc: -1, dataMode: 1 }`, `{ stationCode: 1, dataMode: 1, coverageState: 1, windowStartUtc: 1 }`, `{ importRunId: 1 }`.

### 15. `DemandForecasts` ([DemandForecast.model.ts](../server/src/models/DemandForecast.model.ts))
- Persists per-station cumulative 5/15/30-min predictions (`expectedRequests`, `lowerBound`, `upperBound`, `demandCategory`, `dataMode`, `dataQualityStatus`, `freshnessStatus`, `modelVersion`, `algorithm`, `explanationDrivers`, `computedAtUtc`, `validUntilUtc`).
- **Indexes:** Unique `{ stationId: 1, originUtc: 1, horizonMinutes: 1, modelVersion: 1, dataMode: 1 }`, query `{ stationCode: 1, dataMode: 1, horizonMinutes: 1, originUtc: -1 }`, corridor cache `{ corridorId: 1, dataMode: 1, horizonMinutes: 1, validUntilUtc: -1 }`, 30-day retention TTL `{ expiresAtUtc: 1 }` (`expireAfterSeconds: 0`).

### 16. `ForecastModels` ([ForecastModelRecord.model.ts](../server/src/models/ForecastModelRecord.model.ts))
- Mirrors validated ML artifact registry entries (`modelVersion` unique, `dataMode` `SIMULATED|REAL`, `artifactSha256`, `realOperationalEligible`, `metricsSummary`, `status`, admin activation audit metadata).

---

## Phase 6 Driver Positioning Collections

### 16. `DriverAvailability`
- Unique `driverProfileId` and `userId` indexes, plus partial unique `{ activeVehicleId: 1 }` across `{ status: { $in: ["available", "repositioning"] }, activeVehicleId: { $type: "objectId" } }` preventing duplicate concurrent vehicle activation across drivers.
- Atomic state machine (`offline | available | repositioning | temporarily_unavailable`), `dataMode` (`SIMULATED | REAL`), `declaredAvailableSeats` (`0..30`, capped server-side at approved vehicle seating capacity), `locationConsentGranted`, `lastHeartbeatUtc`, `expiresAtUtc`, `offlineReason`, and optimistic `version` field.

### 17. `DriverCurrentLocations`
- Unique `driverProfileId` and `userId` indexes plus `2dsphere` GeoJSON Point index `{ location: "2dsphere" }`.
- Tracks `source` (`gps | manual_fallback | simulated`), `manualStationCode`, `accuracyMeters`, `capturedAtUtc`, `receivedAtUtc`, `expiresAtUtc`, `isUncertain`, `qualityReason`, and monotonic `lastClientSequence`. Cleared immediately on offline transition or `DELETE /drivers/me/location`.

### 18. `StationSupplySnapshots`
- Unique compound index `{ stationCode: 1, horizonMinutes: 1, windowStartUtc: 1, dataMode: 1 }`.
- Tracks `presentVehicles`, `presentSeats`, `incomingCommittedVehicles`, `incomingCommittedSeats`, exclusions (`excludedStaleCount`, `excludedUnverifiedCount`, `excludedUncertainLocationCount`), explicit `coverageStatus` (`observed_population | partial | unknown`), `comparableDemandRequests`, `estimatedRequestServingCapacity`, `demandGapRequests` (nullable when unvalidated in `REAL` mode), and `unit: "requests_vs_estimated_service_capacity"`.

### 19. `PositioningPolicyVersions`
- Unique `versionTag`, active vs archived status, fail-closed `allowRealOperationalPositioning` (`false` default), normalized scoring weights (`demandGap`, `zoneQuality`, `capacityHeadroom`, `travelPenalty`, `stayPutBias`), TTL parameters, `cooldownSeconds`, `maxDeadheadMeters`, `assumedRequestsServedPerVehicle15m`, `validatedForRealOperations`, `simulatedZoneDefaultCapacity`, and admin audit metadata.

### 20. `PositioningRecommendations`
- Stores `driverProfileId`, `originUtc`, `horizonMinutes`, `dataMode`, `policyVersion`, `status` (`offered | accepted | declined | expired | cancelled | superseded`), `stayPutRecommended`, `stayPutReason`, ranked `candidates[]` with score breakdown, geodesic straight-line distances and `reasonCodes[]`, nullable `waitEstimate` interface (`available: false` prior to Phase 8), `inputSnapshotHash`, and `expiresAtUtc`.

### 21. `PositioningCommitments` & `ZoneAllocationCounters`
- `PositioningCommitments` enforces **at most one active commitment per driver** via partial unique index `{ driverProfileId: 1 }` with `{ active: true }`, plus partial unique `{ driverProfileId: 1, idempotencyKey: 1 }` for safe retries, `cooldownUntilUtc`, `allocatedSeats`, and arrival/cancel lifecycle fields.
- `ZoneAllocationCounters` maintains unique `{ zoneId, dataMode }` lease counts mutated via atomic compare-and-set (`activeCount < effectiveCapacity`) on standalone MongoDB without requiring multi-document transactions.

---

## Phase 7 Micro-Pooling & Fare Allocation Collections

### 22. `FarePolicyVersions` ([FarePolicyVersion.model.ts](../server/src/models/FarePolicyVersion.model.ts))
- Unique `versionTag`, `dataMode` (`SIMULATED | REAL`), `currency: "INR"`, `isFictionalSimulationTariff`, integer paise parameters (`baseFarePaise`, `baseDistanceMeters`, `perKmRatePaise`, `perMinuteDurationPaise`), `attributionMethod` (`segment_seat_proportional | equal_party_split`), `provenance`, `assumptions[]`, and immutable admin audit trail.

### 23. `PoolingPolicyVersions` ([PoolingPolicyVersion.model.ts](../server/src/models/PoolingPolicyVersion.model.ts))
- Unique `versionTag`, active status (`{ status: 1 }`), fail-closed `allowRealOperationalPooling` (`false` default), `regulatoryApprovalVerified` (`false` default), `maxGroupParties` (`3`), `maxVehiclePassengerSeats` (`3`), `simulatedPoolSeatsPerZoneWindow` (`9`), compatibility score threshold, detour caps, and admin reason metadata.

### 24. `PoolingIntents` ([PoolingIntent.model.ts](../server/src/models/PoolingIntent.model.ts))
- Passenger planning intents (`passengerUserId`, `dataMode`, `pickupStationCode`, `pickupZoneCode`, `destinationPoint` GeoJSON Point `[lng, lat]` redacted from public APIs/logs, coarse `destinationDisplayArea`, `partySize`, `requestedDepartureUtc`, `departureFlexMinutes`, `maxExtraDetourMinutes`, `maxExtraDetourMeters`, explicit `sharingOptIn`, `soloBaselineEstimate`, `state` `open|proposed|committed|cancelled|expired`, `active`, `intentVersion`, `expiresAtUtc`).
- **Indexes:** `{ passengerUserId: 1, active: 1, expiresAtUtc: 1 }`, `{ dataMode: 1, pickupZoneCode: 1, state: 1, requestedDepartureUtc: 1 }`, `{ destinationPoint: "2dsphere" }`, `{ active: 1, expiresAtUtc: 1 }`.

### 25. `PoolingProposals` & `FareEstimates` ([PoolingProposal.model.ts](../server/src/models/PoolingProposal.model.ts), [FareEstimate.model.ts](../server/src/models/FareEstimate.model.ts))
- `PoolingProposals` captures quote-versioned group proposals (`proposalCode` unique, `quoteVersion`, `state`, `compatibilityScore` breakdown, `reasonCodes[]`, sanitized `routeSummary.stops`, `fareSummary` with `quoteHash`, per-participant solo vs shared integer-paise quotes & consent states, and `consentDeadlineUtc`).
- `FareEstimates` persists auditable integer-paise per-stop segment breakdowns and `conservationVerified` invariant proof keyed by `{ proposalId: 1, quoteVersion: 1 }`.

### 26. `PoolingCapacityPools`, `PoolingCapacityHolds` & `PoolingIdempotencyRecords`
- `PoolingCapacityPools` (`{ poolKey, pickupZoneCode, dataMode }` unique) tracks atomic `activeReservedSeats` via compare-and-set without multi-doc transactions.
- `PoolingCapacityHolds` enforces **at most one active hold per intent or proposal** via partial unique indexes `{ intentIds: 1 }` (`active: true`) and `{ proposalId: 1 }` (`active: true`).
- `PoolingIdempotencyRecords` enforces unique `{ actorUserId: 1, operation: 1, idempotencyKey: 1 }` with payload checksum mismatch detection (`409 IDEMPOTENCY_PAYLOAD_MISMATCH`) and 24-hour TTL (`{ expiresAtUtc: 1 }`).

### 27. `RidePolicyVersions` & `RideIdempotencyRecords`
- `RidePolicyVersions` (`version` unique, partial unique `active: true` per `dataMode`) stores immutable simulated dispatch/pickup-code/chat TTLs, offer window (`45s`), request TTL (`600s`), pickup code TTL (`900s`), max pickup attempts (`5`), chat post-completion grace (`1800s`), weighted candidate scoring weights, and server-side `realOperationalAllowed` policy flag.
- `RideIdempotencyRecords` enforces unique `{ actorUserId: 1, operation: 1, idempotencyKey: 1 }` with `requestHash` payload conflict detection (`409`) and 24-hour MongoDB TTL cleanup.

### 28. `RideRequests`, `Rides` & `RideParticipants`
- `RideRequests`: Server-authoritative dispatch requests (`individual` or converted `pooled_proposal`), tracking `sourceProposalId` (sparse unique so at most one dispatch request can ever be created from a Phase 7 proposal), `participants[]` (with per-party `dispatchConsentAccepted`, `quoteHash`, `acceptedEstimatePaise`), `totalSeats`, immutable route/fare snapshots, `searchAttempts`, and `state` (`awaiting_dispatch_consent`, `searching`, `offer_pending`, `assigned`, `no_driver`, `cancelled`, `expired`, `superseded`). Partial unique `{ "participants.passengerUserId": 1 }` where `active: true` prevents concurrent conflicting open requests per rider.
- `Rides`: Authoritative live coordination aggregate with monotonic `version` CAS, `active` partial unique locks on `{ driverProfileId: 1 }` and `{ vehicleId: 1 }` (`active: true`), unique `rideRequestId` and sparse unique `sourceProposalId`, `originZone` / `orderedStops[]` itinerary, locked fare snapshot (`totalEstimatedPaise`), and `state` (`assigned`, `driver_en_route`, `driver_arrived`, `boarding`, `in_progress`, `completed`, `cancelled`, `interrupted`).
- `RideParticipants`: Unique `{ rideId: 1, passengerUserId: 1 }` + partial unique `{ passengerUserId: 1 }` (`active: true`) single-active-ride lock, tracking private `destinationPoint` (never serialized to co-riders/public sockets), immutable `agreedFarePaise`, ordered `stopOrder`, `boardingCodeIssuedAt`, `boardedAt`, `droppedOffAt`, and `state` (`expected`, `boarded`, `dropped_off`, `cancelled`, `no_show`).

### 29. `DriverOffers`, `PickupConfirmations` & `RideEvents`
- `DriverOffers`: Time-limited targeted driver offers (`offerExpiresAtUtc`) with dual partial unique active locks (`{ rideRequestId: 1 }` and `{ driverProfileId: 1 }` where `active: true`), scoring rationale breakdown (`scoringBreakdown`), distance/seat snapshot, and atomic CAS transition across `pending`, `accepted`, `declined`, `expired`, `superseded`.
- `PickupConfirmations`: Keyed HMAC-SHA256 boarding verification (`codeDigest`, `salt`, never storing plaintext OTP/6-digit codes) unique on `{ rideId: 1, rideParticipantId: 1 }`, enforcing constant-time compare (`crypto.timingSafeEqual`), `maxAttempts` (`5`) lockout, single-use `verifiedAt`, and 7-day MongoDB TTL (`expiresAtUtc`).
- `RideEvents`: Monotonically sequenced append-only timeline & telemetry ledger (`{ rideId: 1, sequence: 1 }` unique + sparse unique `eventKey`) capturing actor role, transition timestamps, conflict diagnostics, and audit correlation.

### 30. `ChatThreads`, `ChatMessages` & `Notifications`
- `ChatThreads`: Strictly 1-on-1 isolated threads unique on `{ rideId: 1, passengerUserId: 1 }` (`active` lock + `closedAtUtc` + 90-day TTL), preventing cross-passenger leakage during multi-party pooled trips.
- `ChatMessages`: Text-only (`<= 500` chars) persisted messages unique on `{ threadId: 1, senderUserId: 1, clientMessageId: 1 }` with 90-day TTL.
- `Notifications`: Owner-scoped (`userId`, `readAtUtc`, `category`, `eventKey` partial unique per user for reminder deduplication, `rideId`, `rideRequestId`) with 60-day TTL (`expiresAtUtc`).

### 31. `CommutePolicyVersions`, `ScheduledCommutes`, `CommuteOccurrences` & `CommuteExceptions`
- `CommutePolicyVersions`: Versioned `SIMULATED` scheduling rules (`defaultHorizonDays: 14`, `maxHorizonDays: 30`, `maxTemplateValidityDays: 90`, `matchingLeadMinutes: 45`, `dispatchLeadMinutes: 20`, `reverseDirectionMode: "planning_only"`, `allowRealOperationalCommutes: false`).
- `ScheduledCommutes`: Recurring commuter planning preferences (weekdays, local `HH:mm`, `Asia/Kolkata`, start/end dates, direction, corridor bay, private `destinationPoint` omitted from logs/public DTOs, `templateVersion`), never representing confirmed bookings.
- `CommuteOccurrences`: Bounded 14-day dated intentions unique on `{ occurrenceKey: 1 }` (`${commuteId}:${legLabel}:${localDate}`), tracking UTC instants alongside separate `serviceDateIst` rollover dates, version-bound quote/consent hashes, and per-participant unique partial downstream linkage `{ poolingIntentId: 1 }` and `{ rideRequestId: 1, passengerUserId: 1 }` (`RideRequest.participants[].sourceCommuteOccurrenceId` also uniquely constrained).
- `CommuteExceptions`: Explicit date exceptions unique on `{ scheduledCommuteId: 1, localDate: 1, legLabel: 1 }` (`skip` or single-date `override`).

### 32. `CommuteJobLeases` & `CommuteIdempotencyRecords`
- `CommuteJobLeases`: Singleton bounded scheduler tick lock (`jobKey: "commute_scheduler_tick"`) with CAS `ownerToken`, `leaseExpiresAtUtc`, `attemptCount`, and last run summary.
- `CommuteIdempotencyRecords`: Unique `{ actorUserId: 1, operation: 1, idempotencyKey: 1 }` with 24-hour TTL (`expiresAtUtc`).

## Phase 10 Collections (`Disruption-Aware Mobility`)

- `DisruptionPolicyVersions`: Active fail-closed policy (`allowRealOperational: false`, partial unique `{ active: 1 }`, max alternatives cap `<= 8`, stale notice window, distance fallback rules).
- `DisruptionSources`: Source registry (`bmrcl_authorized_feed`, `bmrcl_manual_notices`, `metropulse_sim_disruptions`), publisher metadata, terms/limitations, allowlisted hostnames, and poll outcome health (`lastPollOutcome`, `consecutiveFailures`).
- `ServiceDisruptions`: Versioned incident records separating `dataMode` (`SIMULATED` vs `REAL`), `provenance`, `verificationStatus`, and `lifecycleState` (`draft`..`superseded`), indexed on `{ dedupKey: 1 }` (unique), `{ dataMode: 1, sourceKey: 1, upstreamEventId: 1 }` (partial unique), and corridor effective intervals, with conflict flags preventing silent resurrection.
- `DisruptionRevisions`: Immutable snapshot revision ledger keyed uniquely by `(disruptionId, revisionNumber)`.
- `DisruptionAssessments`: Impact classification records (`affected`, `possibly_affected`, `unaffected_within_known_scope`, `unknown`) bound to `disruptionRevisionDigest`.
- `DisruptionAlternatives`: Bounded (`<= 8`) review-only alternative station/zone recommendations referencing exact `quoteHash` and `disruptionRevisionDigest`.
- `DisruptionJobLeases`, `DisruptionDeliveries` (unique `eventKey` idempotent cross-phase notifications), and `DisruptionIdempotencyRecords` (24-hour TTL).
- `Notifications.category` extended cleanly with `"disruption"`, and `DemandForecasts` supports optional `disruptionContext`.

## Phase 11 Collections (`Driver & Operator Analytics`)

- `DriverAvailabilityIntervals`: Forward-looking driver availability session log opened/shifted/closed by `availability.service.ts` and `eligibility.service.ts` (`driverProfileId`, `userId`, `operatorId`, `vehicleId`, `dataMode`, `status`, `startedAtUtc`, `endedAtUtc`, `expiresAtUtc`, `endReason`, `active`, `version`) supporting accurate historical utilization without backfilling fake pre-Phase 11 telemetry.
- `AnalyticsMetricDefinitionVersions`: Versioned KPI registry (`analytics-metrics/v1.0.0`, `timezoneDefault: "Asia/Kolkata"`, `maxQueryDays: 90`, `kAnonymityMin: 5`, formulas, numerators, denominators, units, missing-data rules).
- `AnalyticsRollups`: Privacy-safe materialized daily/weekly aggregates keyed uniquely by `canonicalKey` (`metricVersion|scopeType|scopeId|dataMode|granularity|serviceDateIst|stationCode|horizon`), indexed on `{ scopeType, scopeId, dataMode, granularity, windowStartUtc }` and `{ dataMode, granularity, serviceDateIst, stationCode }`.
- `AnalyticsJobLeases`, `AnalyticsReconciliationRuns` & `AnalyticsDataQualityIssues`: Singleton CAS worker lease (`180s` lease, `120s` interval), audited dry-run/live execution history, and deduplicated data-quality ledger (`negative_duration`, `missing_event_pair`, `missing_fare_coverage`, `open_stale_interval`).


## Phase 12 local safety preview

SafetyPreferences is per account. TrustedContacts has unique active owner/digest and owner/slot indexes. TripShareGrants has a unique digest and lifecycle indexes for owner, ride, contact, deadlines and retention. SafetyAssistanceEvents and SafetyDeliveries separate local event and per-channel outcome. SafetyReports and SupportTickets use owner and review indexes. SafetyPolicyVersions, SafetyJobLeases and SafetyIdempotencyRecords hold policy, worker coordination and unique actor/operation/key reservations. TTL cleanup is asynchronous. Report and ticket retention dates require manual review. No automatic case purge is enabled.

See the [design](TRUST_SAFETY_DESIGN.md) and [verification report](PHASE_12_IMPLEMENTATION.md).
