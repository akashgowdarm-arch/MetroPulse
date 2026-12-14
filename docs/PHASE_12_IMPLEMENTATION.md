# Phase 12 local implementation report

14 December 2026 · MetroPulse · Bengaluru Purple Line · local simulation only

## Scope and ancestry

Workspace C:/Users/Akash/OneDrive/Documents/Metro. Branch phase-12/trust-safety-low-network inherited Phase 10 25f95a8, Phase 11 c389b32, cfeab24 and 7e93c8b, followed by a0a214a. The last commit already rejected forecasts computed after originUtc. Using targetWindowEndUtc as the cutoff would admit forecasts informed by part of the measured interval. The analytics regression verifies the earlier prediction boundary and GET /api/v1/analytics/phase12-contract with phase11-to-phase12/v1. Verification used the current branch, not a separate clean checkout of Phase 11.

Main remained e9c7a55. No remote, deployment or ReturnHub changes. The original .agents/, .vite/ and skills-lock.json were left unstaged. The branch contained unfinished safety files at the start. Their controller and fixture mismatches were corrected in place.

## Delivery status

| Area | Result and evidence |
| --- | --- |
| Verified locally | Masked contacts, owner consent, active trip grants, hashed one-time bearer, exchange, expiry, scoped response, revoke, contact removal, suspension, ordered drop-off and terminal handling. Integration tests exercise access control, idempotency, worker contention and unsupported delivery. |
| Verified locally | Recorded drill, close action, report submission, administrative review, operator suppression, reconnect without drill replay, static offline help and preview fragment removal. |
| Implemented with limited coverage | Contact consent edits, support tickets, location clearing, privacy preferences, API internal notes, worker reconciliation, admin readiness and versioned handoff. The dashboard exposes only a subset of administrative actions. |
| Partial | Kannada emergency guidance and workspace heading. Remaining controls are primarily English. Low-data behavior covers selected maps and driver demand charts. Earlier ride and chat screens retain their existing reconnect policies. |
| Pending verification | Full session-family revocation of existing grants, exhaustive cross-tab races, sustained guessing and rate-limit testing, all server log paths, legacy cache migration, IndexedDB inspection across every role, complete attachment authorization and every theme/language combination. No formal accessibility or capacity claim. |
| Blocked | External contact enrollment and delivery, public sharing, sensitive file uploads, staffed monitoring and real transport operations. No live calls, messages, emergency drills with recipients, payment or deployment. |

[Design, permissions, state transitions and retention](TRUST_SAFETY_DESIGN.md) · [API](API_DOCUMENTATION.md) · [Storage](DATABASE_SCHEMA.md) · [Reviewed mobile offline screenshot](phase12-offline-help.png)

## Prerequisites and isolation

MongoDB listened on 127.0.0.1 port 27017. Aggregate reads before and after the main tests found 16 stations, 16 pickup zones with null capacity, 96 forecasts (all SIMULATED on the recheck), zero observations, zero rides, no disruption collection and nine users in metropulse_dev. No safety fixtures were written there. No local server .env or configured Git remote was found. No validated Atlas, Supabase or SMTP capability was available. No cloud service was probed for delivery.

The old helper could delete development storage. Tests now generate a fresh UUID database, require the expected connected name and loopback address before cleanup, and use a separate random storage directory. Test mode disables Supabase. The browser harness creates synthetic users, imports the metro corridor and starts Express, Vite preview and the simulated FastAPI registry on loopback. Its seed targets the guarded fixture. Earlier browser screenshot paths were redirected inside the workspace. Only reviewed anonymous guidance is included here.

FastAPI /ready returned HTTP 200 but ready=false without a configured registry. With MODEL_REGISTRY_DIR=artifacts/registry, FastAPI TestClient returned ready=true, active_mode=SIMULATED and real_model_loaded=false. The browser runner checked /ready and GET /api/v1/health (200). Real forecasting remains locked.

## Security review and release blockers

Both npm production audits exited 1 against the official registry. Package counts include transitive parents. No forced dependency migration was performed.

| Finding | Exposure and remediation |
| --- | --- |
| Server, two critical packages and one high | MongoDB via Mongoose. [SRV validation](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c) fixed in driver 7.8.0, [timeout handling](https://github.com/advisories/GHSA-77w5-j825-v4qm) in 6.22.0 or 7.8.0, [OIDC callback confusion](https://github.com/advisories/GHSA-c5cf-gf4q-92vj) in 7.9.0. The local configuration rejects SRV, timeoutMS and non-loopback hosts. No OIDC callbacks are configured. npm proposes Mongoose 9.13.4. |
| Client, four high packages and one moderate | React Router GHSA-wrjc-x8rr-h8h6, GHSA-337j-9hxr-rhxg, GHSA-7m2v-44vx-v55w and [GHSA-x8j4-g9rr-8j87](https://github.com/advisories/GHSA-x8j4-g9rr-8j87). Preserve redirect validation. Long or malformed URLs remain a risk. npm proposes react-router-dom 7.18.7. [ws GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) is patched in 8.23.0. The browser uses its native WebSocket. Review Node consumers separately. |
| Both packages | [Zod GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) affects versions below 4.6.6. npm proposes 4.6.7. The API limits JSON to 100 KB and validates input. Those bounds reduce exposure without fixing the dependency. |

Production exposure remains blocked. Review dependency upgrades independently before broadening access. No client .map files were found. Security flags cannot enable external capabilities by themselves. See GET /api/v1/safety/phase13-contract for phase12-to-phase13/v1. The owner must authorize Phase 13 separately. Public origins, provider setup, retention approval, private attachment handling and real-world operation require separate review.

## Reproduction and observations

Run from Metro unless another directory is shown. Local npm.cmd commands are Windows equivalents of npm. The browser runner needs the built client, Chrome, the Python virtual environment, the simulated registry and local MongoDB.

| Command | Outcome |
| --- | --- |
| npm.cmd --prefix server run typecheck and npm.cmd --prefix server run build | Both exited 0 |
| npm.cmd --prefix client run typecheck and npm.cmd --prefix client run build | Both exited 0 |
| npm.cmd --prefix server test -- --silent | 45 passed across 13 files, exit 0 |
| npm.cmd --prefix client test | 20 passed across 3 files, exit 0. Earlier jsdom output included network errors from unmocked requests. |
| In ml-service, .venv/Scripts/python.exe -m pytest -q | 7 passed, 71 warnings, exit 0 |
| In ml-service, .venv/Scripts/python.exe -m pip check | Exit 0. Dependency consistency only. |
| npm.cmd --prefix server run simulate:safety | Exit 0, seed 4212. 200 random token generation and HMAC samples, p95 0.0416 ms. 100 expired grants took 132 ms including insert and cleanup in five sweeps, 1,000 took 2,071 ms in 41 sweeps. One local run, including a final empty sweep per batch. |
| In client and server, npm.cmd audit --omit=dev --registry=https://registry.npmjs.org --fetch-retries=0 --json | Exit 1 each. See above. |

The synthetic harness checks digest stability, uniqueness, contact separation, gate closure, lease exclusion and expiry. Integration and Playwright tests cover specific denial, duplicate and leakage cases. No comprehensive statistical estimate of privacy failures or response latency was made.

The initial sandbox backend run could not reach MongoDB. It passed three tests and skipped 39. The permitted loopback run exceeded two setup timeouts. Raising the setup limit to 60 seconds and correcting synthetic records fixed these runs. An initial full browser run passed 3 of 14 due to login fixture mismatch, mobile overflow and a recurring commute failure. The following full run passed 15 of 15. A subsequent added low-data assertion checked the switch before server confirmation and was corrected to wait for the confirmed state.

The PWA build precached 58 entries (1,674.73 KiB). The safety center chunk was 11,328 bytes. A single Chrome comparison used 80 ms simulated latency, 750,000 bytes/s down and 250,000 bytes/s up with browser cache disabled and service workers blocked. The driver demand route transferred 430,172 bytes across 45 completed requests by default and 321,391 across 43 with low data. Two chart-related resources fell to zero. These figures do not include service worker installation. No comparable Phase 11 precache baseline, isolated peak memory or throttled offline cold-start measurement was established.

## Final verification and local commits

- In server, node --import tsx scripts/browser-safety.ts exited 0 with **16/16 Playwright tests passing** in 3.4 minutes. The harness confirmed fixture removal. Five Phase 12 tests cover public keyboard and axe checks, offline guidance, fragment cleanup, drill and reconnect, sharing with a mocked clipboard, owner revocation, driver reporting, administrator review, operator suppression and low-data mode. The remaining eleven cover earlier phases. Only the static emergency view received a new dedicated axe scan. No tel link was activated.
- After the last server edits, npm.cmd --prefix server run build and npm.cmd --prefix server test -- tests/safety.test.ts --silent both exited 0 with 7/7 focused tests passing. No tests were skipped in the successful suites.
- Backend and isolated fixtures are in 2f0eb6c. Client and browser coverage are in cc6dfe5. The documentation commit follows these two changes on the Phase 12 branch.
- Local status is **partial** against the full acceptance checklist. The exercised paths passed. Remaining privacy, localization, release and measurement gaps above still apply. Phase 13 has not begun.
