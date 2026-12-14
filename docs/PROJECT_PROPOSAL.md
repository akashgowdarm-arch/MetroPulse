# MetroPulse — Project Proposal

## 1. Executive Summary

- **Project Name:** MetroPulse
- **Full Title:** AI-Powered Mobility Intelligence and Last-Mile Connectivity Platform
- **Tagline:** Predict. Connect. Move.
- **Initial City & Pilot Corridor:** Bengaluru, Karnataka, India — Namma Metro Purple Line (Indiranagar to Whitefield (Kadugodi), 16 stations)
- **Target Users:** Metro commuters, independent auto-rickshaw drivers, shared-shuttle operators, and enterprise/institutional mobility coordinators
- **Long-Term Scale Target:** >20,000 registered users (subject to phased load validation)

MetroPulse addresses the first- and last-mile gap around rapid transit stations by shifting independent drivers and small fleet operators from reactive, uncoordinated waiting to predictive, station-level mobility intelligence.

## 2. Proposed Product Differentiation

MetroPulse is explicitly not a generic taxi-hailing clone. Its proposed differentiators are:

1. **Pre-Request Demand Forecasting:** Anticipates station exit/entry demand across 5-, 15-, and 30-minute horizons before immediate ride requests accumulate.
2. **Metro-Schedule Fusion:** Combines Namma Metro train arrival intervals (scheduled/GTFS static, historical, and simulation—with an abstraction for future authorized live feeds) with local pickup indicators.
3. **Explainable Driver Positioning:** Recommends optimal pickup zones to independent drivers with anti-oversupply safeguards rather than sending every driver to one hotspot.
4. **Capacity-Aware Balancing:** Tracks expected passenger demand against available vehicle capacity and drivers already en route.
5. **Compatible Last-Mile Micro-Pooling:** Evaluates detour bounds, direction overlap, seating limits, and consent-based transparent fare allocation (subject to applicable regulatory permissions).
6. **Actionable Operator & Driver Intelligence:** Provides idle-time, utilization, and localized station analytics.

> **Evaluation Principle:** All operational improvements in wait time, idle time, and affordability will be measured through controlled pilot comparisons against a recorded baseline rather than assumed or claimed ahead of empirical validation.

## 3. Scope of Phase 1

Phase 1 establishes the monorepo, verified station corridor research, modular backend and ML service boundaries, React/Vite/Tailwind PWA frontend foundation, health connectivity verification, security/scalability blueprints, and comprehensive documentation across 15 planned phases.
