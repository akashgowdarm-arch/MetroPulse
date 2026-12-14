# MetroPulse — API Design

## 1. Conventions & Standards

- **Base Path:** `/api/v1`
- **Transport:** JSON over HTTPS; WebSockets via Socket.IO for real-time updates.
- **Validation:** Every request body, query, and route parameter validated via `zod`.
- **Error Envelope:** Consistent `{ code, message, details? }` payload without leaking stack traces in production.
- **Monetary Values:** Integer paise (`INR * 100`).
- **Timestamps:** ISO-8601 UTC strings (`Z`).
- **OpenAPI / Swagger UI:** Served at `GET /api/v1/docs`.

## 2. Phase 1 Implemented Endpoint

### `GET /api/v1/health`
Returns safe operational status for the backend, MongoDB connectivity, and optional ML service availability:
```json
{
  "status": "ok",
  "service": "metropulse-api",
  "version": "0.1.0",
  "environment": "development",
  "timestamp": "2026-12-07T16:30:00.000Z",
  "uptimeSeconds": 42,
  "dataMode": "simulation",
  "demoMode": true,
  "dependencies": {
    "database": {
      "status": "connected",
      "name": "metropulse_dev"
    },
    "mlService": {
      "status": "unavailable",
      "modelLoaded": false
    }
  }
}
```
Note: If `ml-service` is offline, the API reports `mlService.status: "unavailable"` while keeping core API health intact (`"ok"` when database is connected, `"degraded"` otherwise).

## 3. Authentication Architecture (Planned Phase 2)

```mermaid
sequenceDiagram
    participant C as Client (React PWA)
    participant API as Express API (/api/v1/auth)
    participant DB as MongoDB (Users & RefreshSessions)

    C->>API: POST /auth/login (email, password)
    API->>DB: Lookup User by email
    DB-->>API: User record (passwordHash, role, status)
    API->>API: bcrypt.compare(password, passwordHash)
    API->>DB: Store hashed Refresh Token in RefreshSessions (TTL)
    API-->>C: 200 OK (Short-lived Access JWT + HttpOnly Refresh Cookie / Token)

    C->>API: GET /api/v1/protected (Authorization: Bearer accessJWT)
    API->>API: Verify Access JWT + Role RBAC + Resource Ownership
    API-->>C: 200 OK (Protected Data)

    C->>API: POST /auth/refresh
    API->>DB: Verify RefreshSession not revoked & rotate token hash
    DB-->>API: Valid session
    API-->>C: 200 OK (New Access JWT + Rotated Refresh Token)
```

## 4. Planned Domain Endpoints (Phases 2–12)

| Domain | Prefix | Key Planned Operations |
| :--- | :--- | :--- |
| **Auth** | `/api/v1/auth` | `POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /me` |
| **Metro** | `/api/v1/metro` | `GET /stations`, `GET /stations/:id/arrivals`, `GET /disruptions` |
| **Forecasts** | `/api/v1/forecasts` | `GET /stations/:id`, `GET /corridor/heatmap` |
| **Positioning** | `/api/v1/positioning` | `PATCH /driver/availability`, `GET /driver/recommendations`, `POST /recommendations/:id/respond` |
| **Rides** | `/api/v1/rides` | `POST /estimate`, `POST /requests`, `POST /requests/:id/accept`, `PATCH /:id/status` |
| **Pooling** | `/api/v1/pooling` | `GET /matches/:requestId`, `POST /matches/:id/consent` |
| **Commutes** | `/api/v1/commutes` | `GET /`, `POST /`, `PATCH /:id`, `DELETE /:id` |
| **Operators** | `/api/v1/operators` | `GET /fleet`, `POST /fleet/drivers`, `GET /analytics` |
| **Safety** | `/api/v1/safety` | `POST /documents/upload-url`, `POST /reports`, `GET /rides/:id/share` |
| **Admin** | `/api/v1/admin` | `GET /verifications`, `PATCH /verifications/:id`, `GET /audit-logs`, `GET /pilot-metrics` |
