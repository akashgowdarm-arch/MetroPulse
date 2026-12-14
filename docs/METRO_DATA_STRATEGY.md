# MetroPulse — Metro Data Strategy & Purple Line Corridor Registry

## 1. BMRCL Data Availability Investigation

Research conducted during Phase 1 confirms the following state of Namma Metro (BMRCL) transit data in Bengaluru:

1. **GTFS Static (Schedules, Stops & Routes):**
   - BMRCL provides static schedule and station datasets via open-data channels and the **India Urban Data Exchange (IUDX)** (`iudx.org.in`), and Namma Metro static GTFS feeds are indexed on the **Mobility Database** (e.g., `mdb-3634`).
   - Standard static schedules include station coordinates, routes, and timetable structure.
2. **Official Operating Parameters (Purple Line):**
   - **Tuesday–Saturday First Train:** ~05:00 IST from terminals (Mondays begin earlier around 04:15 IST).
   - **Sundays / Public Holidays First Train:** ~07:00 IST.
   - **Last Train:** ~23:00–23:05 IST.
   - **Published Frequency:** ~5–8 minutes during peak commuter windows; ~10–15 minutes during off-peak windows.
3. **Live Real-Time Arrivals (GTFS-RT):**
   - **No open, direct public GTFS-RT streaming endpoint** is publicly exposed by BMRCL for arbitrary external developers (unlike BMTC bus feeds). Real-time train telemetry is confined to official BMRCL systems and authorized partner integrations.
   - **Design Consequence:** MetroPulse must **never** assume a public real-time API exists, **never** scrape restricted endpoints, and **never** present simulated or scheduled times as live train telemetry.

## 2. Four-Tier Metro Data Provider Abstraction

MetroPulse isolates arrival data behind a `MetroDataProvider` interface that tags every record with an explicit provenance enum:

| Tier | Mode Key | Source | Phase Availability |
| :--- | :--- | :--- | :--- |
| 1 | `live` | Future authorized BMRCL / IUDX partner feed | Disabled unless authorized credentials are configured |
| 2 | `scheduled` | Static GTFS timetable & published BMRCL headway windows | Planned Phase 4 primary MVP source |
| 3 | `historical` | Aggregated past arrival/ridership logs | Used for ML training & fallback profiles |
| 4 | `simulation` | Deterministic corridor schedule simulator | Phase 1–3 development & demo default (`METRO_DATA_MODE=simulation`) |

Every API response and UI badge displaying metro timings must surface the provenance (`live`, `scheduled`, `estimated`, `historical`, or `simulated`) and `lastUpdatedUtc`.

## 3. Verified Namma Metro Purple Line Pilot Corridor Registry (16 Stations)

Ordered sequentially west-to-east from **Indiranagar** toward **Whitefield (Kadugodi)**:

| Order | Station Name | Common Alias / Note | Latitude (°N) | Longitude (°E) | Source Reference |
| :---: | :--- | :--- | :---: | :---: | :--- |
| 1 | Indiranagar | — | 12.97826 | 77.63853 | BMRCL / Open Transit Locator |
| 2 | Swami Vivekananda Road | S.V. Road | 12.98596 | 77.64494 | BMRCL / Wikipedia / Open Geo |
| 3 | Baiyappanahalli | Depot interchange zone | 12.99076 | 77.65247 | BMRCL / Wikipedia |
| 4 | Benniganahalli | Tin Factory | 12.99637 | 77.66826 | BMRCL / Open Transit Locator |
| 5 | Krishnarajapura (KR Puram) | KR Puram | 13.00000 | 77.67750 | BMRCL / Wikipedia |
| 6 | Singayyanapalya | — | 12.99678 | 77.69217 | BMRCL / Wikipedia |
| 7 | Garudacharapalya | Also seen as Garudachar Palya | 12.99356 | 77.70376 | BMRCL / Wikipedia |
| 8 | Hoodi | Hoodi Junction | 12.98873 | 77.71127 | BMRCL / Wikipedia |
| 9 | Seetharamapalya | Also seen as Seetharampalya | 12.98092 | 77.70887 | BMRCL / Open Geo |
| 10 | Kundalahalli | — | 12.97746 | 77.71576 | BMRCL / Open Geo |
| 11 | Nallurhalli | — | 12.97653 | 77.72476 | BMRCL / Open Geo |
| 12 | Sri Sathya Sai Hospital | — | 12.98122 | 77.72754 | BMRCL / Open Geo |
| 13 | Pattandur Agrahara | ITPL | 12.98761 | 77.73821 | BMRCL / Open Geo |
| 14 | Kadugodi Tree Park | — | 12.98565 | 77.74690 | BMRCL / Open Geo |
| 15 | Hopefarm Channasandra | — | 12.98793 | 77.75409 | BMRCL / Open Geo |
| 16 | Whitefield (Kadugodi) | Eastern terminal | 12.99507 | 77.75777 | BMRCL / Open Geo |

*Note: Cross-verified in Phase 4 against the downloaded ODbL-1.0 BMRCL GTFS archive (`Vonter/bmrcl-gtfs`, `feed_version=20261205`, SHA-256 `1519ff3a8122715549a27793b0e04fb0ee5b56ad8f33993ff8bf46403ee32ca6`) and OpenStreetMap entrance nodes.*

## 4. Phase 4 Reconciled Spelling & Provider Implementation Details

- **Reconciled Canonical Names & Aliases:**
  - `KRAM`: Canonical `Krishnarajapura` (aliases: `KR Puram`, `K.R. Pura`, `Krishnarajapuram`).
  - `GDCP`: Canonical `Garudacharpalya` (alias: `Garudachar Palya`).
  - `VWIA`: Canonical `Seetharampalya` (alias: `Seetharamapalya`).
  - `DKIA`: Canonical `Hoodi` (aliases: `Hoodi Junction`, `Hoodi Halt`).
  - `VDHP`: Canonical `Nallurahalli` (alias: `Nallurhalli`).
  - `IDN` (`Indiranagar`) is marked `isCorridorEndpoint: true, isLineTerminus: false` because Purple Line trains continue west to `Challaghatta`, whereas `WHTM` (`Whitefield (Kadugodi)`) is marked `isCorridorEndpoint: true, isLineTerminus: true`.
- **Frequency Bands + Peak Stop Times (`server/src/data/bmrclPurpleCorridor.json`):**
  - Off-peak headways come directly from GTFS `frequencies.txt` (`monday`, `weekday`, `sunday`, `holiday`), supplemented during morning (`~07:14–09:24 IST`) and evening (`~16:52–20:42 IST`) rush windows with average intervals derived from GTFS individual `stop_times.txt` trips (~4–5 min eastbound, ~10 min full-line westbound).
  - Intermediate arrival timestamps interpolated from headway bands carry `dataMode: "ESTIMATED"`, `isEstimated: true`, and `uncertaintyMinutes: 2`; they are never labelled `LIVE`.
- **Service-Day Rollover:** Times between `00:00` and `03:59` IST belong to the preceding transit service day for `Asia/Kolkata` (`UTC+05:30`).
- **Transparent Fallback:** Selecting `mode=live` invokes `LiveBmrclProvider`, finds no authorized BMRCL GTFS-RT URL configured, falls back transparently to `PublishedScheduleProvider` (`SCHEDULED`), populates `fallbackFromMode` and `fallbackReason`, and writes an `AuditLog` (`METRO_PROVIDER_FALLBACK`).

## 5. Phase 5 Demand Observation & Real/Synthetic Partition Policy

- **Aligned 5-Minute Base Buckets (`StationDemandObservations`):** Stores distinct eligible ride-request counts in UTC windows paired with `Asia/Kolkata` calendar attributes (`localHourIst`, `localMinuteIst`, `dayOfWeekIst`, `serviceDateIst`, `serviceDayType`), `coverageState` (`complete | missing | delayed | incomplete | unmonitored`), `observationStatus` (`finalized | provisional | revised`), and `availableAtUtc` point-in-time finality.
- **Strict Real vs Simulated Isolation:** `metropulse_dev` currently contains `0` real Bengaluru demand observations (`LIVE` / `HISTORICAL`). Simulated dev datasets (`dataMode: "SIMULATED"`) remain strictly partitioned from real labels in both `manage-demand-observations.ts` and `ml-service` training/activation gates.

## 6. Phase 10 Transit Disruption Source Investigation & Fail-Closed Status

- **Observed Source Landscape (Indiranagar–Whitefield Purple Line):**
  - Static schedules (`Vonter/bmrcl-gtfs`, ODbL-1.0) and OpenStreetMap entrance nodes do NOT provide live service alerts.
  - BMRCL operational advisories are published asynchronously via official press notices (`english.bmrc.co.in`) or restricted IUDX AAA partner feeds requiring explicit credentials and resource-level licensing. No public unauthenticated machine-readable BMRCL GTFS-RT alert endpoint exists.
- **DisruptionProvider Adapters & Honesty Guarantees:**
  - `AuthorizedFeedAdapter` stays disabled by default (`DISRUPTIONS_AUTH_FEED_ENABLED=false`) and enforces strict HTTPS allowlisting (`DISRUPTIONS_FEED_ALLOWED_HOSTS`), private-IP SSRF rejection, `3s` timeout, and `128 KiB` payload limits.
  - Missing, disabled, or failing alert sources yield **`unknown`** corridor status (`UnavailableProvider`) rather than fabricating "all trains running normally".
  - Manually reviewed official notices (`dataMode: "REAL"`, `verificationStatus: "reviewed_advisory"`) display read-only without unlocking real ride dispatch; `SIMULATED` scenarios remain isolated in separate queries and logs.
