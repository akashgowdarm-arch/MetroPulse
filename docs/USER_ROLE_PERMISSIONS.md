# MetroPulse — User Role & Permission Matrix

## 1. Implemented Roles

| Role | Registration | Initial Verification | Privileged Escalation Guard |
| :--- | :--- | :--- | :--- |
| **`passenger`** | Public registration | Active account | Cannot self-upgrade to driver, operator, or admin |
| **`driver`** | Public registration | `DriverProfile.verificationStatus = "pending"` | Unapproved drivers blocked from verified operational endpoints |
| **`operator`** | Public onboarding | `MobilityOperator.verificationStatus = "pending"`, `operationalStatus = "inactive"` | Unverified operators cannot invite or manage fleet memberships |
| **`admin`** | **Controlled bootstrap only** | Active | Public registration with `role: "admin"` explicitly rejected (`403`) |

## 2. Authorization Middleware Matrix

| Capability / Endpoint Group | `passenger` | `driver` (pending) | `driver` (approved) | `operator` (pending) | `operator` (approved) | `admin` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Auth & Own Session Management (`/auth/*`) | Allowed | Allowed | Allowed | Allowed | Allowed | Allowed |
| Own User Profile (`/users/me`) | Allowed | Allowed | Allowed | Allowed | Allowed | Allowed |
| Own Driver Profile & Submission (`/drivers/me*`) | Denied (403) | Allowed | Allowed | Denied (403) | Denied (403) | Denied (403) |
| Verified Driver Operations (`/drivers/me/operational-readiness`) | Denied (403) | Denied (403) | **Allowed** | Denied (403) | Denied (403) | Denied (403) |
| Own Vehicle Registration (`/vehicles*`) | Denied (403) | Allowed | Allowed | Allowed | Allowed | Read/Patch Own or Admin |
| Own Operator Profile & Verification (`/operators*`) | Denied (403) | Denied (403) | Denied (403) | Allowed | Allowed | Read/Manage |
| Invite/Manage Operator Members (`/operators/:id/members*`) | Denied (403) | Invitee Accept/Decline Only | Invitee Accept/Decline Only | **Denied (403)** | **Allowed (Own Org Only)** | Allowed |
| Private Document Upload & Own Access (`/verification-documents*`) | Own Profile Only | Own Driver/Vehicle | Own Driver/Vehicle | Own Operator/Vehicle | Own Operator/Vehicle | Read Any via Signed Access |
| Admin Queues, Reviews, Suspensions, Audit Logs (`/admin/*`) | Denied (403) | Denied (403) | Denied (403) | Denied (403) | Denied (403) | **Allowed** |

## 3. Isolation & Suspension Guarantees

- **Cross-Account Protection:** Resource ownership checks (`requireResourceOwnership`) block access to other drivers' vehicles or verification documents (`403 OWNERSHIP_REQUIRED`).
- **Cross-Organization Protection:** `requireOperatorMembership` ensures Operator A cannot read or modify Operator B's organization or member roster (`403 OPERATOR_MEMBERSHIP_REQUIRED`).
- **Account Suspension:** `requireActiveAccount`, login, refresh, and Socket.IO handshake all reject `status === "suspended"`, and suspending a user immediately increments `tokenVersion`, revokes all `RefreshSessions`, and disconnects live sockets.
