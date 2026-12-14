# MetroPulse — Driver, Vehicle & Operator Verification Flow

## 1. Driver & Vehicle Onboarding Lifecycle

```mermaid
flowchart TD
    REG["1. Register as Driver\n(User + DriverProfile: pending)"] --> PROF["2. Complete Profile\n(Category, Experience, Masked License, Stations)"]
    PROF --> VEH["3. Register Vehicle\n(Unique Reg #, Capacity, Pending Status)"]
    VEH --> DOC["4. Upload Private Documents\n(JPEG/PNG/PDF Magic-Byte Validated)"]
    DOC --> SUB["5. Submit Verification\n(Status -> under_review)"]
    SUB --> REV{"6. Admin Review\n(/admin/drivers/:id/review)"}
    REV -- "Rejected (Reason Required)" --> FIX["Driver Updates & Resubmits"]
    FIX --> SUB
    REV -- "Approved" --> ACT["Operational Readiness Unlocked\n(Vehicle Approved -> active)"]
```

## 2. Mobility Operator Onboarding Lifecycle

1. Operator registers (`role: "operator"`, `organizationName` required), creating `MobilityOperators` (`verificationStatus: "pending"`, `operationalStatus: "inactive"`) and an active `owner` record in `OperatorMemberships`.
2. Operator uploads supporting documents (`operator_registration`) and submits `POST /api/v1/operators/:id/verification` (`under_review`).
3. Until an administrator approves the organization (`verificationStatus: "approved"`, `operationalStatus: "active"`), `POST /api/v1/operators/:id/members/invite` is blocked with `403 OPERATOR_NOT_VERIFIED`.
4. Once approved, organization owners/managers can invite fleet drivers or dispatchers (`invited` -> invitee accepts `active`).

## 3. Private Document Storage Architecture

- **Validation Controls:** `multer` 5 MB memory limit, strict MIME allowlist (`image/jpeg`, `image/png`, `application/pdf`), and **magic-byte signature verification** (`0xFFD8FF`, `0x89504E47`, `%PDF-`) before persisting bytes.
- **Randomized Object Keys:** Stored as `<entityType>/<ownerUserId>/<uuid>.<ext>` with SHA-256 integrity checksum.
- **Short-Lived Signed Access:** `GET /api/v1/verification-documents/:id/access` verifies owner or admin authorization and issues an HMAC-signed token valid for `120s`.
- **External Storage Status:** Supabase Storage credentials (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`) are not configured in this session. In `development`/`test`, an isolated private local fallback directory (`server/.private-storage-dev/`, gitignored) is used; in `production`, unconfigured Supabase throws `503 STORAGE_UNCONFIGURED`.
- **Disclaimer:** Document review in MetroPulse represents internal platform review only and does **not** constitute government-backed driving licence or RC verification.
