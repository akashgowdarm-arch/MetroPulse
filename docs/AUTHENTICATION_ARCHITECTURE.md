# MetroPulse — Authentication & Session Architecture

## 1. Overview

MetroPulse implements stateless short-lived JWT access tokens paired with stateful, revocable, rotating refresh token sessions persisted in MongoDB (`RefreshSessions`).

## 2. Password & Token Security Controls

- **Password Policy:** Minimum 10 characters with uppercase, lowercase, digit, and symbol — OR >= 16-character passphrase with whitespace (up to 128 characters).
- **Bcrypt 72-Byte Safety:** Every password is pre-hashed via `SHA-256 -> Base64` (44 ASCII bytes) prior to `bcrypt` (work factor 12 in dev/prod, 10 in test), eliminating silent 72-byte truncation for long passphrases.
- **Access Tokens:** Signed with `JWT_ACCESS_SECRET`, `15m` default TTL, `tokenType: "access"`, `iss: "metropulse-api"`, `aud: "metropulse-clients"`, and `tokenVersion` checked against `Users.tokenVersion` on every authenticated request.
- **Refresh Tokens:** Signed with distinct `JWT_REFRESH_SECRET`, stored in `HttpOnly`, `SameSite=Lax` cookie scoped to `/api/v1/auth` (never `localStorage`), with only the SHA-256 hash stored in `RefreshSessions`.

## 3. Refresh Token Rotation & Reuse Detection Workflow

```mermaid
sequenceDiagram
    participant C as Client (React PWA)
    participant API as Express Auth (/api/v1/auth/refresh)
    participant DB as MongoDB (RefreshSessions & Users)

    C->>API: POST /refresh (HttpOnly Cookie + X-CSRF-Token)
    API->>API: Verify CSRF cookie == header + Origin + Refresh JWT sig
    API->>DB: Find RefreshSession by sha256(refreshToken)
    alt Session Already Rotated or Revoked
        API->>DB: Revoke ENTIRE tokenFamilyId & log REFRESH_TOKEN_REUSE_DETECTED
        API-->>C: 401 TOKEN_REUSE_DETECTED (Clear Auth Cookies)
    else Active Session & tokenVersion Matches
        API->>DB: Create child RefreshSession (same tokenFamilyId)
        API->>DB: Mark old session revokedAtUtc & replacedByTokenHash
        API-->>C: 200 OK (New Access JWT + New HttpOnly Refresh Cookie)
    end
```

## 4. Email Verification & Password Recovery

- One-time verification and reset tokens are generated with 32 cryptographic random bytes and stored **exclusively as SHA-256 hashes** in `AuthActionTokens` with MongoDB TTL expiration (`24h` for email verification, `30m` for password reset).
- Atomic `findOneAndUpdate({ usedAtUtc: null })` guarantees single-use enforcement.
- `POST /api/v1/auth/forgot-password` returns an identical 200 response regardless of whether an email exists to prevent account enumeration.
- Successful password reset or password change increments `Users.tokenVersion`, revokes all active `RefreshSessions`, and disconnects active Socket.IO connections.
- **Delivery Limitation:** No external SMTP/email API provider is configured in Phase 2 (`EMAIL_PROVIDER=disabled`), so emails are not sent in dev/prod; isolated tests inspect the test-only in-memory capture outbox without exposing tokens in HTTP responses.

## 5. Socket.IO Authentication

- Handshake middleware requires a valid Access JWT (`socket.handshake.auth.token` or Bearer header), verifies `Users.status !== "suspended"` and `tokenVersion` match, and binds the socket strictly to `user:<userId>` and `role:<role>` rooms.
- Arbitrary `join_room` subscriptions are rejected (`FORBIDDEN_ROOM`), and user suspension or `logout-all` triggers `disconnectUserSockets(userId)`.
