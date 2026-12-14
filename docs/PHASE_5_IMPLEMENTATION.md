# MetroPulse — Phase 5 Implementation Summary

**Phase:** 5 — Machine Learning Demand Forecasting  
**Branch:** `phase-5/ml-demand-forecasting`  
**Status:** Development/Demo Complete (Simulated Model Active; Real-World Operational Activation Blocked Pending Real Observations)

---

## 1. Prerequisite Remediation (`451c3d9`)
Before Phase 5 implementation, inspection revealed a contract discrepancy between [StationDemandObservation.model.ts](../server/src/models/StationDemandObservation.model.ts) and the stale draft payload returned by `GET /api/v1/metro/phase5-contract`. Aligned `StationDemandObservations` to 5-minute UTC/IST buckets (`bucketMinutes`, `targetUnit: "distinct_new_ride_requests"`, `coverageState`, `observationStatus`, `sourceId`, `availableAtUtc`, `revision`, `importRunId`) and updated `GET /api/v1/metro/phase5-contract`. Resolved a cross-role post-logout redirect bug in [LoginPage.tsx](../client/src/pages/LoginPage.tsx) and added configurable `API_RATE_LIMIT_MAX` in [rateLimiter.ts](../server/src/middleware/rateLimiter.ts).

## 2. Data Pipeline, Simulation & Point-in-Time Feature Engineering
- Built vectorized deterministic simulator ([synthetic_generator.py](../ml-service/app/ml/synthetic_generator.py)) across all 16 verified Purple Line stations using Phase 4 BMRCL schedule frequencies (`bmrclPurpleCorridor.json`), `04:00` IST service-day rollover, negative-binomial/Poisson-Gamma overdispersion, ~`4%` missing observation windows, and disruption bursts (`seed=4205, days=70`, plus stress scenario `seed=9905, days=14`).
- Implemented strict point-in-time feature builder ([features.py](../ml-service/app/ml/features.py), `FEATURE_SCHEMA_VERSION=1.0.0`), quality gate ([quality.py](../ml-service/app/ml/quality.py)), and MongoDB import/export/rollback CLI ([manage-demand-observations.ts](../server/scripts/manage-demand-observations.ts)).

## 3. Baseline vs ML Evaluation, Calibration & Safe Model Registry
- Trained and compared `TimeslotBaseline` vs `Ridge`, `PoissonRegressor`, and `HistGradientBoostingRegressor` ([train.py](../ml-service/app/ml/train.py)) using 6-bucket (30-min) purged chronological splits and validation-only 80% split conformal residual calibration ([evaluation.py](../ml-service/app/ml/evaluation.py)).
- Selected `hist_gbdt` (`mp-simulated-hist_gbdt-20261208134453`) with 15m held-out test `MAE=3.1068`, `RMSE=4.7696`, `WAPE=0.3956`, `Bias=-0.0115`, empirical 80% coverage `79.84%`.
- Enforced SHA-256 artifact checksums, path confinement, and hard isolation preventing simulated artifacts from entering `REAL` operational pointers ([registry.py](../ml-service/app/ml/registry.py)).

## 4. Service, Backend, Frontend & Phase 6 Handoff
- Extended FastAPI (`GET /ready`, `POST /api/v1/forecast` secured with `hmac.compare_digest` `X-Service-Token`) and Express `/api/v1/forecast/*` + `/api/v1/admin/forecast/*` with MongoDB `DemandForecasts` caching, stale/unavailable fallbacks, and verified driver/operator RBAC.
- Replaced Phase 3 synthetic Recharts stubs in [DriverPages.tsx](../client/src/pages/driver/DriverPages.tsx) with live API-backed Demand Intelligence + Leaflet demand overlay ([CorridorMap.tsx](../client/src/features/map/CorridorMap.tsx)), updated Passenger/Operator demand cards, and added `/admin/forecast` ([AdminForecastPage.tsx](../client/src/pages/admin/AdminForecastPage.tsx)).
- Exposed `/api/v1/forecast/phase6-handoff` keeping live vehicle supply (`availableDriversCount`, `availablePassengerSeats`, `demandSupplyGap`) explicitly `null` until Phase 6.

## 5. Feature Backlog (Future Enhancements)
- Ingest authorized live BMRCL telemetry & Phase 8 production ride-request aggregates to replace `SIMULATED` training labels and unlock real-world validation.
- Upgrade `zod` (`3.x -> 4.x`) and `react-router-dom` (`6.x -> 7.x`) in a dedicated dependency modernization PR once ecosystem compatibility is validated.
- Add automated real-vs-predicted drift alerting in `/admin/forecast` once matured real observation windows arrive.
