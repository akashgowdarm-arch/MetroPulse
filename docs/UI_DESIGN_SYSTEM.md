# MetroPulse — UI Design System & Wireframes

## 1. Visual Identity & Colour System

MetroPulse supports both **Dark Mode (default)** and **Light Mode** via CSS custom properties and Tailwind CSS design tokens:

| Token | Role | Hex Value |
| :--- | :--- | :--- |
| `navy` / `--mp-bg` (dark) | Primary dark navy canvas | `#070B14` |
| `--mp-surface` (dark) | Cards, panels, navigation rails | `#111827` |
| `primary` | Electric cyan CTA, active indicators | `#06B6D4` |
| `secondary` | Metro Purple Line accent & badges | `#8B5CF6` |
| `success` | Connected services, verified status | `#10B981` |
| `warning` | Degraded, simulated/stale data warning | `#F59E0B` |
| `error` | Failures, cancellations, high-severity alerts | `#EF4444` |

## 2. Mobile-First, Accessibility & Low-Network UI Rules

- Implemented reusable primitives in `client/src/components/ui/`: `Button` (high-contrast `#6D28D9` violet secondary variant in light/dark for WCAG AA `>= 4.5:1`), `Badge` (accessible dark/light text tokens), `Card`, `Alert`, `Input`, `PasswordInput`, `Select`, `Modal`, `ConfirmDialog`, `Skeleton`, `EmptyState`, `ErrorState`, `PaginationControls`, and `Breadcrumbs`.
- Tested via `@axe-core/playwright` (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`) with **0 violations** in both dark and light modes, zero horizontal overflow across `360px`, `390px`, and `1440px`, and `MotionConfig reducedMotion="user"`.
- High-contrast typography (`Inter` UI font + `JetBrains Mono` for ETAs, paise fares, and station codes).
- Optional map suppression in Low-Network Mode: `PassengerStationsPage` defaults to List Mode and lazy-loads Leaflet `CorridorMap` only on demand.
- Every forecast/metro/availability badge displays a **provenance tag** (`Scheduled`, `Simulated`, `Estimated`, `Live`, or `Synthetic Preview`) and `Asia/Kolkata` timestamps where applicable.

## 3. Page Wireframes (11 Core Views — Planned Phases 3–12)

### 3.1 Public Landing Page (Phase 1 Foundation Implemented, Expanded Phase 3)
```text
+-------------------------------------------------------------------+
| [Logo] MetroPulse   Predict. Connect. Move.   [Theme] [Sign In]   |
+-------------------------------------------------------------------+
| Hero: AI-Powered Last-Mile Intelligence (Indiranagar-Whitefield)  |
| [Check Corridor Stations]   [Driver Partner Info]                 |
+-------------------------------------------------------------------+
| Platform Connectivity Card: API | MongoDB | ML Service Status     |
+-------------------------------------------------------------------+
| 4 Pillar Cards: Demand Forecast | Positioning | Pooling | Safety  |
+-------------------------------------------------------------------+
| Purple Line Corridor Strip (16 Stations)                          |
+-------------------------------------------------------------------+
```

### 3.2 Passenger Dashboard
```text
+-------------------------------------------------------------------+
| Header: MetroPulse | Nearest Station: KR Puram | [Low-Net Toggle] |
+-------------------------------------------------------------------+
| [Next Metro Arrivals (Scheduled/Simulated)] | [Request Ride CTA]  |
+-------------------------------------------------------------------+
| Active Ride Card / Quick Commute Shortcuts (Office / College)     |
+-------------------------------------------------------------------+
| Nearby Pickup Gates & Compatible Shared Matches                   |
+-------------------------------------------------------------------+
```

### 3.3 Driver Dashboard
```text
+-------------------------------------------------------------------+
| Status Bar: [AVAILABLE v] | Seats: 3 | [Low-Network Mode: OFF]    |
+-------------------------------------------------------------------+
| Positioning Recommendation Card (Optional):                       |
| "Pattandur Agrahara Gate B · Moderate-High Gap · 1.4 km away"     |
| [Accept Guidance]  [Dismiss]   *Not an earnings guarantee         |
+-------------------------------------------------------------------+
| Incoming Ride Request Card  | Today's Idle Time & Trips Summary   |
+-------------------------------------------------------------------+
```

### 3.4 Metro Station Discovery Page
```text
+-------------------------------------------------------------------+
| Search Station / Filter Purple Line (16 Stations)                 |
+---------------------------------+---------------------------------+
| Interactive Leaflet Map         | Station Detail Drawer           |
| (2dsphere Stations & Gates)     | - Coordinates & Exit Gates      |
|                                 | - Next Arrivals + Provenance    |
|                                 | - Nearby Tech Parks/Landmarks   |
+---------------------------------+---------------------------------+
```

### 3.5 Demand Heatmap Dashboard
```text
+-------------------------------------------------------------------+
| Horizon Toggle: [5m] [15m] [30m] | Data Tag: [Estimated/Simulated]|
+-------------------------------------------------------------------+
| Full-Width Corridor Heatmap (Leaflet Layer + Demand Intensity)    |
+-------------------------------------------------------------------+
| Station Imbalance Table (Expected Req vs Avail Seats vs Gap)      |
+-------------------------------------------------------------------+
```

### 3.6 Ride Request Page
```text
+-------------------------------------------------------------------+
| Origin: [Selected Station + Gate] -> Destination: [Search/Pin]    |
| Mode: ( ) Solo Auto   (*) Shared Micro-Pool (Consent Required)    |
+-------------------------------------------------------------------+
| Itemized Fare Estimate (INR) + Est. Wait Time + Max Detour Slider |
+-------------------------------------------------------------------+
| [Confirm Ride Request]                                            |
+-------------------------------------------------------------------+
```

### 3.7 Shared Ride Matching Page
```text
+-------------------------------------------------------------------+
| Compatible Match Found (Score: 88/100)                            |
| Detour: +4 min | Co-riders: 1 | Your Fare Share: Rs 38 (vs Rs 65) |
+-------------------------------------------------------------------+
| Route Overlap Preview Map (Station -> Drop 1 -> Drop 2)           |
+-------------------------------------------------------------------+
| [Accept Shared Ride (Consent)]    [Switch to Solo Ride]           |
+-------------------------------------------------------------------+
```

### 3.8 Mobility Operator Dashboard
```text
+-------------------------------------------------------------------+
| Operator: Whitefield Feeder Co-op | Active Shuttles: 12 | Drivers |
+-------------------------------------------------------------------+
| Corridor Supply vs Demand Chart (Recharts)                        |
+-------------------------------------------------------------------+
| Fleet Roster Table (Driver | Vehicle | Station | Status | Seats)  |
+-------------------------------------------------------------------+
```

### 3.9 Admin Dashboard
```text
+-------------------------------------------------------------------+
| KPIs: Active Rides | Pending KYC | Open Safety Reports | Health   |
+-------------------------------------------------------------------+
| Driver Verification Queue (Private Signed Document Viewer)        |
+-------------------------------------------------------------------+
| Station/Disruption Manager  |  Immutable Audit Log Stream         |
+-------------------------------------------------------------------+
```

### 3.10 Notifications Center
```text
+-------------------------------------------------------------------+
| Filter: [All] [Rides] [Positioning] [Disruptions] [Safety]        |
+-------------------------------------------------------------------+
| - [Disruption] Purple Line headway delay near Baiyappanahalli     |
| - [Ride] Driver arrived at Hoodi Gate A (PIN: 4821)               |
+-------------------------------------------------------------------+
```

### 3.11 Profile & Settings
```text
+-------------------------------------------------------------------+
| Profile Info | Emergency Contacts | Saved Commutes                |
| Theme: [Dark / Light] | Low-Network Mode | Location ConsentPrefs  |
| Active Sessions (Revoke Devices) | Privacy & Data Controls        |
+-------------------------------------------------------------------+
```
