# MetroPulse — Intelligent Driver Positioning Design

## 1. Design Goal

Provide **optional, explainable positioning guidance** to independent auto-rickshaw drivers and shared-shuttle operators so vehicle capacity aligns proactively with anticipated station exit surges—without creating artificial herd congestion at a single high-demand station.

> **Earnings Disclaimer:** MetroPulse never guarantees driver income. Recommendations represent estimated demand-supply balance signals with explicit confidence indicators.

## 2. Scoring Signals

For each candidate `(driver, station, pickupZone)`:
1. **Predicted Station Demand:** Expected requests in the 15-minute horizon (`expected_requests_15m`).
2. **Existing Supply & Inbound Capacity:** Drivers currently queued at the station + drivers already `en_route_station` toward that station (seats weighted).
3. **Demand-Supply Gap:** `net_gap = expected_requests_15m - effective_nearby_seat_supply`.
4. **Driver Travel Time & Deadhead Distance:** Road-network/haversine travel estimate from driver's current GeoJSON location to the pickup zone.
5. **Pickup Zone Capacity:** Physical bay cap (`PickupZones.maxQueueCapacity`) to prevent spillover onto metro station approach roads.
6. **Expected Waiting Time & Forecast Confidence:** Derived from metro arrival window + model uncertainty interval.

## 3. Anti-Herding & Stability Safeguards

| Safeguard | Mechanism |
| :--- | :--- |
| **Allocation Reservation Cap** | Each `PositioningRecommendations` offer reserves a virtual slot (`pending`/`accepted`); once `station_gap` is covered, additional drivers are routed to the next undersupplied station (e.g., Hoodi instead of over-saturating KR Puram). |
| **Hysteresis / Cooldown Window** | Prevents flip-flopping recommendations every 30 seconds; minimum 8-minute stability window unless a major metro disruption occurs. |
| **Deadhead Guardrail** | Suppresses recommendations where travel time exceeds expected waiting savings or distance exceeds configurable corridor threshold (e.g., > 4.5 km deadhead). |
| **Optionality & Low-Network Mode** | Drivers can ignore or dismiss recommendations without penalty; low-network devices receive concise text summaries (station, gate, ETA, confidence). |

## 4. Driver Positioning Workflow

```mermaid
flowchart TD
    TRIG["Periodic / Event Trigger\n(New Forecast or Driver Goes Available)"] --> SUPPLY["Aggregate Active Supply\n(Queued + En-Route Drivers & Seats)"]
    SUPPLY --> GAP["Compute Net Demand-Supply Gap\nPer Station & Pickup Zone"]
    GAP --> FILTER["Apply Driver Constraints\n(Distance <= Max Deadhead | Zone Capacity Open)"]
    FILTER --> ALLOC["Allocation Balancer\n(Cap Concurrent Offers to Prevent Oversupply)"]
    ALLOC --> CHECK{"Meaningful Net Gain\nOver Current Location?"}
    CHECK -- "No" --> HOLD["Advise Hold Current Position\n(Avoid Unnecessary Movement)"]
    CHECK -- "Yes" --> REC["Emit Explainable Recommendation\n(Station, Gate, Confidence, Cooldown)"]
    REC --> RESP{"Driver Decision\n(Optional)"}
    RESP -- "Accepted" --> ENROUTE["Update Driver Status: repositioning\nAtomic ZoneAllocationCounter Reserve"]
    RESP -- "Dismissed / Expired" --> RELEASE["Release Reserved Slot for Next Driver"]
```

## 5. Implemented Phase 6 Architecture & Guardrails

- **Standalone MongoDB Concurrency Control:** `PositioningCommitments` enforces at most one active commitment per driver via partial unique index (`{ driverProfileId: 1 }` where `active: true`), while `ZoneAllocationCounters` performs atomic `findOneAndUpdate({ zoneId, dataMode, activeCount: { $lt: effectiveCapacity } }, { $inc: { activeCount: 1 } })` with immediate compensating rollback on error/conflict.
- **Comparable Units & Honest Absence:** Demand is strictly `distinct_new_ride_requests`, vehicle supply counts `presentVehicles`/`presentSeats`/`incomingCommittedVehicles`, linked only via explicit policy-governed `assumedRequestsServedPerVehicle15m` (`null` / `"unknown"` when unvalidated in `REAL` mode). `waitEstimate` keeps `available: false` (`minMinutes: null`, `maxMinutes: null`) until calibrated by Phase 8 trip data.
- **Real Operational Activation Lock:** `REAL` operational recommendations fail closed unless `POSITIONING_ALLOW_REAL_OPERATIONAL=true`, active policy flag enabled, `ML_ALLOWED_DATA_MODE=real`, active `REAL` observations exist, at least one `field_verified` `active` `PickupZone` with legal `parkingPermissions` and `capacity >= 1` exists, and `validatedForRealOperations` is verified.
