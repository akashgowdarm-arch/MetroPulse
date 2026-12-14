# MetroPulse — Phase 3 Implementation & Feature Backlog

**Branch:** `phase-3/frontend-role-dashboards`  
**Date:** 2026-12-08  

---

## 1. Phase 3 Route Inventory & Role Guards

| Route | Layout | Guard / Access | Operational Status |
| :--- | :--- | :--- | :--- |
| `/` | `PublicLayout` | Public | Live (Landing, FAQ, `/api/v1/health` indicator, draft legal links) |
| `/privacy`, `/terms` | `PublicLayout` | Public | Draft policy pages |
| `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email` | `AuthLayout` | Public | Live against Phase 2 `/api/v1/auth/*` |
| `/forbidden`, `/session-expired`, `/service-unavailable`, `*` | `PublicLayout` | Public | System error & recovery pages |
| `/account` | Alias | `ProtectedRoute` | Redirects to `/${user.role}` |
| `/passenger` | `DashboardLayout` | `role: "passenger"` | Live profile summary + pilot corridor context |
| `/passenger/stations` | `DashboardLayout` | `role: "passenger"` | Synthetic 16-station preview (List + lazy Leaflet Map + permission-only geolocation) |
| `/passenger/rides`, `/commutes`, `/notifications`, `/support` | `DashboardLayout` | `role: "passenger"` | Restrained future-phase interface contracts (zero fake rides) |
| `/passenger/profile` | `DashboardLayout` | `role: "passenger"` | Live (`PATCH /users/me`, `POST /auth/change-password`, active sessions) |
| `/driver` | `DashboardLayout` | `role: "driver"` | Live onboarding checklist (`GET /drivers/me`, `/vehicles/me`, `/verification-documents/me`) |
| `/driver/profile` | `DashboardLayout` | `role: "driver"` | Live (`PATCH /drivers/me` masked licence, preferred stations, active vehicle) |
| `/driver/vehicles` | `DashboardLayout` | `role: "driver"` | Live (`POST /vehicles`, `GET /vehicles/me`) |
| `/driver/verification` | `DashboardLayout` | `role: "driver"` | Live (`POST /verification-documents`, signed preview, `POST /drivers/me/verification`) |
| `/driver/demand`, `/positioning`, `/rides`, `/earnings` | `DashboardLayout` | `role: "driver"` | Synthetic Recharts horizon preview (Phases 5–11) |
| `/driver/settings` | `DashboardLayout` | `role: "driver"` | Live shared `ProfileSettingsView` |
| `/operator` | `DashboardLayout` | `role: "operator"` | Live organization summary & pending invite banner (`GET /operators/me`) |
| `/operator/organizations` | `DashboardLayout` | `role: "operator"` | Live (`POST /operators`) |
| `/operator/members` | `DashboardLayout` | `role: "operator"` | Live org-scoped roster, gated invite (`POST /operators/:id/members/invite`), accept/decline/remove |
| `/operator/verification` | `DashboardLayout` | `role: "operator"` | Live (`POST /verification-documents`, `POST /operators/:id/verification`) |
| `/operator/fleet`, `/analytics` | `DashboardLayout` | `role: "operator"` | Restrained future-phase views |
| `/operator/settings` | `DashboardLayout` | `role: "operator"` | Live shared `ProfileSettingsView` |
| `/admin` | `DashboardLayout` | `role: "admin"` | Live summary counts from `/admin/users`, `/drivers`, `/vehicles`, `/operators` |
| `/admin/users` | `DashboardLayout` | `role: "admin"` | Live paginated table, role/status filters, suspend/restore & revoke sessions |
| `/admin/drivers`, `/vehicles`, `/operators` | `DashboardLayout` | `role: "admin"` | Live verification queues, signed private doc viewer, approve/reject/suspend modal |
| `/admin/audit-logs` | `DashboardLayout` | `role: "admin"` | Live paginated immutable audit stream |
| `/admin/planning` | `DashboardLayout` | `role: "admin"` | Restrained future-phase slots |
| `/admin/settings` | `DashboardLayout` | `role: "admin"` | Live shared `ProfileSettingsView` |

---

## 2. Architecture & Security Highlights

- **Single In-Flight Refresh:** `apiClient.ts` coordinates a single `refreshPromise` across concurrent `401` GET/HEAD requests, clears TanStack Query cache on logout/role change/suspension, and never auto-retries non-idempotent writes.
- **Anonymous Session Optimization:** Server issues non-sensitive `mp_session_hint=1` alongside `HttpOnly` `mp_refresh_token` so anonymous landing visits skip unnecessary `/auth/refresh` 401 calls.
- **PWA Cache Safety:** `vite.config.ts` enforces `NetworkOnly` for `/api/` and `navigateFallbackDenylist: [/^\/api\//]` so credentials, signed documents, and account responses are never cached in Service Worker public storage.
- **Code Splitting:** Route-level `React.lazy()` splits all role pages and Leaflet `CorridorMap`; production `index` chunk is `255.28 kB` (`73.00 kB` gzip).

---

## 3. Feature Backlog (Section 28 Evaluation)

| Proposed Feature | Problem Addressed | Customer Benefit | Feasibility & Dependencies | Security / Privacy Notes | Priority & Target Phase |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **Station-First Corridor Discovery** | Commuters search by metro hub first | Faster lookup of exit bays & feeder options | High; Phase 4 `MetroStations` + `PickupZones` | Public master reference only; zero PII | **High — Phase 4** |
| **Explainable Demand Indicators** | Drivers ignore opaque surge tags | Clear reason ("Incoming Purple Line train") | Medium; Phase 5 ML feature attribution | Aggregated counts only | **High — Phase 5** |
| **Driver Readiness Checklist** | Drivers abandon multi-step KYC | Transparent step completion & rejection reasons | Implemented in Phase 3 (`DriverHomePage`) | Private doc access via short-lived signed URLs | **Done (Phase 3)** |
| **Multilingual Onboarding (`en`/`kn`)** | Language friction for Bengaluru auto drivers | Inclusive UI in Kannada and English | Scaffolded in Phase 3 (`translations.ts`) | Verified localized safety disclaimers | **Medium — Phase 4 / 12** |
| **Low-Data List Mode** | Heavy map tiles stall on 2G/3G networks | Instant station list & text guidance | Implemented toggle in Phase 3 (`PassengerStationsPage`) | Stale-data timestamps required for live data | **High — Phase 4 / 12** |
| **Proactive Demand Alerts** | Drivers miss off-site station exit waves | Reduced deadhead & idle minutes | Medium; Phase 6 positioning + Phase 8 Socket.IO | Cooldown caps; no guaranteed income claims | **High — Phase 6** |
| **Recurring Office Commute Pods** | Daily ITPL/Bagmane commuters re-book daily | Predictable shared rides with regular peers | Medium; Phase 9 `ScheduledCommutes` | Scoped match visibility only | **Medium — Phase 9** |

---

## 4. Recommended Phase 4 Handoff
1. Implement `MetroStations`, `PickupZones`, and `MetroArrivalRecords` Mongoose models with `2dsphere` GeoJSON indexes.
2. Seed verified 16-station Purple Line coordinates & pickup bays from BMRCL static GTFS (`stops.txt`).
3. Replace Phase 3 synthetic station fixtures in `PassengerStationsPage` with live `/api/v1/metro/stations` queries carrying explicit `provenance` and `lastUpdatedUtc` timestamps.
