# MetroPulse — Smart Micro-Pooling Design

## 1. Design Principles

MetroPulse supports compatible last-mile shared rides from metro stations to dense tech parks, campuses, and residential clusters along the Indiranagar–Whitefield corridor while upholding strict operational and legal safeguards:

1. **Explicit Passenger Consent:** A shared ride is never formed silently; every participant must review estimated detour, co-passenger count, and fare share before confirming.
2. **Capacity Hard Limit:** Total `seatsBooked` across `RideParticipants` must never exceed `Vehicles.passengerCapacity`.
3. **Regulatory Gate:** Commercial ride pooling requires verification of applicable Karnataka/Bengaluru transport permits (`Vehicles.poolingAuthorized`). Unverified or non-authorized vehicles are restricted to solo rides or permitted operator shuttles.

## 2. Configurable Compatibility Score

Candidate pairs/groups `(Request A, Request B)` at the same station and departure window are scored on a configurable `0–100` scale:

$$\text{CompatibilityScore} = w_1 S_{\text{overlap}} + w_2 S_{\text{detour}} + w_3 S_{\text{time}} + w_4 S_{\text{direction}}$$

Where:
- **$S_{\text{overlap}}$:** Route segment overlap toward drop-off corridors (e.g., both heading down ITPL Main Road).
- **$S_{\text{detour}}$:** Penalty if added detour exceeds either passenger's `maxDetourMinutes` (hard rejection if exceeded).
- **$S_{\text{time}}$:** Proximity of `requestedDepartureUtc` (e.g., exiting the same arriving Purple Line train within a 5-minute window).
- **$S_{\text{direction}}$:** Angular bearing alignment from station pickup gate.

## 3. Transparent Fare Allocation (Integer Paise)

- Each participant receives a clearly itemized `FareEstimates` record in integer paise (`baseFarePaise`, `distanceFarePaise`, `poolingDiscountPaise`, `estimatedTotalPaise`).
- Proportional split ensures every pooled passenger pays **strictly less** than their equivalent solo ride estimate while total driver compensation remains fair and predictable.
- Remainder paise from integer division are deterministically allocated without floating-point rounding discrepancies.

## 4. Micro-Pooling Workflow

```mermaid
flowchart TD
    REQ["Passenger Requests Shared Ride\n(Station, Dropoff, Seats, Max Detour)"] --> ELIG{"Vehicle & Regulatory\nPooling Authorized?"}
    ELIG -- "No" --> SOLO["Offer Solo Ride Option Only"]
    ELIG -- "Yes" --> CAND["Query Open Shared Requests\nSame Station & Time Window"]
    CAND --> SCORE["Compute Compatibility Score\nCheck Seating Capacity & Max Detour"]
    SCORE --> PASS{"Score >= Threshold & Detour OK?"}
    PASS -- "No" --> SOLO
    PASS -- "Yes" --> FARE["Calculate Proportional Fare Split\n(Integer Paise)"]
    FARE --> CONSENT{"All Passengers Consent\nWithin Match Window?"}
    CONSENT -- "No / Timeout" --> SOLO
    CONSENT -- "Yes" --> DRIVER{"Driver Accepts\nPooled Ride?"}
    DRIVER -- "Yes" --> RIDE["Create Rides + RideParticipants\nOpen Scoped Chat & Tracking"]
    DRIVER -- "No" --> REQUEUE["Re-offer to Next Available Driver"]
```


---

## Implemented Phase 7 Architecture & Worked Numerical Example

### Operational Provenance & Fail-Closed Release Gate
- Environment default `POOLING_ALLOW_REAL_OPERATIONAL=false` plus `PoolingPolicyVersion.allowRealOperationalPooling=false`, `regulatoryApprovalVerified=false`, `ROUTING_PROVIDER_MODE=synthetic_corridor`, and Phase 6 `realOperationalEnabled=false` keep operations strictly isolated in `dataMode: "SIMULATED"`.
- No fallback from `REAL` to `SIMULATED` occurs, candidate zones operate exclusively with synthetic bounded seat capacity (`simulatedPoolSeatsPerZoneWindow`, default `9`), and no client flag or admin UI button can unlock `REAL` operations while upstream blockers remain unresolved.

### Fictional Simulation Tariff & Segment Seat-Proportional Allocation (Worked Example)
Using the Phase 7 simulation tariff (`baseFarePaise = 3000` [₹30.00] covering first `1500m`, `perKmRatePaise = 1500` [₹15.00/km], integer paise, **fictional benchmark rates only — not official BMRCL/RTA auto fares**) from Indiranagar `IDN-PZ1`:
- **Solo Baselines (Synthetic `1.32x` Corridor Circuity):**
  - Party A (`1` seat) to ITPL (`12,070m` synthetic route): `3000 + round((10570 / 1000) * 1500) = 18855p` (`₹188.55`).
  - Party B (`1` seat) to Hoodi (`9,350m` synthetic route, intermediate stop on shared route): `3000 + round((7850 / 1000) * 1500) = 14775p` (`₹147.75`).
- **Shared Route (`IDN-PZ1 -> Hoodi -> ITPL`, `totalDistance = 12,253m`, `totalGroupPaise = 19130p`):**
  1. Group total splits into base `3000p` (allocated proportionally by party seat count: `1500p` Party A, `1500p` Party B) plus remainder distance pool (`16130p`).
  2. Segment 1 (`IDN-PZ1 -> Hoodi`, `9,350m`, both passengers onboard = `2` seats) carries `76.31%` of marginal distance cost (`12308p`), divided equally (`6154p` per seat: `6154p` A, `6154p` B).
  3. Segment 2 (`Hoodi -> ITPL`, `2,903m`, Party A alone = `1` seat) carries `23.69%` of marginal distance cost (`3822p`), attributed 100% to Party A (`3822p`).
  4. **Exact Sums (`BigInt` Largest-Remainder Conservation):** Party A `1500 + 6154 + 3822 = 11476p` (`₹114.76`, `savingsAvailable: true` vs solo `₹188.55`); Party B `1500 + 6154 = 7654p` (`₹76.54`, `savingsAvailable: true` vs solo `₹147.75`). Sum conservation holds identically: `11476 + 7654 === 19130p`.

### Bounded Compatibility Scoring Weights (`0..100` Scale)
Hard constraints (`same station/zone`, `overlapping departureFlexMinutes`, `partySeats <= cap`, `additionalDurationMinutes <= maxExtraDetourMinutes`, `additionalDistanceMeters <= maxExtraDetourMeters`, directional compatibility, non-negative savings check when requested) are verified **before** weighted ranking:
- Route Overlap (`0.35`), Detour Efficiency (`0.25`), Departure Time Alignment (`0.15`), Directional Alignment (`0.15`), Seat Utilization (`0.10`).

### Regulatory & Phase 8 Handoff Contract (`GET /api/v1/pooling/phase8-contract`)
- **Regulatory Review Blockers (Unresolved):** Commercial shared auto-rickshaw / contract carriage pooling rules under the Karnataka Motor Vehicles / Aggregator rules remain unverified; no payment collection, dynamic surge, or live driver matching is activated.
- **Phase 8 Handoff Contract:** Exposes only `proposalId`, `proposalCode`, `quoteVersion`, `pickupStationCode`, `pickupZoneCode`, `requiredSeats`, `vehicleCategory`, sanitized `coarseDestinationLabel` stops, INR integer paise totals (`quoteHash`, `farePolicyVersionTag`), and `POOLING_HOLD` reservation keys — excluding exact passenger coordinates, personal emails/phones, and real driver assignments.
