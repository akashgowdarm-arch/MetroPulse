export const openApiSpec: Record<string, unknown> = {
  openapi: "3.0.3",
  info: {
    title: "MetroPulse API",
    version: "0.5.0",
    description:
      "AI-Powered Mobility Intelligence and Last-Mile Connectivity Platform (Phase 5: ML Demand Forecasting)",
  },
  servers: [
    {
      url: "/api/v1",
      description: "API v1",
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
      },
    },
  },
  paths: {
    "/health": {
      get: {
        summary: "System and dependency health check",
        tags: ["Health"],
        responses: { "200": { description: "Application and dependency status" } },
      },
    },
    "/auth/csrf": {
      get: {
        summary: "Issue double-submit CSRF cookie and token",
        tags: ["Authentication"],
        responses: { "200": { description: "CSRF token issued" } },
      },
    },
    "/auth/register": {
      post: {
        summary: "Register passenger, driver, or mobility operator account",
        tags: ["Authentication"],
        responses: {
          "201": { description: "Account created with access token & refresh cookie" },
          "403": { description: "Admin registration rejected" },
          "409": { description: "Duplicate email" },
        },
      },
    },
    "/auth/login": {
      post: {
        summary: "Authenticate user with email and password",
        tags: ["Authentication"],
        responses: {
          "200": { description: "Authenticated session created" },
          "401": { description: "Invalid credentials" },
          "403": { description: "Account suspended" },
        },
      },
    },
    "/auth/refresh": {
      post: {
        summary: "Rotate refresh token cookie and issue new access token",
        tags: ["Authentication"],
        responses: {
          "200": { description: "Tokens rotated" },
          "401": { description: "Invalid, expired, or reused refresh token" },
          "403": { description: "CSRF validation failed" },
        },
      },
    },
    "/auth/logout": {
      post: {
        summary: "Revoke current refresh session and clear auth cookies",
        tags: ["Authentication"],
        responses: { "200": { description: "Signed out" } },
      },
    },
    "/auth/logout-all": {
      post: {
        summary: "Revoke all user refresh sessions and increment tokenVersion",
        tags: ["Authentication"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "All devices signed out" } },
      },
    },
    "/auth/me": {
      get: {
        summary: "Get current authenticated user",
        tags: ["Authentication"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Safe user representation" } },
      },
    },
    "/auth/change-password": {
      post: {
        summary: "Change password and revoke prior sessions",
        tags: ["Authentication"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Password changed" } },
      },
    },
    "/auth/forgot-password": {
      post: {
        summary: "Queue non-enumerating password recovery token",
        tags: ["Authentication"],
        responses: { "200": { description: "Uniform confirmation response" } },
      },
    },
    "/auth/reset-password": {
      post: {
        summary: "Confirm password reset using hashed one-time token",
        tags: ["Authentication"],
        responses: { "200": { description: "Password reset complete" } },
      },
    },
    "/auth/verify-email": {
      post: {
        summary: "Verify user email using one-time token",
        tags: ["Authentication"],
        responses: { "200": { description: "Email verified" } },
      },
    },
    "/auth/resend-verification": {
      post: {
        summary: "Queue email verification token",
        tags: ["Authentication"],
        responses: { "200": { description: "Uniform verification queue status" } },
      },
    },
    "/auth/sessions": {
      get: {
        summary: "List active user refresh sessions",
        tags: ["Authentication"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Active sessions list" } },
      },
    },
    "/auth/sessions/{id}": {
      delete: {
        summary: "Revoke specific user session",
        tags: ["Authentication"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Session revoked" } },
      },
    },
    "/users/me": {
      get: {
        summary: "View current user profile",
        tags: ["Users"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Profile returned" } },
      },
      patch: {
        summary: "Update permitted personal fields and language (en/kn)",
        tags: ["Users"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Profile updated" } },
      },
    },
    "/drivers/me": {
      get: {
        summary: "View current driver profile",
        tags: ["Drivers"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Driver profile" } },
      },
      patch: {
        summary: "Update permitted driver profile details",
        tags: ["Drivers"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Driver profile updated" } },
      },
    },
    "/drivers/me/verification": {
      post: {
        summary: "Submit driver verification application for review",
        tags: ["Drivers"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Application moved to under_review" } },
      },
      get: {
        summary: "Check current driver verification status and review notes",
        tags: ["Drivers"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Verification status" } },
      },
    },
    "/vehicles": {
      post: {
        summary: "Register a vehicle (driver or operator)",
        tags: ["Vehicles"],
        security: [{ bearerAuth: [] }],
        responses: {
          "201": { description: "Vehicle registered as pending" },
          "409": { description: "Duplicate registrationNumber" },
        },
      },
    },
    "/vehicles/me": {
      get: {
        summary: "List vehicles owned by current user",
        tags: ["Vehicles"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Paginated vehicles" } },
      },
    },
    "/vehicles/{id}": {
      get: {
        summary: "Get vehicle by id (owner or admin)",
        tags: ["Vehicles"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Vehicle details" } },
      },
      patch: {
        summary: "Update permitted vehicle fields",
        tags: ["Vehicles"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Vehicle updated" } },
      },
    },
    "/operators": {
      post: {
        summary: "Create mobility operator organization",
        tags: ["Operators"],
        security: [{ bearerAuth: [] }],
        responses: { "201": { description: "Operator created" } },
      },
    },
    "/operators/me": {
      get: {
        summary: "List operator organizations owned or joined by user",
        tags: ["Operators"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Operators and memberships" } },
      },
    },
    "/operators/{id}": {
      patch: {
        summary: "Update operator profile (owner/manager membership)",
        tags: ["Operators"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Operator updated" } },
      },
    },
    "/operators/{id}/verification": {
      post: {
        summary: "Submit operator organization for verification review",
        tags: ["Operators"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Submitted for review" } },
      },
    },
    "/operators/{id}/members/invite": {
      post: {
        summary: "Invite member to verified operator organization",
        tags: ["Operators"],
        security: [{ bearerAuth: [] }],
        responses: { "201": { description: "Invitation created" } },
      },
    },
    "/operators/{id}/members": {
      get: {
        summary: "List operator organization members",
        tags: ["Operators"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Paginated member list" } },
      },
    },
    "/operators/{id}/members/{memberId}": {
      patch: {
        summary: "Accept/decline invitation or update membership",
        tags: ["Operators"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Membership updated" } },
      },
    },
    "/verification-documents": {
      post: {
        summary: "Upload private KYC/vehicle/operator document (JPEG/PNG/PDF, max 5MB)",
        tags: ["Verification Documents"],
        security: [{ bearerAuth: [] }],
        responses: { "201": { description: "Document metadata persisted" } },
      },
    },
    "/verification-documents/me": {
      get: {
        summary: "List verification documents owned by current user",
        tags: ["Verification Documents"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Paginated documents" } },
      },
    },
    "/verification-documents/{id}/access": {
      get: {
        summary: "Generate short-lived signed access path for owner or admin",
        tags: ["Verification Documents"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Signed path returned" } },
      },
    },
    "/admin/users": {
      get: {
        summary: "Paginated platform user listing",
        tags: ["Administration"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Users list" } },
      },
    },
    "/admin/drivers": {
      get: {
        summary: "Paginated driver verification queue",
        tags: ["Administration"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Drivers list" } },
      },
    },
    "/admin/vehicles": {
      get: {
        summary: "Paginated vehicle verification queue",
        tags: ["Administration"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Vehicles list" } },
      },
    },
    "/admin/operators": {
      get: {
        summary: "Paginated mobility operator verification queue",
        tags: ["Administration"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Operators list" } },
      },
    },
    "/admin/users/{id}/status": {
      patch: {
        summary: "Suspend or restore user account",
        tags: ["Administration"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Status updated" } },
      },
    },
    "/admin/drivers/{id}/review": {
      post: {
        summary: "Approve, reject, or suspend driver verification",
        tags: ["Administration"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Driver reviewed" } },
      },
    },
    "/admin/vehicles/{id}/review": {
      post: {
        summary: "Approve, reject, or suspend vehicle verification",
        tags: ["Administration"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Vehicle reviewed" } },
      },
    },
    "/admin/operators/{id}/review": {
      post: {
        summary: "Approve, reject, or suspend operator verification",
        tags: ["Administration"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Operator reviewed" } },
      },
    },
    "/admin/users/{id}/revoke-sessions": {
      post: {
        summary: "Revoke all refresh/access sessions for target user",
        tags: ["Administration"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Sessions revoked" } },
      },
    },
    "/admin/audit-logs": {
      get: {
        summary: "Paginated immutable administrative & security audit logs",
        tags: ["Administration"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Audit logs" } },
      },
    },
    "/metro/stations": {
      get: {
        summary: "List Indiranagar-Whitefield Purple Line metro stations with alias search",
        tags: ["Metro & Geospatial"],
        responses: { "200": { description: "Ordered stations with provenance envelope" } },
      },
    },
    "/metro/stations/nearby": {
      get: {
        summary: "Geospatial $geoNear nearby metro stations (straight-line geodesic distances)",
        tags: ["Metro & Geospatial"],
        responses: {
          "200": { description: "Nearby stations or outOfCorridor empty state" },
          "400": { description: "Invalid WGS84 coordinates" },
        },
      },
    },
    "/metro/stations/{id}": {
      get: {
        summary: "Get metro station detail by ObjectId or stationCode",
        tags: ["Metro & Geospatial"],
        responses: {
          "200": { description: "Station metadata, entrances, directions, provenance" },
          "404": { description: "Station not found" },
        },
      },
    },
    "/metro/stations/{id}/arrivals": {
      get: {
        summary: "Get directional station arrival estimates or frequency bands with explicit provenance",
        tags: ["Metro & Geospatial"],
        responses: {
          "200": { description: "Arrival intervals and provenance/fallback status" },
          "400": { description: "Invalid query parameters" },
        },
      },
    },
    "/metro/stations/{id}/pickup-zones": {
      get: {
        summary: "List reviewed/field-verified (or candidate) pickup zones at a station",
        tags: ["Metro & Geospatial"],
        responses: { "200": { description: "Station pickup zones" } },
      },
    },
    "/metro/data-status": {
      get: {
        summary: "Current metro data provider status, capabilities, freshness and DB counts",
        tags: ["Metro & Geospatial"],
        responses: { "200": { description: "Provider status" } },
      },
    },
    "/metro/phase5-contract": {
      get: {
        summary: "Read-only Phase 5 ML demand observation schema and synthetic contract example",
        tags: ["Metro & Geospatial"],
        responses: { "200": { description: "Phase 5 schema contract" } },
      },
    },
    "/geo/corridors/{id}": {
      get: {
        summary: "Corridor stations and schematic station-to-station GeoJSON LineString",
        tags: ["Metro & Geospatial"],
        responses: {
          "200": { description: "Corridor geometry & ordered stations" },
          "404": { description: "Corridor not found" },
        },
      },
    },
    "/geo/stations/bbox": {
      get: {
        summary: "Bounding-box station query using MongoDB $geoWithin",
        tags: ["Metro & Geospatial"],
        responses: { "200": { description: "Stations within bounding box" } },
      },
    },
    "/admin/metro/sources": {
      get: {
        summary: "Inspect metro data sources, provider health, and registry counts",
        tags: ["Admin Metro"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Metro sources & counts" } },
      },
    },
    "/admin/metro/imports": {
      get: {
        summary: "List paginated MetroSourceImport dry-run/apply/rollback logs",
        tags: ["Admin Metro"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Import runs" } },
      },
    },
    "/admin/metro/stations": {
      post: {
        summary: "Create station in registry",
        tags: ["Admin Metro"],
        security: [{ bearerAuth: [] }],
        responses: { "201": { description: "Created" } },
      },
    },
    "/admin/metro/stations/{id}": {
      patch: {
        summary: "Update station coordinates, aliases, operational/review state with audit log",
        tags: ["Admin Metro"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Updated" } },
      },
    },
    "/admin/metro/pickup-zones": {
      get: {
        summary: "List pickup zones across all review states",
        tags: ["Admin Metro"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Pickup zones" } },
      },
      post: {
        summary: "Create pickup zone anchored to a verified station",
        tags: ["Admin Metro"],
        security: [{ bearerAuth: [] }],
        responses: { "201": { description: "Created" } },
      },
    },
    "/admin/metro/pickup-zones/{id}": {
      patch: {
        summary: "Review, field-verify, reject, or soft-deactivate a pickup zone",
        tags: ["Admin Metro"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Updated" } },
      },
    },
    "/forecast/status": {
      get: {
        summary: "ML demand forecasting service readiness, active mode, and model summary",
        tags: ["Forecasting"],
        responses: { "200": { description: "Forecast system status" } },
      },
    },
    "/forecast/stations/{stationId}": {
      get: {
        summary: "Station-level 5/15/30-min demand forecasts with uncertainty bounds and provenance",
        tags: ["Forecasting"],
        responses: {
          "200": { description: "Available, cached, stale, or unavailable forecast state" },
          "404": { description: "Station not found" },
        },
      },
    },
    "/forecast/corridors/{corridorId}": {
      get: {
        summary: "Batched corridor demand forecasts across all 16 Purple Line stations",
        tags: ["Forecasting"],
        responses: { "200": { description: "Corridor demand forecast batch" } },
      },
    },
    "/forecast/stations/{stationId}/history": {
      get: {
        summary: "Bounded historical stored forecasts for verified drivers, verified operators, or admins",
        tags: ["Forecasting"],
        security: [{ bearerAuth: [] }],
        responses: {
          "200": { description: "Paginated historical predictions" },
          "403": { description: "Unverified driver/operator or unauthorized role" },
        },
      },
    },
    "/forecast/phase6-handoff": {
      get: {
        summary: "Phase 6 demand/supply readiness contract (supply explicitly null until Phase 6)",
        tags: ["Forecasting"],
        responses: { "200": { description: "Phase 6 handoff payload" } },
      },
    },
    "/admin/forecast/models": {
      get: {
        summary: "Model registry inventory, validation metrics, and active mode pointers",
        tags: ["Admin Forecast"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Model records and readiness" } },
      },
    },
    "/admin/forecast/models/activate": {
      post: {
        summary: "Safely activate or roll back validated model version (blocks SIMULATED -> REAL)",
        tags: ["Admin Forecast"],
        security: [{ bearerAuth: [] }],
        responses: {
          "200": { description: "Model activated" },
          "403": { description: "Forbidden simulated-to-real promotion" },
        },
      },
    },
    "/admin/forecast/data-quality": {
      get: {
        summary: "Observation partition counts, missingness breakdown, and forecast audit stream",
        tags: ["Admin Forecast"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Data quality diagnostics" } },
      },
    },
    "/drivers/me/availability": {
      get: {
        summary: "Get driver operational eligibility checklist, availability state, and active commitment",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Driver availability and readiness state" } },
      },
      patch: {
        summary: "Update driver availability state, seat capacity, location consent, and preferences",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Updated availability state" } },
      },
    },
    "/drivers/me/availability/heartbeat": {
      post: {
        summary: "Renew driver availability heartbeat TTL",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Heartbeat renewed" } },
      },
    },
    "/drivers/me/location": {
      post: {
        summary: "Submit consent-gated GPS location or manual station fallback",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Location snapshot recorded" } },
      },
      delete: {
        summary: "Delete current driver location immediately and optionally revoke consent",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Location cleared" } },
      },
    },
    "/positioning/me/status": {
      get: {
        summary: "Get unified driver positioning readiness, active commitment, and latest recommendation",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Positioning status payload" } },
      },
    },
    "/positioning/me/recommendations": {
      get: {
        summary: "Get current or newly generated explainable pickup-zone recommendations",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Ranked zone recommendations or stay-put guidance" } },
      },
    },
    "/positioning/me/recommendations/refresh": {
      post: {
        summary: "Generate fresh positioning recommendations from latest demand and supply",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Fresh recommendation generated" } },
      },
    },
    "/positioning/me/recommendations/{id}/accept": {
      post: {
        summary: "Accept a recommended pickup zone with atomic capacity headroom reservation",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Commitment created" }, "409": { description: "Zone at capacity or active commitment conflict" } },
      },
    },
    "/positioning/me/recommendations/{id}/decline": {
      post: {
        summary: "Decline a positioning recommendation without penalty",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Recommendation declined" } },
      },
    },
    "/positioning/me/commitments/{id}/cancel": {
      post: {
        summary: "Cancel active positioning commitment and release zone headroom",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Commitment cancelled" } },
      },
    },
    "/positioning/me/commitments/{id}/arrival": {
      post: {
        summary: "Report arrival at target pickup zone and release incoming commitment lease",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Arrival recorded" } },
      },
    },
    "/positioning/me/history": {
      get: {
        summary: "List driver's recent positioning recommendations and commitments",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Positioning history" } },
      },
    },
    "/positioning/corridors/{corridorId}/supply": {
      get: {
        summary: "Public-safe aggregated station supply vs comparable demand across corridor",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Aggregated station supply snapshots" } },
      },
    },
    "/positioning/stations/{stationId}/supply": {
      get: {
        summary: "Public-safe aggregated station supply vs demand snapshot",
        tags: ["Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Station supply snapshot" } },
      },
    },
    "/positioning/phase7-contract": {
      get: {
        summary: "Phase 7 handoff schema showing public-safe supply fields and prohibited driver fields",
        tags: ["Positioning"],
        responses: { "200": { description: "Phase 7 contract" } },
      },
    },
    "/operators/{id}/positioning/overview": {
      get: {
        summary: "Org-scoped aggregated fleet readiness and supply overview for verified operator",
        tags: ["Operators"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Aggregated organization positioning overview" } },
      },
    },
    "/admin/positioning/status": {
      get: {
        summary: "Admin positioning operational gate status and active policy",
        tags: ["Admin Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Gate status and policy" } },
      },
    },
    "/admin/positioning/policies": {
      get: {
        summary: "List active and historical positioning policy versions",
        tags: ["Admin Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Policy version history" } },
      },
      patch: {
        summary: "Create updated positioning policy version with mandatory reason audit trail",
        tags: ["Admin Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Updated positioning policy" } },
      },
    },
    "/admin/positioning/diagnostics": {
      get: {
        summary: "Admin positioning readiness diagnostics (zones, observations, drivers, snapshots)",
        tags: ["Admin Positioning"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Diagnostics snapshot" } },
      },
    },
    "/pooling/policies/active": {
      get: {
        summary: "Active public pooling and fare estimate policy summary (SIMULATED vs REAL gate)",
        tags: ["Pooling"],
        responses: { "200": { description: "Active policy summary" } },
      },
    },
    "/pooling/phase8-contract": {
      get: {
        summary: "Phase 8 handoff contract for committed pooling groups and revalidation prerequisites",
        tags: ["Pooling"],
        responses: { "200": { description: "Phase 8 handoff contract" } },
      },
    },
    "/pooling/intents": {
      post: {
        summary: "Create authenticated passenger pooling planning intent with solo fare comparison",
        tags: ["Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "201": { description: "Pooling intent created" } },
      },
    },
    "/pooling/intents/me": {
      get: {
        summary: "List passenger's own pooling planning intents",
        tags: ["Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Passenger pooling intents" } },
      },
    },
    "/pooling/intents/{id}": {
      get: {
        summary: "Get passenger-owned pooling intent",
        tags: ["Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Intent details" } },
      },
      patch: {
        summary: "Modify open intent constraints (supersedes pending proposals for re-consent)",
        tags: ["Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Intent updated" } },
      },
    },
    "/pooling/intents/{id}/cancel": {
      post: {
        summary: "Cancel passenger pooling intent and release associated holds",
        tags: ["Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Intent cancelled" } },
      },
    },
    "/pooling/intents/{id}/matches": {
      post: {
        summary: "Run bounded compatibility scoring and create consent-pending proposal with integer-paise fare allocation",
        tags: ["Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Match result or explicit no-match reasons" } },
      },
    },
    "/pooling/proposals/me": {
      get: {
        summary: "List participant-sanitized pooling proposals and fare quotes",
        tags: ["Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Participant proposals" } },
      },
    },
    "/pooling/proposals/{id}/accept": {
      post: {
        summary: "Record participant planning consent referencing exact quoteVersion and idempotency key",
        tags: ["Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Consent recorded or group ready for Phase 8" }, "409": { description: "Stale quote or capacity/intent conflict" } },
      },
    },
    "/pooling/proposals/{id}/decline": {
      post: {
        summary: "Decline pooling proposal and release held capacity cleanly",
        tags: ["Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Proposal declined" } },
      },
    },
    "/pooling/proposals/{id}/cancel": {
      post: {
        summary: "Cancel active pooling proposal or committed hold safely",
        tags: ["Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Proposal cancelled and hold released" } },
      },
    },
    "/drivers/me/pooling-context": {
      get: {
        summary: "Planning-only aggregate seat and group fare context for verified drivers (no passenger PII)",
        tags: ["Drivers"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Zone-level planning seat aggregates" } },
      },
    },
    "/operators/{id}/pooling/overview": {
      get: {
        summary: "Organization-scoped aggregate pooling feasibility and active hold counts",
        tags: ["Operators"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Operator pooling aggregates" } },
      },
    },
    "/admin/pooling/diagnostics": {
      get: {
        summary: "Admin pooling gate status, policy history, holds, and audit logs",
        tags: ["Admin Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Pooling diagnostics" } },
      },
    },
    "/admin/pooling/policies": {
      patch: {
        summary: "Publish new versioned pooling or simulation fare policy with mandatory audit reason",
        tags: ["Admin Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Policy updated" } },
      },
    },
    "/admin/pooling/reconcile": {
      post: {
        summary: "Trigger idempotent expiration and hold reconciliation sweep",
        tags: ["Admin Pooling"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Reconciliation counts" } },
      },
    },
    "/rides/data-status": {
      get: {
        summary: "Phase 8 ride coordination operational mode and fail-closed release blockers",
        tags: ["Rides"],
        responses: { "200": { description: "Safe operational gate status" } },
      },
    },
    "/rides/phase9-contract": {
      get: {
        summary: "Versioned Phase 9 recurring commute generation handoff contract",
        tags: ["Rides"],
        responses: { "200": { description: "Phase 9 handoff schema and deduplication invariants" } },
      },
    },
    "/rides/requests": {
      post: {
        summary: "Create individual simulated ride planning request with immutable quote snapshot",
        tags: ["Rides"],
        security: [{ bearerAuth: [] }],
        responses: { "201": { description: "Draft awaiting confirmation" }, "409": { description: "Conflicting active ride/request" } },
      },
    },
    "/rides/requests/from-pooling": {
      post: {
        summary: "Convert mutually accepted Phase 7 pooling proposal into one Phase 8 ride request",
        tags: ["Rides"],
        security: [{ bearerAuth: [] }],
        responses: { "201": { description: "Pooled request converted" }, "409": { description: "Invalid quote/hold state" } },
      },
    },
    "/rides/requests/{id}/confirm": {
      post: {
        summary: "Record passenger dispatch consent and initiate eligible driver search when all parties agree",
        tags: ["Rides"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Consent recorded and offer status updated" } },
      },
    },
    "/rides/requests/{id}/cancel": {
      post: {
        summary: "Cancel unassigned ride request and release any Phase 7 capacity hold",
        tags: ["Rides"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Request cancelled" } },
      },
    },
    "/rides/me": {
      get: {
        summary: "List role-scoped active and historical simulated rides",
        tags: ["Rides"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Sanitized rides list" } },
      },
    },
    "/rides/{id}": {
      get: {
        summary: "Fetch actor-scoped authoritative ride snapshot",
        tags: ["Rides"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Ride snapshot" }, "403": { description: "Forbidden participant access" } },
      },
    },
    "/rides/{id}/events": {
      get: {
        summary: "Cursor-based sanitized ride timeline events after reconnect",
        tags: ["Rides"],
        security: [{ bearerAuth: [] }],
        responses: { "200": { description: "Ordered timeline events" } },
      },
    },
    "/rides/{id}/en-route": {
      post: { summary: "Assigned driver marks ride driver_en_route", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Updated" } } },
    },
    "/rides/{id}/arrive": {
      post: { summary: "Assigned driver marks arrival at pickup zone", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Updated" } } },
    },
    "/rides/{id}/pickup-confirmation": {
      post: { summary: "Passenger generates one-time 6-digit keyed HMAC boarding code (owner only)", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "One-time code issued" } } },
    },
    "/rides/{id}/board": {
      post: { summary: "Assigned driver verifies passenger boarding code atomically", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Participant boarded" }, "400": { description: "Invalid code" }, "429": { description: "Locked out" } } },
    },
    "/rides/{id}/no-show": {
      post: { summary: "Assigned driver records expected party no-show during boarding", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "No-show recorded" } } },
    },
    "/rides/{id}/start": {
      post: { summary: "Start ride once all expected parties are boarded or resolved", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Ride started" }, "409": { description: "Unresolved parties" } } },
    },
    "/rides/{id}/drop-off": {
      post: { summary: "Record ordered drop-off for boarded participant", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Dropped off" }, "409": { description: "Out-of-order stop" } } },
    },
    "/rides/{id}/complete": {
      post: { summary: "Complete ride after all boarded riders drop off cleanly", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Completed" } } },
    },
    "/rides/{id}/cancel": {
      post: { summary: "Cancel active ride prior to boarding cleanly", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Cancelled" }, "409": { description: "Boarded riders present" } } },
    },
    "/rides/{id}/interrupt": {
      post: { summary: "Flag post-boarding or unexpected ride interruption for support handling", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Interrupted" } } },
    },
    "/rides/{id}/messages": {
      get: { summary: "List private driver-to-party chat messages", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Chat history" } } },
      post: { summary: "Send plain-text message in private driver-to-party thread", tags: ["Rides"], security: [{ bearerAuth: [] }], responses: { "201": { description: "Message sent" } } },
    },
    "/drivers/me/ride-offers": {
      get: { summary: "List active targeted ride offers for verified eligible driver", tags: ["Drivers"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Pending offers" } } },
    },
    "/drivers/me/ride-offers/{id}/accept": {
      post: { summary: "Atomically accept ride offer creating authoritative Ride", tags: ["Drivers"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Assigned Ride" }, "409": { description: "Expired or race conflict" } } },
    },
    "/drivers/me/ride-offers/{id}/decline": {
      post: { summary: "Decline offer voluntarily and trigger next eligible candidate", tags: ["Drivers"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Declined" } } },
    },
    "/drivers/me/active-ride": {
      get: { summary: "Fetch current active Ride for assigned driver", tags: ["Drivers"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Active ride or null" } } },
    },
    "/notifications": {
      get: { summary: "List owner-scoped simulated notifications", tags: ["Notifications"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Notifications list" } } },
    },
    "/notifications/{id}/read": {
      patch: { summary: "Mark own notification read", tags: ["Notifications"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Updated" } } },
    },
    "/operators/{id}/rides/overview": {
      get: { summary: "Organization-scoped aggregate simulated rides summary", tags: ["Operators"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Aggregate overview" } } },
    },
    "/admin/rides/diagnostics": {
      get: { summary: "Admin ride gate blockers, requests, offers, active locks, and audits", tags: ["Admin Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Diagnostics" } } },
    },
    "/admin/rides/reconcile": {
      post: { summary: "Run manual idempotent lease & stale offer expiration sweep", tags: ["Admin Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Reconciliation counts" } } },
    },
    "/admin/rides/policies": {
      patch: { summary: "Publish new versioned ride policy (fail-closed REAL guard enforced)", tags: ["Admin Rides"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Policy updated" }, "409": { description: "Real prerequisites unmet" } } },
    },
    "/commutes/status": {
      get: { summary: "Phase 9 commute operational mode and fail-closed blockers", tags: ["Commutes"], responses: { "200": { description: "Safe operational gate status" } } },
    },
    "/commutes/phase10-contract": {
      get: { summary: "Versioned Phase 10 disruption-aware handoff contract", tags: ["Commutes"], responses: { "200": { description: "Phase 10 disruption integration schema" } } },
    },
    "/commutes": {
      get: { summary: "List authenticated passenger recurring commute templates", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Commute templates" } } },
      post: { summary: "Create recurring commute template and materialize 14-day rolling occurrences", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "201": { description: "Template created" } } },
    },
    "/commutes/preview": {
      post: { summary: "Preview materialized local calendar dates & IST/UTC instants", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Preview dates" } } },
    },
    "/commutes/{id}": {
      get: { summary: "Get own commute template", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Template" } } },
      patch: { summary: "Update commute template series and reconcile unconsented occurrences", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Updated" } } },
    },
    "/commutes/{id}/pause": {
      post: { summary: "Pause recurring template without cancelling live handed-off rides", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Paused" } } },
    },
    "/commutes/{id}/resume": {
      post: { summary: "Resume paused template and re-materialize missing horizon dates", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Resumed" } } },
    },
    "/commutes/{id}/archive": {
      post: { summary: "Archive template preserving live rides and history", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Archived" } } },
    },
    "/commutes/{id}/suggestions": {
      get: { summary: "Privacy-safe multi-date recurring match suggestions", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Aggregate match suggestions" } } },
    },
    "/commutes/occurrences/upcoming": {
      get: { summary: "List upcoming dated commute occurrences", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Occurrences list" } } },
    },
    "/commutes/occurrences/{occurrenceId}/review": {
      post: { summary: "Compute fresh per-occurrence quote & provenance snapshot", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Reviewed occurrence" } } },
    },
    "/commutes/occurrences/{occurrenceId}/prepare-pool": {
      post: { summary: "Prepare bounded Phase 7 PoolingIntent inside matching window", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Pooling match state" } } },
    },
    "/commutes/occurrences/{occurrenceId}/confirm": {
      post: { summary: "Record explicit per-occurrence consent and hand off to Phase 8 dispatch", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Consented or handed off" } } },
    },
    "/commutes/occurrences/{occurrenceId}/skip": {
      post: { summary: "Skip single date occurrence and release pre-handoff intent", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Skipped" } } },
    },
    "/commutes/occurrences/{occurrenceId}/override": {
      post: { summary: "Modify single occurrence time, flex, or preference", tags: ["Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Overridden" } } },
    },
    "/drivers/me/commute-demand": {
      get: { summary: "Privacy-safe aggregate upcoming commute demand outlook for verified drivers", tags: ["Drivers"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Signal buckets" } } },
    },
    "/operators/{id}/commutes/overview": {
      get: { summary: "Organization-scoped upcoming simulated commute demand overview", tags: ["Operators"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Aggregate signal" } } },
    },
    "/admin/commutes/diagnostics": {
      get: { summary: "Admin scheduler lease health, breakdown counts, and real blockers", tags: ["Admin Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Diagnostics" } } },
    },
    "/admin/commutes/reconcile": {
      post: { summary: "Audited dry-run or live scheduler tick & recovery reconciliation", tags: ["Admin Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Reconciliation summary" } } },
    },
    "/admin/commutes/policies": {
      patch: { summary: "Publish versioned commute scheduling policy", tags: ["Admin Commutes"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Updated" } } },
    },
    "/disruptions/status": {
      get: { summary: "Phase 10 disruption real-operational gate status & blockers", tags: ["Disruptions"], responses: { "200": { description: "Gate status" } } },
    },
    "/disruptions/phase11-contract": {
      get: { summary: "Versioned Phase 11 analytics handoff contract (phase10-to-phase11/v1)", tags: ["Disruptions"], responses: { "200": { description: "Handoff schema" } } },
    },
    "/disruptions/overview": {
      get: { summary: "Read-only corridor disruption status distinguishing unknown feed, REAL informational notices, and SIMULATED incidents", tags: ["Disruptions"], responses: { "200": { description: "Overview" } } },
    },
    "/disruptions/assess": {
      post: { summary: "Assess station, zone, or journey impact against published disruptions", tags: ["Disruptions"], security: [{ bearerAuth: [] }], responses: { "200": { description: "DisruptionAssessment" } } },
    },
    "/disruptions/alternatives": {
      post: { summary: "Compute bounded (<=8) explainable review-only alternatives", tags: ["Disruptions"], security: [{ bearerAuth: [] }], responses: { "201": { description: "Ranked alternatives" } } },
    },
    "/disruptions/alternatives/{id}/select": {
      post: { summary: "Record review-only alternative selection bound to disruption digest & quoteHash", tags: ["Disruptions"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Selected" }, "409": { description: "Stale disruption digest or hash mismatch" } } },
    },
    "/metro/disruptions": {
      get: { summary: "Public corridor disruption overview", tags: ["Metro"], responses: { "200": { description: "Overview" } } },
    },
    "/metro/stations/{id}/service-status": {
      get: { summary: "Station-level disruption impacts and real-status uncertainty note", tags: ["Metro"], responses: { "200": { description: "Station service status" } } },
    },
    "/drivers/me/disruption-advisories": {
      get: { summary: "Driver-scoped disruption advisories and penalty-free commitment cancel indicator", tags: ["Drivers"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Driver advisories" } } },
    },
    "/operators/{id}/disruptions/overview": {
      get: { summary: "Organization-scoped aggregate disruption impact summary", tags: ["Operators"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Operator overview" } } },
    },
    "/admin/disruptions/diagnostics": {
      get: { summary: "Admin disruption diagnostics, source health, conflicts, leases, and deliveries", tags: ["Admin Disruptions"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Diagnostics" } } },
    },
    "/admin/disruptions/manual-notices": {
      post: { summary: "Ingest administrator-reviewed informational or simulated notice", tags: ["Admin Disruptions"], security: [{ bearerAuth: [] }], responses: { "201": { description: "Created notice" } } },
    },
    "/admin/disruptions/simulate": {
      post: { summary: "Trigger deterministic Phase 10 SIMULATED corridor disruption scenarios", tags: ["Admin Disruptions"], security: [{ bearerAuth: [] }], responses: { "201": { description: "Simulated incidents published" } } },
    },
    "/admin/disruptions/{id}/transition": {
      post: { summary: "Versioned optimistic CAS disruption lifecycle transition", tags: ["Admin Disruptions"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Transitioned" }, "409": { description: "Invalid state or unresolved conflict" } } },
    },
    "/admin/disruptions/reconcile": {
      post: { summary: "Run bounded disruption reconciliation tick & cross-phase propagation", tags: ["Admin Disruptions"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Summary" } } },
    },
    "/admin/disruptions/policies": {
      patch: { summary: "Update disruption policy version (fail-closed REAL guard enforced)", tags: ["Admin Disruptions"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Policy updated" }, "409": { description: "Real mode locked" } } },
    },
    "/analytics/definitions": {
      get: { summary: "Versioned metric definitions dictionary (analytics-metrics/v1.0.0)", tags: ["Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Metric dictionary" } } },
    },
    "/analytics/phase12-contract": {
      get: { summary: "Versioned Phase 12 Trust & Safety handoff contract (phase11-to-phase12/v1)", tags: ["Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Handoff schema" } } },
    },
    "/drivers/me/analytics/summary": {
      get: { summary: "Driver-owned activity, utilization, reliability, and estimate-only fare analytics", tags: ["Driver Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Driver analytics summary" } } },
    },
    "/drivers/me/analytics/trends": {
      get: { summary: "Driver daily activity & estimated fare trends", tags: ["Driver Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Daily trend series" } } },
    },
    "/drivers/me/analytics/rides": {
      get: { summary: "Driver paginated ride outcomes inside reporting window", tags: ["Driver Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Paginated ride ledger" } } },
    },
    "/drivers/me/analytics/positioning": {
      get: { summary: "Driver positioning issuance, acceptance & arrival counts", tags: ["Driver Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Positioning funnel" } } },
    },
    "/drivers/me/analytics/fare-activity": {
      get: { summary: "Driver estimate-only fare activity summary with policy tags", tags: ["Driver Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Fare activity" } } },
    },
    "/drivers/me/analytics/export": {
      get: { summary: "Safe formula-escaped CSV export of driver daily aggregate summary", tags: ["Driver Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "CSV export" } } },
    },
    "/operators/{id}/analytics/summary": {
      get: { summary: "Organization-scoped fleet, utilization, reliability & estimated fare summary", tags: ["Operator Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Operator analytics summary" } } },
    },
    "/operators/{id}/analytics/fleet": {
      get: { summary: "Organization-scoped fleet aggregate indicators", tags: ["Operator Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Fleet metrics" } } },
    },
    "/operators/{id}/analytics/stations": {
      get: { summary: "Organization-scoped station breakdown with k-anonymity & complementary suppression", tags: ["Operator Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Station aggregates" } } },
    },
    "/operators/{id}/analytics/trends": {
      get: { summary: "Organization-scoped daily ride & estimated fare trends", tags: ["Operator Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Daily operator trends" } } },
    },
    "/operators/{id}/analytics/export": {
      get: { summary: "Safe formula-escaped CSV export of operator daily aggregates", tags: ["Operator Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "CSV export" } } },
    },
    "/admin/analytics/overview": {
      get: { summary: "Administrator corridor analytics, forecast evaluation, and worker diagnostics", tags: ["Admin Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Admin analytics overview" } } },
    },
    "/admin/analytics/data-quality": {
      get: { summary: "Data quality issue ledger & reconciliation run log", tags: ["Admin Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Data quality ledger" } } },
    },
    "/admin/analytics/pilot-readiness": {
      get: { summary: "Pilot readiness evidence-gap checklist (no fictional scores)", tags: ["Admin Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Pilot readiness checklist" } } },
    },
    "/admin/analytics/reconcile": {
      post: { summary: "Dry-run default or audited execution of bounded analytics rollup reconciliation", tags: ["Admin Analytics"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Reconciliation run summary" } } },
    },
    "/safety/capabilities": {
      get: { summary: "Public Bengaluru verified emergency guidance, retention matrix, and fail-closed safety gates", tags: ["Trust & Safety"], responses: { "200": { description: "Safety capabilities & guidance" } } },
    },
    "/safety/phase13-contract": {
      get: { summary: "Versioned Phase 13 Security & Scale handoff contract (phase12-to-phase13/v1)", tags: ["Trust & Safety"], responses: { "200": { description: "Handoff schema" } } },
    },
    "/safety/share/exchange": {
      post: { summary: "Exchange URL-fragment trip share token in POST body for sanitized ride summary (no-store)", tags: ["Trip Share"], responses: { "200": { description: "Sanitized ride status summary" }, "410": { description: "Share unavailable, expired, or revoked" } } },
    },
    "/safety/me/preferences": {
      get: { summary: "Get caller safety and low-data preferences", tags: ["Trust & Safety"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Preferences" } } },
      patch: { summary: "Update caller safety and low-data preferences", tags: ["Trust & Safety"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Updated preferences" } } },
    },
    "/safety/me/contacts": {
      get: { summary: "List caller masked trusted contacts (max 5)", tags: ["Trust & Safety"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Trusted contacts" } } },
      post: { summary: "Add trusted contact with HMAC-SHA256 digest and unverified_local recipient state", tags: ["Trust & Safety"], security: [{ bearerAuth: [] }], responses: { "201": { description: "Created contact" } } },
    },
    "/safety/me/contacts/{id}": {
      patch: { summary: "Update trusted contact consent or label", tags: ["Trust & Safety"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Updated contact" } } },
      delete: { summary: "Delete trusted contact and immediately revoke linked active trip shares", tags: ["Trust & Safety"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Deleted" } } },
    },
    "/rides/{id}/shares": {
      post: { summary: "Issue opaque 256-bit trip share token (returned once, HMAC-SHA256 digested)", tags: ["Trip Share"], security: [{ bearerAuth: [] }], responses: { "201": { description: "Share created" } } },
      get: { summary: "List caller share grants for a ride", tags: ["Trip Share"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Share grants" } } },
    },
    "/safety/shares/{id}/revoke": {
      post: { summary: "Immediately revoke a trip share grant", tags: ["Trip Share"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Revoked" } } },
    },
    "/safety/assistance": {
      post: { summary: "Record simulated local safety assistance event with honest delivery state", tags: ["Trust & Safety"], security: [{ bearerAuth: [] }], responses: { "201": { description: "Recorded" } } },
    },
    "/safety/reports": {
      post: { summary: "Submit safety report (no automatic counterparty notice; attachments disabled)", tags: ["Trust & Safety"], security: [{ bearerAuth: [] }], responses: { "201": { description: "Created" } } },
    },
    "/safety/tickets": {
      post: { summary: "Create support ticket", tags: ["Trust & Safety"], security: [{ bearerAuth: [] }], responses: { "201": { description: "Created" } } },
    },
    "/operators/{id}/safety/readiness": {
      get: { summary: "Organization-scoped safety readiness summary with k >= 5 cohort suppression", tags: ["Operator Safety"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Readiness summary" } } },
    },
    "/admin/safety/reports": {
      get: { summary: "Admin safety report moderation queue", tags: ["Admin Safety"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Report queue" } } },
    },
    "/admin/safety/reports/{id}/transition": {
      post: { summary: "CAS moderation state transition with mandatory reason and optional reporter reply", tags: ["Admin Safety"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Transitioned" } } },
    },
    "/admin/safety/reports/{id}/internal-notes": {
      post: { summary: "Append admin-only internal moderation note (hidden from reporter)", tags: ["Admin Safety"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Note added" } } },
    },
    "/admin/safety/readiness": {
      get: { summary: "Fail-closed external delivery/share readiness and worker lease diagnostics", tags: ["Admin Safety"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Readiness" } } },
    },
    "/admin/safety/reconcile": {
      post: { summary: "Dry-run default or audited execution of bounded safety grant/delivery expiry sweep", tags: ["Admin Safety"], security: [{ bearerAuth: [] }], responses: { "200": { description: "Sweep summary" } } },
    },
  },
};
