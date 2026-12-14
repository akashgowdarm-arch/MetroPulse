# MetroPulse — Machine Learning Architecture & Model Card (Phase 5)

## 1. Integrity & Real-World Operational Gate

- **Current State:** `development/demo complete` on deterministic **SIMULATED** observations (`dataMode: "SIMULATED"`). **Real operational Bengaluru demand forecasting remains INACTIVE (`realOperationalEligible: false`)** because `StationDemandObservations` currently holds `0` real measured Bengaluru ride-request rows (`LIVE` / `HISTORICAL`).
- A model trained on simulated data is strictly blocked from activation into `REAL` operational mode (`RegistrySecurityError` in Python `ml-service` + `403 SIMULATED_MODEL_REAL_ACTIVATION_FORBIDDEN` in Express `/api/v1/admin/forecast/models/activate`).
- Simulated metrics below demonstrate pipeline integrity, calibration, and zero-leakage validation — **they must never be cited as real Bengaluru ridership accuracy.**

## 2. Pipeline Architecture

```mermaid
flowchart LR
    OBS["StationDemandObservations (MongoDB)\n5-min UTC Buckets + 04:00 IST Rollover"] --> QUAL["Quality & Sufficiency Gate\nMissing vs Zero Separation + Real/Sim Isolation"]
    SCHED["Published BMRCL ODbL Schedule\nHeadways + Directional Arrivals"] --> FEAT
    QUAL --> FEAT["Versioned Point-in-Time Features (v1.0.0)\navailableAtUtc <= originUtc (Zero Future Leakage)"]
    FEAT --> SPLIT["Purged Chronological Splits\n65% Train / 15% Val+Cal / 20% Held-out Test\n(30-min Purge Gap)"]
    SPLIT --> BASE["Explainable Baseline\nStation x DayType x Hour Median"]
    SPLIT --> CAND["CPU Candidates\nRidge | PoissonRegressor | HistGradientBoosting"]
    BASE --> EVAL["Evaluation + Validation Conformal Quantiles\nMAE | RMSE | WAPE | Bias | 80% Coverage"]
    CAND --> EVAL
    EVAL --> REG["SHA-256 Artifact Registry (Joblib)\nSeparate activeRealVersion & activeSimulatedVersion"]
    REG --> API["FastAPI POST /api/v1/forecast (X-Service-Token)\n-> Express DemandForecasts Cache & UI"]
```

## 3. Target, Feature Dictionary & Horizons (`v1.0.0`)

- **Target (`unit: "expected_new_ride_requests"`):** Distinct eligible last-mile ride requests per station over cumulative future windows `[t, t+5)`, `[t, t+15)`, `[t, t+30)` constructed strictly from finalized complete aligned 5-minute buckets. Missing constituent buckets invalidate that horizon target (`NaN`) rather than coercing to `0`.
- **Coherence Constraint:** All returned point estimates satisfy `0 <= expected_5m <= expected_15m <= expected_30m` via cumulative non-decreasing post-processing (`enforce_horizon_coherence`).
- **Inputs (24 features, all strictly observed `<= originUtc`):**
  - *Spatial/Registry:* `stationCode` (16 Purple Line codes `IDN`..`WHTM`), `stationOrder` (1..16), `pickupZoneCount`.
  - *Calendar (`Asia/Kolkata`, `04:00` rollover):* `serviceDayType` (`monday|weekday|sunday|holiday`), `localHourIst`, `localMinuteIst`, `dayOfWeekIst`, `isWeekend`, cyclical `hourSin`, `hourCos`, `dowSin`, `dowCos`.
  - *Metro Dynamics:* `headwaySecondsImputed`, `headwayIsMissing`, `scheduledArrivalsCount`.
  - *Lag Momentum (strictly `availableAtUtc <= originUtc`):* `lagReq5m`, `lagReq15m`, `lagReq30m`, `lagReq60m`, `lagReq7d`, `rollingMean60m`, `rollingMax60m`, `lagMissingCount`, `disruptionInt`.

## 4. Reproducible Training Commands & Evaluation Results

### Standard 70-Day Simulation (`seed=4205`, `days=70`, `missing_rate=0.04`)
- **Command:** `python -m app.ml.train --mode simulated --seed 4205 --days 70 --activate`
- **Dataset:** `322,560` rows across 16 stations (`309,624` complete, `12,936` missing, `101,431` zero windows, SHA-256 prefix `6606b6e779e509d0`).
- **Splits (30m purge gap):** Train `209,664` rows, Validation+Cal `48,288` rows, Held-out Test `64,416` rows.
- **Validation Candidate Selection (Avg 5/15/30m MAE):**
  - `TimeslotBaseline` (Median): `3.2193`
  - `Ridge`: `3.5641`
  - `PoissonRegressor`: `3.6581`
  - **`HistGradientBoostingRegressor` (`hist_gbdt`, selected):** `3.1486` (`mp-simulated-hist_gbdt-20261208134453`, SHA-256 `fab738bcce08...`, total runtime `47.43s`).

| Horizon | Model | Samples | Coverage | MAE | RMSE | WAPE | Signed Bias |
| :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **5 min** | `hist_gbdt` | 61,882 | 96.07% | 1.5886 | 2.5071 | 0.6078 | -0.0025 |
| **5 min** | `TimeslotBaseline` | 61,882 | 96.07% | 1.5583 | 2.6228 | 0.5962 | -0.4644 |
| **15 min** | `hist_gbdt` | 57,060 | 88.58% | **3.1068** | **4.7696** | **0.3956** | **-0.0115** |
| **15 min** | `TimeslotBaseline` | 57,060 | 88.58% | 3.1576 | 5.0302 | 0.4021 | -0.7165 |
| **30 min** | `hist_gbdt` | 50,440 | 78.30% | **4.8173** | **7.3478** | **0.3064** | **-0.0385** |
| **30 min** | `TimeslotBaseline` | 50,440 | 78.30% | 4.9544 | 7.7685 | 0.3151 | -0.9643 |

- **15m Segmented Held-out Errors (`hist_gbdt`):** Busy peaks (`MAE=4.7456`, `WAPE=0.3699`), quiet off-peak (`MAE=1.9356`, `WAPE=0.4506`), Sunday (`MAE=2.0561`), worst station `KRAM` (`MAE=3.7422`).
- **80% Residual Interval Calibration (Held-out Test):** `5m` empirical coverage `79.65%` (width `4.42`), `15m` `79.84%` (width `8.99`), `30m` `79.18%` (width `13.87`).

### Stress Disruption Scenario (`seed=9905`, `days=14`, `scenario=stress_disruption`)
- **Command:** `python -m app.ml.train --mode simulated --seed 9905 --days 14 --scenario stress_disruption`
- **Results (`hist_gbdt` vs Baseline, warm 16-station batch latency `53.62 ms`):** `15m` held-out `MAE=3.4322, RMSE=4.9748` vs Baseline `MAE=3.7795, RMSE=5.9638`; `80%` empirical coverage `76.15%` (`w=8.99`) illustrating modest under-coverage during severe disruption bursts.

## 5. Model Governance & Phase 6 Handoff
- Artifacts live outside Git (`ml-service/artifacts/registry/`), checked via SHA-256 and `featureSchemaVersion` before `joblib.load`.
- **Rollback:** Call `rollback_active_version(mode="SIMULATED", target_version=...)` or `POST /api/v1/admin/forecast/models/activate` (admin only, mandatory reason).
- **Phase 6 Demand/Supply Handoff (`GET /api/v1/forecast/phase6-handoff`):** Outputs per-station 5/15/30-min expected requests, bounds, demand categories, and pickup-zone refs while explicitly setting live driver/seat supply and gap fields to `null` until Phase 6.
