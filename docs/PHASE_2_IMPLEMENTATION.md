# MetroPulse — Phase 2 Implementation & Feature Backlog

## 1. Phase 2 Summary

Phase 2 implemented the core persistence, authentication, RBAC, verification onboarding, private document storage abstraction, Socket.IO authentication, and administration backend on branch `phase-2/auth-core-backend`, preserving all Phase 1 components intact.

### Architecture Deviations & Justifications
1. **Replica-Set Transaction Fallback (`runWithTransactionFallback`):** Local development/testing runs on standalone MongoDB (`127.0.0.1:27017`), which does not support replica-set transactions. The helper executes inside `mongoose.startSession().withTransaction()` on replica sets (e.g., MongoDB Atlas) and automatically falls back to compensating rollback cleanup on standalone MongoDB.
2. **Private Local Dev Storage Fallback:** Because Supabase Storage credentials are not connected in this environment, `storage.service.ts` uses an isolated, gitignored local private directory (`server/.private-storage-dev/`) in `development`/`test` while failing safely (`503 STORAGE_UNCONFIGURED`) in `production` until Supabase credentials are configured.
3. **AuthActionTokens Collection:** Email verification and password recovery tokens are stored in a dedicated TTL-indexed `AuthActionTokens` collection (SHA-256 hashed) rather than embedding token hashes directly on `Users`, cleanly supporting single-use atomic consumption and multi-purpose TTL cleanup.
4. **Minimal Frontend Auth UI:** Added `/login`, `/register`, `/account`, `AuthContext` (in-memory access tokens + HttpOnly refresh + CSRF header), and `ProtectedRoute` solely to validate Phase 2 authentication flows without prematurely building Phase 3 role dashboards.

---

## 2. Innovation & Feature Backlog (Section 32 Evaluation)

| Proposed Feature | Problem Addressed | Customer Benefit | Feasibility & Dependencies | Security / Privacy Notes | Priority & Target Phase |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **Predictive Driver Demand Alerts** | Drivers miss incoming Purple Line train exit surges | Fewer unpaid idle minutes near Whitefield/KR Puram | High; depends on GTFS static timetable + Phase 5 demand forecasts | Cooldown caps & zero guaranteed-income claims | **High — Phase 6** |
| **Station Pickup-Zone Load Balancing** | Drivers crowd one primary gate causing congestion | Faster boarding & smoother approach traffic | High; depends on `PickupZones` + active driver counts | Aggregate queue counts only; no driver PII broadcast | **High — Phase 6** |
| **Recurring Office/College Commute Pods** | Daily IT park commuters re-book the same trip daily | Predictable shared rides along ITPL/Bagmane corridors | Medium; depends on `ScheduledCommutes` + compatibility engine | Group visibility limited to matched ride window | **Medium — Phase 9** |
| **Low-Network Text-First Driver Mode** | Spotty mobile data around underground/elevated hubs | Reliable operation on 2G/3G with minimal battery/data | High; compact API payloads + PWA cache + stale timestamps | Explicit staleness banner prevents stale data confusion | **High — Phase 12** |
| **Kannada + English Commuter/Driver UI** | Accessibility barrier for local Bengaluru auto drivers | Inclusive adoption across independent drivers | High; `preferredLanguage: "en" | "kn"` already persisted in `Users` | Translated error/safety strings reviewed for accuracy | **Medium — Phase 3 / 12** |
| **Explainable Forecast Badges** | Drivers distrust opaque "surge" indicators | Higher recommendation acceptance via clear reasons | Medium; FastAPI feature attribution + arrival context | Expose aggregate factors only, never individual rider data | **Medium — Phase 5 / 6** |
| **Driver Idle-Time Analytics** | Independent drivers lack visibility into shift efficiency | Better shift timing & station selection insights | High; computed from `DriverAvailability` + `Rides` | Strictly private to owning driver (or authorized fleet op) | **Medium — Phase 11** |
| **Consent-First Micro-Pooling** | Commuters fear unexpected detours or unconsented sharing | Lower fare per rider with bounded detour guarantee | Medium; depends on route overlap + regulatory permit check | Hard check on `Vehicles.permitInfo` & explicit consent | **High — Phase 7** |
