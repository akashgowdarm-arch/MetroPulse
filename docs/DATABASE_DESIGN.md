# MetroPulse — Database Design

## 1. Storage Standards & Conventions

- **Database Engine:** MongoDB (`metropulse_dev` for development, `metropulse` for future production).
- **Monetary Values:** Stored exclusively as **integer paise** (`1 INR = 100 paise`) to eliminate floating-point rounding drift.
- **Timestamps:** Stored in **UTC** (`ISODate`); formatted to `Asia/Kolkata` (`UTC+05:30`) at presentation boundaries.
- **Geospatial:** GeoJSON `{ type: "Point", coordinates: [longitude, latitude] }` with `2dsphere` indexes.
- **Privacy:** Precise residential addresses must never be returned in public or driver-discovery queries. Location telemetry has strict TTL retention.

> **Phase 1 Scope:** No application business models are instantiated yet; this document defines the preliminary schema architecture for Phase 2 implementation.

## 2. Preliminary Entity Relationship Diagram

```mermaid
erDiagram
    USERS ||--o| DRIVER_PROFILES : "has"
    USERS ||--o{ REFRESH_SESSIONS : "holds"
    USERS ||--o{ RIDE_REQUESTS : "submits"
    USERS ||--o{ SCHEDULED_COMMUTES : "schedules"
    DRIVER_PROFILES ||--o{ VEHICLES : "operates"
    DRIVER_PROFILES ||--o| DRIVER_AVAILABILITY : "publishes"
    DRIVER_PROFILES ||--o{ DRIVER_LOCATION_UPDATES : "emits"
    DRIVER_PROFILES ||--o{ POSITIONING_RECOMMENDATIONS : "receives"
    DRIVER_PROFILES ||--o{ VERIFICATION_DOCUMENTS : "uploads"
    MOBILITY_OPERATORS ||--o{ OPERATOR_MEMBERSHIPS : "enrolls"
    DRIVER_PROFILES ||--o{ OPERATOR_MEMBERSHIPS : "joins"
    METRO_STATIONS ||--o{ PICKUP_ZONES : "contains"
    METRO_STATIONS ||--o{ METRO_ARRIVAL_RECORDS : "logs"
    METRO_STATIONS ||--o{ STATION_DEMAND_OBSERVATIONS : "records"
    METRO_STATIONS ||--o{ DEMAND_FORECASTS : "predicts"
    METRO_STATIONS ||--o{ SERVICE_DISRUPTIONS : "affected_by"
    RIDE_REQUESTS ||--o| FARE_ESTIMATES : "prices"
    RIDE_REQUESTS ||--o{ POOLING_MATCHES : "candidate_for"
    RIDES ||--o{ RIDE_PARTICIPANTS : "carries"
    RIDES ||--o| CHAT_THREADS : "opens"
    CHAT_THREADS ||--o{ CHAT_MESSAGES : "contains"
    RIDES ||--o{ REVIEWS : "receives"
    RIDES ||--o{ SAFETY_REPORTS : "flagged_in"
    USERS ||--o{ SUPPORT_TICKETS : "opens"
    USERS ||--o{ NOTIFICATIONS : "receives"
    USERS ||--o{ AUDIT_LOGS : "triggers"
```

## 3. Collection Specifications (29 Collections)

### Identity, Auth & Fleet

1. **`Users`**
   - *Purpose:* Core authentication and account identity across all roles.
   - *Primary Fields:* `_id`, `fullName`, `email`, `phone`, `passwordHash`, `role` (`passenger|driver|operator|admin`), `status` (`active|suspended|pending`), `emergencyContacts[]`, `createdAt`, `updatedAt`.
   - *Relationships:* 1:1 optional `DriverProfiles`; 1:N `RefreshSessions`, `Notifications`.
   - *Ownership:* Self-owned profile; admin-only role/status mutations.
   - *Indexes:* `{ email: 1 }` unique, `{ phone: 1 }` unique, `{ role: 1, status: 1 }`.
   - *Validation:* Zod-validated email/E.164 phone; bcrypt cost >= 10; admins cannot register via public signup.
   - *Retention:* Retained while account active; anonymized/soft-deleted on erasure request (excluding legal/safety audit refs).

2. **`RefreshSessions`**
   - *Purpose:* Track revocable JWT refresh token families.
   - *Primary Fields:* `_id`, `userId`, `tokenHash`, `deviceInfo`, `ipAddress`, `expiresAt`, `revokedAt`, `createdAt`.
   - *Relationships:* N:1 `Users`.
   - *Ownership:* User-owned; revocable by user or admin.
   - *Indexes:* `{ tokenHash: 1 }` unique, `{ userId: 1, revokedAt: 1 }`, TTL `{ expiresAt: 1 }` (`expireAfterSeconds: 0`).
   - *Validation:* Store SHA-256 hash of refresh token, never plaintext token.
   - *Retention:* Auto-purged via MongoDB TTL index at expiration.

3. **`DriverProfiles`**
   - *Purpose:* Driver-specific operational and verification status.
   - *Primary Fields:* `_id`, `userId`, `licenseNumberMasked`, `verificationStatus` (`unverified|pending|verified|rejected`), `activeVehicleId`, `ratingAvg`, `completedTrips`, `idleMinutesTotal`, `createdAt`.
   - *Relationships:* 1:1 `Users`; 1:N `Vehicles`, `VerificationDocuments`.
   - *Ownership:* Driver reads/updates permitted fields; admin approves `verificationStatus`.
   - *Indexes:* `{ userId: 1 }` unique, `{ verificationStatus: 1 }`.
   - *Validation:* Driving license format check; verification status transitions logged in `AuditLogs`.
   - *Retention:* Retained for operational and regulatory compliance history.

4. **`Vehicles`**
   - *Purpose:* Auto-rickshaws, cabs, and shared shuttles operated by drivers/operators.
   - *Primary Fields:* `_id`, `ownerUserId`, `operatorId`, `vehicleType` (`auto|cab|shuttle`), `registrationNumber`, `passengerCapacity`, `poolingAuthorized`, `status`, `createdAt`.
   - *Relationships:* N:1 `DriverProfiles` / `MobilityOperators`.
   - *Ownership:* Driver or owning `MobilityOperator`; admin verification.
   - *Indexes:* `{ registrationNumber: 1 }` unique, `{ ownerUserId: 1 }`, `{ operatorId: 1 }`.
   - *Validation:* `passengerCapacity` integer >= 1 and <= 30; `poolingAuthorized` boolean verified before pooling eligibility.
   - *Retention:* Retained while vehicle active; archived on deactivation.

5. **`MobilityOperators`**
   - *Purpose:* Shared-shuttle operators, fleet coordinators, and future enterprise/campus transport entities.
   - *Primary Fields:* `_id`, `adminUserId`, `organizationName`, `operatorType` (`shuttle_fleet|corporate|campus`), `corridorFocus`, `verificationStatus`, `createdAt`.
   - *Relationships:* 1:N `OperatorMemberships`, `Vehicles`.
   - *Ownership:* Operator admin user; platform admin approves verification.
   - *Indexes:* `{ adminUserId: 1 }`, `{ verificationStatus: 1 }`.
   - *Validation:* Non-empty organization name and verified primary contact.
   - *Retention:* Retained across active commercial/pilot agreements.

6. **`OperatorMemberships`**
   - *Purpose:* Associates independent or fleet drivers with a mobility operator.
   - *Primary Fields:* `_id`, `operatorId`, `driverId`, `status` (`invited|active|revoked`), `joinedAt`, `revokedAt`.
   - *Relationships:* N:1 `MobilityOperators`, N:1 `DriverProfiles`.
   - *Ownership:* Managed by operator admin and consented by driver.
   - *Indexes:* `{ operatorId: 1, driverId: 1 }` unique, `{ driverId: 1, status: 1 }`.
   - *Validation:* Driver cannot hold conflicting active exclusive shuttle shifts simultaneously.
   - *Retention:* Historical membership kept for operator audit trails.

### Metro Corridor & Intelligence

7. **`MetroStations`**
   - *Purpose:* Canonical Namma Metro station registry (starting with 16 Purple Line pilot stations).
   - *Primary Fields:* `_id`, `stationCode`, `name`, `line` (`purple`), `stationOrder`, `location` (GeoJSON Point), `nearbyDestinations[]`, `serviceStatus`, `sourceReference`, `lastVerifiedAt`.
   - *Relationships:* 1:N `PickupZones`, `MetroArrivalRecords`, `DemandForecasts`.
   - *Ownership:* Platform admin managed; publicly readable.
   - *Indexes:* `{ stationCode: 1 }` unique, `{ location: "2dsphere" }`, `{ line: 1, stationOrder: 1 }`.
   - *Validation:* Valid WGS84 `[lng, lat]` coordinates; non-empty `sourceReference`.
   - *Retention:* Permanent master reference data.

8. **`PickupZones`**
   - *Purpose:* Designated last-mile auto/shuttle boarding bays around metro station gates.
   - *Primary Fields:* `_id`, `stationId`, `zoneName`, `gateReference`, `location` (GeoJSON Point), `maxQueueCapacity`, `accessibleForAuto`, `accessibleForShuttle`, `active`.
   - *Relationships:* N:1 `MetroStations`.
   - *Ownership:* Admin managed; readable by drivers, operators, passengers.
   - *Indexes:* `{ location: "2dsphere" }`, `{ stationId: 1, active: 1 }`.
   - *Validation:* `maxQueueCapacity >= 1`.
   - *Retention:* Permanent reference data.

9. **`MetroArrivalRecords`**
   - *Purpose:* Scheduled, historical, simulated, or future live train arrival timestamps per station.
   - *Primary Fields:* `_id`, `stationId`, `direction` (`eastbound_whitefield|westbound_challaghatta`), `arrivalTimeUtc`, `headwaySeconds`, `provenance` (`live|scheduled|estimated|historical|simulated`), `sourceRef`, `recordedAt`.
   - *Relationships:* N:1 `MetroStations`.
   - *Ownership:* System ingestion pipeline.
   - *Indexes:* `{ stationId: 1, arrivalTimeUtc: -1 }`, `{ provenance: 1, arrivalTimeUtc: -1 }`, TTL `{ recordedAt: 1 }` (90 days for high-volume logs).
   - *Validation:* Explicit `provenance` enum required on every record.
   - *Retention:* 90 days rolling TTL for raw arrival events; aggregated stats retained longer.

10. **`StationDemandObservations`**
    - *Purpose:* Observed last-mile ride demand and supply snapshots per station time bucket.
    - *Primary Fields:* `_id`, `stationId`, `bucketStartUtc`, `bucketMinutes`, `rideRequestsCount`, `preBookedCount`, `availableDriversCount`, `availableSeatsCount`, `fulfilledCount`, `cancelledCount`, `dataSource` (`observed|simulated`).
    - *Relationships:* N:1 `MetroStations`.
    - *Ownership:* System aggregation service.
    - *Indexes:* `{ stationId: 1, bucketStartUtc: -1 }` unique compound, `{ dataSource: 1 }`.
    - *Validation:* Non-negative integer counts; `dataSource` mandatory.
    - *Retention:* 18–24 months for seasonality & ML evaluation.

11. **`DemandForecasts`**
    - *Purpose:* Persisted ML predictions per station and horizon (5, 15, 30 min).
    - *Primary Fields:* `_id`, `stationId`, `generatedAtUtc`, `targetHorizonMinutes` (`5|15|30`), `expectedRequests`, `demandSupplyGap`, `uncertaintyLow`, `uncertaintyHigh`, `demandCategory` (`low|moderate|high|surge`), `modelVersion`, `provenance` (`estimated|simulated`).
    - *Relationships:* N:1 `MetroStations`.
    - *Ownership:* Forecasting module / ML service.
    - *Indexes:* `{ stationId: 1, targetHorizonMinutes: 1, generatedAtUtc: -1 }`, TTL `{ generatedAtUtc: 1 }` (30 days for operational forecasts).
    - *Validation:* `uncertaintyLow <= expectedRequests <= uncertaintyHigh`; `modelVersion` required.
    - *Retention:* 30 days TTL for raw forecast cache (evaluation snapshots archived separately).

### Driver Availability & Positioning

12. **`DriverAvailability`**
    - *Purpose:* Current online/offline status, remaining seats, and mode for active drivers.
    - *Primary Fields:* `_id`, `driverId`, `vehicleId`, `status` (`offline|available|en_route_station|on_trip`), `availableSeats`, `currentLocation` (GeoJSON Point), `targetStationId`, `acceptsPooling`, `lowNetworkMode`, `updatedAt`.
    - *Relationships:* 1:1 `DriverProfiles`; optional N:1 `MetroStations`.
    - *Ownership:* Driver updates own record; system adjusts `on_trip`/`availableSeats`.
    - *Indexes:* `{ driverId: 1 }` unique, `{ currentLocation: "2dsphere" }`, `{ status: 1, updatedAt: -1 }`.
    - *Validation:* `availableSeats >= 0` and `<= vehicle.passengerCapacity`.
    - *Retention:* Live state document; stale records auto-marked offline after inactivity threshold.

13. **`DriverLocationUpdates`**
    - *Purpose:* Bounded short-term telemetry stream for active trip tracking and throttled positioning.
    - *Primary Fields:* `_id`, `driverId`, `rideId`, `location` (GeoJSON Point), `speedKmph`, `heading`, `recordedAt`.
    - *Relationships:* N:1 `DriverProfiles`; optional N:1 `Rides`.
    - *Ownership:* Driver device ingestion; strictly private to active ride participants and authorized admins.
    - *Indexes:* `{ driverId: 1, recordedAt: -1 }`, TTL `{ recordedAt: 1 }` (`expireAfterSeconds: 604800` — 7 days max!).
    - *Validation:* Throttled ingestion interval; WGS84 bounds validation.
    - *Retention:* **Strict 7-day TTL deletion** to uphold location data privacy.

14. **`PositioningRecommendations`**
    - *Purpose:* Explainable station/pickup-zone recommendations issued to drivers.
    - *Primary Fields:* `_id`, `driverId`, `recommendedStationId`, `pickupZoneId`, `estimatedTravelMinutes`, `expectedWaitMinutes`, `confidenceScore`, `reasonSummary`, `status` (`offered|accepted|dismissed|expired`), `expiresAt`, `createdAt`.
    - *Relationships:* N:1 `DriverProfiles`, `MetroStations`, `PickupZones`.
    - *Ownership:* Positioning engine creates; driver updates `accepted|dismissed`.
    - *Indexes:* `{ driverId: 1, createdAt: -1 }`, `{ recommendedStationId: 1, status: 1 }`, TTL `{ expiresAt: 1 }` (or 30-day archive).
    - *Validation:* `confidenceScore` in `[0, 1]`; never promises guaranteed earnings.
    - *Retention:* 30 days for anti-herding audit and recommendation quality review.

### Ride Lifecycle & Micro-Pooling

15. **`RideRequests`**
    - *Purpose:* Passenger requests for individual or shared last-mile rides from/to a station.
    - *Primary Fields:* `_id`, `passengerId`, `stationId`, `pickupPoint` (GeoJSON Point), `dropoffPoint` (GeoJSON Point), `pickupLabel`, `dropoffLabel`, `requestedMode` (`solo|shared`), `seatsNeeded`, `maxDetourMinutes`, `status` (`open|matching|assigned|cancelled|expired`), `requestedDepartureUtc`, `createdAt`.
    - *Relationships:* N:1 `Users`, `MetroStations`; 1:1 `FareEstimates`.
    - *Ownership:* Passenger creates/cancels own request; matching engine reads.
    - *Indexes:* `{ passengerId: 1, status: 1 }`, `{ pickupPoint: "2dsphere" }`, `{ stationId: 1, status: 1, requestedDepartureUtc: 1 }`.
    - *Validation:* `seatsNeeded >= 1`; `dropoffLabel` sanitized; never expose home tags publicly.
    - *Retention:* 12 months for operational analytics; PII scrubbed on user deletion.

16. **`Rides`**
    - *Purpose:* Confirmed active or completed trips (solo or pooled).
    - *Primary Fields:* `_id`, `driverId`, `vehicleId`, `stationId`, `rideType` (`solo|pooled|shuttle`), `status` (`accepted|arriving|in_progress|completed|cancelled`), `totalFarePaise`, `driverEarningsPaise`, `platformFeePaise`, `startedAtUtc`, `completedAtUtc`, `shareTokenHash`, `createdAt`.
    - *Relationships:* N:1 `DriverProfiles`, `Vehicles`, `MetroStations`; 1:N `RideParticipants`, `Reviews`, `SafetyReports`.
    - *Ownership:* Assigned driver & participating passengers; admin audit access.
    - *Indexes:* `{ driverId: 1, status: 1 }`, `{ stationId: 1, createdAt: -1 }`, `{ status: 1 }`.
    - *Validation:* All monetary fields non-negative integers in paise (`Number.isInteger`).
    - *Retention:* 3 years for financial/dispute auditability (anonymized if account erased).

17. **`RideParticipants`**
    - *Purpose:* Links passengers and their individual pickup/drop segments and fare shares to a `Rides` record.
    - *Primary Fields:* `_id`, `rideId`, `requestId`, `passengerId`, `seatsBooked`, `fareSharePaise`, `pickupPinHash`, `boardedAtUtc`, `droppedAtUtc`, `participantStatus` (`confirmed|boarded|dropped|cancelled`).
    - *Relationships:* N:1 `Rides`, `RideRequests`, `Users`.
    - *Ownership:* Passenger and assigned driver (only current ride context).
    - *Indexes:* `{ rideId: 1, passengerId: 1 }` unique, `{ passengerId: 1, participantStatus: 1 }`.
    - *Validation:* Sum of `seatsBooked` must not exceed `vehicle.passengerCapacity`; `fareSharePaise` integer >= 0.
    - *Retention:* Follows parent `Rides` retention.

18. **`PoolingMatches`**
    - *Purpose:* Candidate shared-ride groupings with explainable compatibility scoring and consent tracking.
    - *Primary Fields:* `_id`, `stationId`, `requestIds[]`, `compatibilityScore`, `estimatedDetourMinutes`, `fareSplitPaise[]`, `passengerConsents[]`, `driverDecision` (`pending|accepted|rejected`), `expiresAtUtc`, `createdAt`.
    - *Relationships:* N:M `RideRequests`; N:1 `MetroStations`.
    - *Ownership:* Pooling engine creates; involved passengers record consent; driver accepts/rejects.
    - *Indexes:* `{ stationId: 1, createdAt: -1 }`, TTL `{ expiresAtUtc: 1 }` (`expireAfterSeconds: 2592000` — 30 days).
    - *Validation:* `compatibilityScore` in `[0, 100]`; **all passengers must consent** before `Rides` creation.
    - *Retention:* 30 days for pooling quality evaluation.

19. **`FareEstimates`**
    - *Purpose:* Transparent itemized fare breakdowns before trip confirmation.
    - *Primary Fields:* `_id`, `requestId`, `baseFarePaise`, `distanceFarePaise`, `poolingDiscountPaise`, `estimatedTotalPaise`, `estimatedDistanceMeters`, `currency` (`INR`), `validUntilUtc`, `createdAt`.
    - *Relationships:* 1:1 `RideRequests`.
    - *Ownership:* Passenger who owns `RideRequests`.
    - *Indexes:* `{ requestId: 1 }` unique, TTL `{ validUntilUtc: 1 }` (7 days after expiry).
    - *Validation:* Integer paise only; `currency === "INR"`.
    - *Retention:* 7 days after validity window unless attached to completed ride.

20. **`ScheduledCommutes`**
    - *Purpose:* Recurring office and college last-mile commute schedules.
    - *Primary Fields:* `_id`, `passengerId`, `stationId`, `daysOfWeek[]`, `departureTimeLocal` (`HH:mm` in `Asia/Kolkata`), `direction` (`from_station|to_station`), `destinationZoneLabel`, `preferPooling`, `active`, `createdAt`.
    - *Relationships:* N:1 `Users`, `MetroStations`.
    - *Ownership:* Passenger owns and toggles active status.
    - *Indexes:* `{ passengerId: 1, active: 1 }`, `{ stationId: 1, active: 1 }`.
    - *Validation:* `daysOfWeek` subset of `[0..6]`; `departureTimeLocal` strict `HH:mm` regex.
    - *Retention:* Retained while active; deleted on user removal.

### Operations, Comms, Trust & Safety

21. **`ServiceDisruptions`**
    - *Purpose:* Metro delays, line curtailments, weather alerts, or road blocks affecting last-mile demand.
    - *Primary Fields:* `_id`, `affectedStationIds[]`, `line`, `severity` (`info|moderate|severe`), `title`, `description`, `sourceRef`, `activeFromUtc`, `activeUntilUtc`, `createdByAdminId`.
    - *Relationships:* N:M `MetroStations`; N:1 `Users` (admin).
    - *Ownership:* Admin/ingestion pipeline creates; publicly readable by affected users.
    - *Indexes:* `{ activeFromUtc: 1, activeUntilUtc: 1 }`, `{ affectedStationIds: 1 }`.
    - *Validation:* `activeUntilUtc > activeFromUtc`; valid `sourceRef`.
    - *Retention:* Retained for historical ML disruption feature engineering.

22. **`Notifications`**
    - *Purpose:* In-app/push/low-network alerts for ride status, positioning, and disruptions.
    - *Primary Fields:* `_id`, `userId`, `category` (`ride|positioning|disruption|safety|system`), `title`, `body`, `readAtUtc`, `createdAt`.
    - *Relationships:* N:1 `Users`.
    - *Ownership:* Recipient user only.
    - *Indexes:* `{ userId: 1, readAtUtc: 1, createdAt: -1 }`, TTL `{ createdAt: 1 }` (60 days).
    - *Validation:* Bounded body length <= 500 chars for low-network delivery.
    - *Retention:* 60 days TTL.

23. **`ChatThreads`**
    - *Purpose:* Scoped communication channel for an active ride between driver and passengers.
    - *Primary Fields:* `_id`, `rideId`, `participantUserIds[]`, `status` (`open|closed`), `closedAtUtc`, `createdAt`.
    - *Relationships:* 1:1 `Rides`; 1:N `ChatMessages`.
    - *Ownership:* Restricted strictly to `participantUserIds`.
    - *Indexes:* `{ rideId: 1 }` unique, `{ participantUserIds: 1 }`.
    - *Validation:* Automatically closes after ride completion + grace period.
    - *Retention:* 30–90 days post-trip for safety dispute review.

24. **`ChatMessages`**
    - *Purpose:* Individual text/quick-preset messages inside a ride chat thread.
    - *Primary Fields:* `_id`, `threadId`, `senderId`, `body`, `messageType` (`text|preset`), `sentAtUtc`.
    - *Relationships:* N:1 `ChatThreads`, `Users`.
    - *Ownership:* Sender must belong to `thread.participantUserIds`.
    - *Indexes:* `{ threadId: 1, sentAtUtc: 1 }`, TTL `{ sentAtUtc: 1 }` (90 days).
    - *Validation:* Sanitized plain text <= 500 chars (XSS prevention).
    - *Retention:* 90 days TTL unless locked by a `SafetyReports` hold.

25. **`Reviews`**
    - *Purpose:* Post-trip passenger/driver ratings and structured feedback.
    - *Primary Fields:* `_id`, `rideId`, `reviewerId`, `revieweeId`, `rating`, `tags[]`, `comment`, `createdAt`.
    - *Relationships:* N:1 `Rides`, `Users`.
    - *Ownership:* Reviewer creates once per ride; moderated by admin.
    - *Indexes:* `{ rideId: 1, reviewerId: 1 }` unique, `{ revieweeId: 1, createdAt: -1 }`.
    - *Validation:* Integer `rating` in `[1..5]`; sanitized comment <= 500 chars.
    - *Retention:* Retained for reputation scoring; anonymized on deletion.

26. **`VerificationDocuments`**
    - *Purpose:* Metadata pointers to private Supabase Storage objects for driver/vehicle KYC.
    - *Primary Fields:* `_id`, `driverId`, `documentType` (`driving_license|rc_book|permit|profile_photo|vehicle_photo`), `storageBucket`, `storagePath`, `reviewStatus` (`pending|approved|rejected`), `reviewedByAdminId`, `rejectionReason`, `submittedAtUtc`.
    - *Relationships:* N:1 `DriverProfiles`, `Users` (admin).
    - *Ownership:* Driver submits own docs; **strictly admin-only review**; never publicly listed.
    - *Indexes:* `{ driverId: 1, documentType: 1 }`, `{ reviewStatus: 1, submittedAtUtc: 1 }`.
    - *Validation:* Allowed MIME types (`image/jpeg`, `image/png`, `application/pdf`) and max size enforced before upload.
    - *Retention:* Retained per legal/KYC policy; purged upon verified offboarding window.

27. **`SafetyReports`**
    - *Purpose:* Incident reports, SOS escalations (with explicit non-police-dispatch notice), and safety holds.
    - *Primary Fields:* `_id`, `rideId`, `reporterId`, `reportedUserId`, `severity` (`low|medium|high|critical`), `category`, `description`, `status` (`open|investigating|resolved`), `assignedAdminId`, `createdAt`.
    - *Relationships:* N:1 `Rides`, `Users`.
    - *Ownership:* Reporter submits; strictly admin safety team reads/updates.
    - *Indexes:* `{ status: 1, severity: -1, createdAt: -1 }`, `{ rideId: 1 }`.
    - *Validation:* Non-empty category and description; triggers immediate admin alert queue on `high|critical`.
    - *Retention:* Long-term legal/safety archive (excluded from short TTLs).

28. **`SupportTickets`**
    - *Purpose:* Fare disputes, app issues, and general commuter/driver support requests.
    - *Primary Fields:* `_id`, `userId`, `rideId`, `subject`, `description`, `status` (`open|in_progress|resolved|closed`), `createdAt`, `updatedAt`.
    - *Relationships:* N:1 `Users`; optional N:1 `Rides`.
    - *Ownership:* User views/replies to own ticket; admin manages resolution.
    - *Indexes:* `{ userId: 1, status: 1 }`, `{ status: 1, updatedAt: -1 }`.
    - *Validation:* Sanitized subject/description lengths.
    - *Retention:* 12–24 months post-closure.

29. **`AuditLogs`**
    - *Purpose:* Immutable security and administrative action trail.
    - *Primary Fields:* `_id`, `actorUserId`, `actorRole`, `action`, `targetCollection`, `targetId`, `metadata`, `ipAddress`, `createdAt`.
    - *Relationships:* N:1 `Users`.
    - *Ownership:* Append-only system log; readable only by administrators.
    - *Indexes:* `{ actorUserId: 1, createdAt: -1 }`, `{ targetCollection: 1, targetId: 1 }`, `{ createdAt: -1 }`.
    - *Validation:* No secrets, passwords, or raw tokens permitted in `metadata`.
    - *Retention:* Minimum 12 months immutable retention.
