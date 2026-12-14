# MetroPulse — Phase 4 Implementation Summary

**Phase:** 4 — Metro Data and Geospatial Integration  
**Branch:** `phase-4/metro-data-geospatial`  
**Status:** Complete & Verified  

---

## 1. Phase 1–3 Baseline & Auth Remediation

Before starting Phase 4 features, baseline checks passed (`server` 12/12, `client` 9/9, `ml-service` 2/2) and an audit of `csrf.ts`, `AuthContext.tsx`, and `auth.controller.ts` resolved a stale-hint bug where `mp_session_hint` persisted across failed 401 refresh calls. Added automated regression coverage in `server/tests/security-socket.test.ts` verifying `401 MISSING_REFRESH_TOKEN` on forged `mp_session_hint=1` and `403 CSRF_ORIGIN_MISMATCH` on cross-origin refresh requests (commit `05c837b`).

## 2. Verified BMRCL Dataset & Reconciled Corridor Registry

- Confirmed no open public BMRCL GTFS-RT live arrival feed exists.
- Extracted and verified the ODbL-1.0 GTFS archive (`Vonter/bmrcl-gtfs`, `feed_version=20261205`, validity `20261205–20271205`, SHA-256 `1519ff3a8122715549a27793b0e04fb0ee5b56ad8f33993ff8bf46403ee32ca6`) derived from official BMRCL timings and OpenStreetMap into [bmrclPurpleCorridor.json](../server/src/data/bmrclPurpleCorridor.json).
- Reconciled 16 stations west-to-east (`IDN`..`WHTM`) with canonical names, Kannada names, aliases (`KR Puram`, `Garudachar Palya`, `Seetharamapalya`, `Nallurhalli`), OSM entrance coordinates, directional offsets, and distinct endpoint (`IDN`) vs terminus (`WHTM`) metadata.
- Supplemented off-peak `frequencies.txt` bands with morning (`~07:14–09:24 IST`) and evening (`~16:52–20:42 IST`) peak headway intervals computed from GTFS `stop_times.txt` trips so peak commuter schedules operate without artificial daytime gaps.

## 3. MongoDB Schemas, Geospatial Queries & Ingestion CLI

- **Models Added (`server/src/models/`):** `MetroStation`, `PickupZone`, `MetroArrivalRecord`, `MetroSourceImport`, and reserved Phase 5 `StationDemandObservation`, plus shared `ProvenanceEnvelope` types in [provenance.ts](../server/src/types/provenance.ts).
- **Geospatial Service (`server/src/services/geospatial.service.ts`):** Strict WGS84 coordinate checks, Bengaluru bounds detection, Haversine straight-line helper, `$geoNear` station & pickup-zone proximity search (`2dsphere`), and `$geoWithin` `$box` queries.
- **Ingestion CLI (`server/scripts/import-metro-corridor.ts`):** Supports dry-run default, `--apply`, `--candidate-only`, `--rollback <importRunId>`, and production protection (`--confirm-production` required for `NODE_ENV=production` or `metropulse` DB). Preserves admin-reviewed/approved stations and field-verified/deactivated pickup zones while quarantining invalid rows.

## 4. API Endpoints & Frontend Integration

- **APIs:** Mounted `/api/v1/metro/*`, `/api/v1/geo/*`, and RBAC-protected `/api/v1/admin/metro/*` with full OpenAPI Swagger definitions in [swagger.ts](../server/src/config/swagger.ts) and HTTP log coordinate redaction in [app.ts](../server/src/app.ts).
- **Frontend:** Built [CorridorMap.tsx](../client/src/features/map/CorridorMap.tsx) with GeoJSON `[lng, lat]` -> Leaflet `[lat, lng]` conversion, schematic corridor polyline + disclaimer, and tile failure banner; integrated live station discovery & geolocation into [PassengerPages.tsx](../client/src/pages/passenger/PassengerPages.tsx), verified station selection/reference into [DriverPages.tsx](../client/src/pages/driver/DriverPages.tsx) and [OperatorPages.tsx](../client/src/pages/operator/OperatorPages.tsx), and full registry/pickup-zone governance into [AdminMetroPage.tsx](../client/src/pages/admin/AdminMetroPage.tsx).

## 5. Deferred Capabilities (Honest Phase Scope)

Machine learning demand forecasting (`Phase 5`), automated driver positioning & anti-herding (`Phase 6`), micro-pooling & fare splitting (`Phase 7`), real-time ride dispatch (`Phase 8`), scheduled commutes (`Phase 9`), disruption ingestion (`Phase 10`), and booking/payments remain intentionally inactive and explicitly labelled as planned phases.
