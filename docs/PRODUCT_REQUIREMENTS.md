# MetroPulse — Product Requirements Document (PRD)

## 1. Core Objectives (20 Functional Pillars)

MetroPulse is architected to support the following capabilities across Phases 1–15:

1. Metro arrival information (provenance-tagged: live, scheduled, estimated, historical, simulated).
2. Station-specific passenger demand forecasting (5-, 15-, and 30-minute horizons).
3. Demand-supply imbalance detection per station and pickup zone.
4. Intelligent demand heatmaps (Leaflet + GeoJSON).
5. Explainable, optional driver positioning recommendations.
6. Independent driver availability and seat-capacity management.
7. Passenger individual and shared last-mile ride requests.
8. Smart micro-pooling with compatibility scoring and explicit passenger consent.
9. Route compatibility and detour analysis.
10. Transparent fare allocation in integer paise.
11. Scheduled office and college recurring commute matching.
12. Real-time driver-passenger communication (Socket.IO).
13. Disruption-aware mobility recommendations.
14. Driver performance and idle-time analytics.
15. Driver recorded/simulated earnings analytics.
16. Mobility operator fleet and shuttle management.
17. Corporate and educational commute management extensions.
18. Trust and safety features (document verification, trip sharing, safety reports, emergency contacts).
19. Lightweight low-network accessibility (PWA caching, compact payloads, stale-data timestamps).
20. Platform administration, moderation, and operational audit analytics.

## 2. User Roles & Authorization Matrix

| Role | Registration Path | Core Responsibilities |
| :--- | :--- | :--- |
| **Passenger** | Self-service public registration | Station discovery, ride requests, pooling consent, recurring commutes, ratings, safety reports |
| **Driver** | Self-service + mandatory verification workflow | Vehicle registration, availability toggling, positioning recommendations, ride acceptance, analytics |
| **Mobility Operator** | Provisioned / verified operator onboarding | Fleet driver membership, shuttle allocation, route & station-level demand monitoring |
| **Administrator** | Internal/seeded only (never public registration) | Verification review, station/zone registry, moderation, audit logs, system policy configuration |

Future enterprise capabilities (IT parks, corporate transport, universities) will map onto operator/organization-scoped policies without proliferating unnecessary authentication roles prematurely.

## 3. Non-Functional Requirements

- **Currency & Timezone Integrity:** All monetary values stored as integer paise (`INR * 100`); all timestamps persisted in UTC (`Date`) and formatted to `Asia/Kolkata` on presentation.
- **Privacy:** Residential coordinates must never be exposed publicly; driver location history enforces bounded TTL retention.
- **Data Honesty:** UI and API payloads must explicitly label `live`, `scheduled`, `estimated`, `historical`, and `simulated` data modes. Offline cached data must carry visible staleness timestamps.
- **Safety Disclaimer:** Emergency contact and safety reporting features must never claim automatic police dispatch unless legally integrated and verified.
