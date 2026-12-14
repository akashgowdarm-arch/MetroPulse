# Trust, safety and low-network design

Phase 12 is a local simulation. No dispatch, public sharing, contact verification, GPS broadcast, automatic enforcement, external notification or emergency response is available. Use fictional contacts. The local preview works only on the computer running the app. A person with access to a copied link can read the authorized snapshot until it expires or is revoked.

## Immediate help

The [Ministry of Home Affairs ERSS](https://www.mha.gov.in/emergency-response-support-system-erss) describes 112 as India's unified emergency number, including Bengaluru. Checked 14 December 2026. The public route `/safety/help` displays the number and manual instructions without authentication or API access. A telephone link may open the device dialer. MetroPulse cannot confirm connection, response or delivery. The static shell requires an initial successful install for offline use.

## Permission boundaries

```mermaid
flowchart LR
  Public --> Guidance
  Owner[Active passenger or driver] --> Personal[Own preferences and contacts]
  Owner --> Participant{Assigned driver or own participation}
  Participant --> Grant[Simulated grant]
  Bearer --> Exchange[Rate-limited POST]
  Exchange --> Check[Revalidate grant and assignment]
  Check --> Snapshot[Scoped status]
  Reporter --> Case[Own report]
  Admin --> Review[Review with reason and expected version]
  Review --> Case
  Operator --> Membership[Verified organization and authorized membership]
  Membership --> Aggregate[Suppressed aggregate only]
```

The server checks identity, account status, role, ride and contact ownership. The viewer cannot request arbitrary fields. Status-only omits destinations, ride codes, names, boarding codes, chat, contact information and driver position. API clients can explicitly select pickup station or masked vehicle details. Contacts retain a nickname, optional relationship, masked destination and keyed digest. Owner consent never proves that a recipient has agreed to receive a message.

## Token lifecycle

```mermaid
stateDiagram-v2
  [*] --> Active: Explicit consent and simulated active ride
  Active --> Revoked: Owner or admin revoke, contact removed, suspension
  Active --> Expired: Deadline reached
  Active --> Terminated: Cancellation or interruption
  Active --> Inaccessible: Drop-off or completion
  Inaccessible --> Terminated: Worker cleanup
  Revoked --> [*]
  Expired --> [*]
  Terminated --> [*]
```

A 32-byte random bearer is returned once. Only a keyed SHA-256 digest and key version are written to the grant. An ephemeral development key invalidates links on restart. Production needs a distinct strong secret. A fragment is removed with history replacement before a credential-free POST. The viewer skips the authenticated application, uses no-store, omits referrers, hides on page exit or visibility change and clears a snapshot after at most 15 seconds. Refresh performs a new exchange. A final conditional update checks the active version and deadline. Information already seen or copied cannot be recalled. Clipboard history, browser extensions and screenshots remain risks.

The UI requests 15 minutes. The default ceiling is 120 minutes (15–240), and a request must be at least five minutes. A completed trip becomes inaccessible immediately, even if a grace marker remains for reconciliation. The default grace is ten minutes (0–30). The lease defaults to 60 seconds (15–300), twice the 30-second tick (15–300). Each sweep handles up to 25 candidates per category (5–100). Checks on reads remain necessary because TTL and worker processing are asynchronous. Writes with an idempotency key reserve a unique actor, operation and key before effects. Conflicting payloads or unfinished attempts return a conflict. An interrupted reservation may prevent retry with that key until the 24-hour TTL runs. Check state before resubmitting.

## Assistance and review

```mermaid
flowchart TD
  Danger --> Dial[Manual 112 guidance]
  Drill --> Confirm[User selects local drill]
  Confirm --> Recorded[App event recorded]
  Confirm --> Unknown[Failure or unconfirmed result]
  Recorded --> Preview[Selected consented test recipients only]
  Recorded --> Unavailable[No delivery provider]
  Recorded --> Resolved[User closes drill]
  Report --> Submitted --> UnderReview
  UnderReview --> AwaitingInformation --> UnderReview
  UnderReview --> CaseResolved --> Closed
  Submitted --> Withdrawn
```

Drills are independent of emergency guidance and ordinary case management. They do not change ride status. A local event, simulated delivery row or socket update is never evidence of external delivery. Public replies and internal notes are separate. Administrative transitions use reason and version checking. Support tickets are separate from incident reports. Uploads are disabled until access control, private storage and file scanning are verified. Operator summaries suppress small cohorts and omit case narratives.

## Offline and retention

```mermaid
flowchart LR
  Online --> Offline
  Offline --> Static[Cached guidance if installed]
  Offline --> Block[Hide unverified safety records and disable actions]
  Online --> Degraded[Fetch failed]
  Offline --> Refresh[Reconnect or resume]
  Degraded --> Refresh
  Refresh --> Read[Refresh credentials on eligible GET and read server state]
  Read --> Online
  Grant --> G[30-day TTL]
  Drill --> D[90-day TTL]
  ContactRemoved --> C[24-hour TTL]
  Case --> M[Manual review at 180 days]
```

Workbox uses network-only API access and excludes the share viewer from navigation fallback. It precaches application code, including lazy chunks. Browser storage holds the low-data flag. The app does not queue emergency writes, chat messages or revocations. Safety reads use a user-specific query key, no inactive cache lifetime, one jittered retry, an HTTP timeout, and refresh on reconnection or return to the page. Earlier screens have their own query policies. Browser connectivity only indicates a possible network path. The displayed confirmation time refers to a successful read.

The local low-data flag suppresses optional station maps and the driver demand chart. It does not prevent the service worker from downloading all precached code on installation. Uploaded evidence, cloud provider delivery, verified contact enrollment, full translation, cross-device revocation guarantees and real operational approval remain outside the verified scope.

## Release controls

`SAFETY_ALLOW_EXTERNAL_DELIVERY` and `TRIP_SHARE_ALLOW_PUBLIC` default to false. A flag alone cannot enable either path. Require a separate owner decision, reviewed transport and origin, authorized provider credentials, affirmative recipient consent, auditable delivery evidence and a security review before changing that behavior. Transport operating gates remain independent. Phase 13 remains pending approval.
