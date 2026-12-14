# MetroPulse — Test & Regression Report (Phase 11)

**Date:** 2026-12-09  
**Branch:** `phase-11/driver-operator-analytics`  
**Isolated Test DB:** `mongodb://127.0.0.1:27017/metropulse_test`  
**Ephemeral E2E DB:** `mongodb://127.0.0.1:27017/metropulse_e2e` (dropped cleanly post-run)  
**Development DB:** `mongodb://127.0.0.1:27017/metropulse_dev`

---

## 1. Execution Summary

| Suite / Check | Status | Observed Result |
| :--- | :---: | :--- |
| **Backend TypeScript Check** (`server`: `npm run typecheck`) | **Passed** | Exit code `0` (`tsc --noEmit`) |
| **Backend Production Build** (`server`: `npm run build`) | **Passed** | Exit code `0` (`dist/data/bmrclPurpleCorridor.json` copied) |
| **Backend Automated Tests** (`server`: `npm test`) | **Passed** | Exit code `0`; `12` test files, `38/38` passed (`tests/analytics.test.ts` `2/2` + Phase 2, 4, 5, 6, 7, 8, 9 & 10 suites) |
| **Analytics Golden Simulation & Scale** (`server`: `npm run simulate:analytics`) | **Passed** | Exit code `0`; `seed=4211`, golden `3600s`/`10001p` verified; `100` drivers `p50=2.83ms`, `1,000` drivers `p50=29.47ms` |
| **Frontend TypeScript Check** (`client`: `npm run typecheck`) | **Passed** | Exit code `0` (`tsc --noEmit`) |
| **Frontend Production Build** (`client`: `npm run build`) | **Passed** | Exit code `0`; `55` PWA precache entries (`1656.63 KiB`); `DriverAnalyticsPage` `11.98 kB` (`3.57 kB` gzip), `OperatorAnalyticsPage` `9.59 kB` (`2.97 kB` gzip), `AdminAnalyticsPage` `10.64 kB` (`3.19 kB` gzip) |
| **Frontend Vitest Unit/Component Tests** (`client`: `npm test`) | **Passed** | Exit code `0`; `3` test files, `20/20` passed (`AuthFlows` 4, `WelcomePage` 1, `RoleWorkspaces` 15 incl. Phase 11 pages) |
| **Python ML Service Pytest Suite** (`ml-service`: `.venv\Scripts\python.exe -m pytest -q`) | **Passed** | Exit code `0`; `7/7` passed (`tests/test_health.py` & `tests/test_ml_pipeline.py`) |
| **Playwright Chrome E2E & WCAG AA Suite** (`client`: `npx playwright test`) | **Passed** | Exit code `0`; `11/11` tests passed (`6.1m`) across `phase3.spec.ts`–`phase11.spec.ts` against Uvicorn `:8000`, Express `:5000`, MongoDB, and Vite preview `:5173` |

---

## 2. Phase 11 Verification Coverage

1. **Backend Reducers, Availability Telemetry, Privacy & Reconciliation (`server/tests/analytics.test.ts`, `2` tests):**
   - Verified union of overlapping availability/occupied intervals, open expired interval truncation at `expiresAtUtc`, `10,001`-paise split conservation counted once, forecast anti-leakage exclusion, `k=5` complementary suppression preventing subgroup differencing, and spreadsheet formula injection escaping (`=`, `+`, `@`).
   - Verified live forward `DriverAvailabilityIntervals` tracking across online/heartbeat-expiry/offline transitions, strict operator ownership isolation, `SIMULATED` vs `REAL` mode separation, passenger `403` isolation, concurrent worker `AnalyticsJobLease` serialization, dry-run/audited rollup execution, `unavailable` `REAL` forecast quality with `0` real observations, CSV export headers (`X-Content-Type-Options: nosniff`), and `GET /api/v1/analytics/phase12-contract` (`phase11-to-phase12/v1`).
2. **Frontend Unit & Component Tests (`client/src/__tests__/RoleWorkspaces.test.tsx`, `15` tests):**
   - Verified `DriverAnalyticsPage` (`Estimate-only` + `Real Cash / Payout: Unavailable` disclosures), `OperatorAnalyticsPage` (`Suppressed (<k)` + k-anonymity notice), and `AdminAnalyticsPage` (`FAIL-CLOSED LOCKED` real gate, `Pilot Readiness Evidence-Gap Checklist`, `Forecast Error (unavailable)`).
3. **Full-Stack Chrome E2E & Accessibility (`client/e2e/phase3.spec.ts`–`phase11.spec.ts`, `11` tests):**
   - Passed all `11/11` specs cleanly (`6.1m`) with zero console errors, `0` `@axe-core/playwright` (`wcag2a`, `wcag2aa`) violations, responsive `360`/`768`/`1440` zero horizontal overflow, dry-run + live reconciliation execution, and zero financial/org cache leaks in `localStorage` (`phase11-driver-analytics-desktop.png`, `phase11-operator-analytics-desktop.png`, `phase11-admin-analytics-desktop.png`).

---

## 3. Dependency Security Audits (`npm audit --omit=dev --registry=https://registry.npmjs.org/`)

- **`server` (`--omit=dev`):** `3` vulnerabilities (`1` high `zod <4.6.6` `GHSA-mrhx-c7xc-m3w5`; `2` critical `mongodb <6.22.0` `GHSA-qmhq-mh7j-xr7c` SRV redirect and `GHSA-77w5-j825-v4qm` `timeoutMS` reply exposure via `mongoose`, patched upstream in breaking `zod@4` / `mongoose@9` majors). Mitigated locally via `validateSafeMongoUri`, loopback `HOST=127.0.0.1`, and `100kb` JSON body caps; remains documented production blocker.
- **`client` (`--omit=dev`):** `6` vulnerabilities (`1` moderate, `5` high across `react-router-dom`/`react-router`, `ws` via `socket.io-client`, and `zod`; `0` critical). Mitigated via safe internal redirect guards and browser native WebSockets.


## Phase 12 local safety preview

The local browser harness uses a generated test database, test-only storage, synthetic credentials and a simulated ML model. Run node --import tsx scripts/browser-safety.ts from server after building client. The harness uses Windows Python from the project virtual environment and locally installed Chrome. Keep ports 5000, 5173 and 8000 available. Screenshots remain in ignored test output unless separately reviewed.

See the [design](TRUST_SAFETY_DESIGN.md) and [verification report](PHASE_12_IMPLEMENTATION.md).
