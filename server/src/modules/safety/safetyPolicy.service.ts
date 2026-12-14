import { env } from "../../config/env.js";
import { SafetyPolicyVersionModel } from "../../models/SafetyPolicyVersion.model.js";
import { evaluateRealRideGate } from "../rides/ridePolicy.service.js";

export interface EmergencyGuidanceEntry {
  serviceKey: string;
  title: string;
  numberDisplay: string;
  dialValue: string;
  coverage: string;
  officialSource: string;
  verifiedDate: string;
  notes: string;
}

export const VERIFIED_BENGALURU_EMERGENCY_GUIDANCE: EmergencyGuidanceEntry[] = [
  {
    serviceKey: "india_erss_112",
    title: "Universal Emergency Helpline (Police / Fire / Medical)",
    numberDisplay: "112",
    dialValue: "112",
    coverage: "India, including Bengaluru",
    officialSource: "https://www.mha.gov.in/emergency-response-support-system-erss",
    verifiedDate: "2026-12-14",
    notes:
      "Call 112 directly from your phone dialer in any immediate danger. MetroPulse does not connect, monitor, or verify carrier call completion.",
  },
];

export const SAFETY_RETENTION_MATRIX = [
  {
    dataClass: "TripShareGrants (tokenDigest & summary)",
    defaultRetentionDays: 30,
    cleanupMechanism: "Lifecycle termination + expiresAtUtc + retentionExpiresAtUtc TTL index",
    rationale: "Allows post-trip safety review window while preventing indefinite link lifetime.",
  },
  {
    dataClass: "TrustedContacts (masked display & HMAC digest)",
    defaultRetentionDays: null,
    cleanupMechanism: "Linked grants revoked on removal. TTL cleanup after 24 hours.",
    rationale: "Stores minimal contact reference without plaintext bulk address-book scraping.",
  },
  {
    dataClass: "SafetyAssistanceEvents & SafetyDeliveries",
    defaultRetentionDays: 90,
    cleanupMechanism: "90 days after creation via TTL, independent of drill status",
    rationale: "Separates simulated assistance drills from medical or emergency responder records.",
  },
  {
    dataClass: "SafetyReports & SupportTickets",
    defaultRetentionDays: 180,
    cleanupMechanism: "Manual review due at retentionExpiresAtUtc. No automated deletion of case files.",
    rationale: "Preserves incident review trail without exposing narratives to counterparties.",
  },
  {
    dataClass: "DriverCurrentLocations (Phase 6 reused)",
    defaultRetentionDays: 1,
    cleanupMechanism: "POSITIONING_LOCATION_TTL_SECONDS=120s + explicit DELETE /drivers/me/location",
    rationale: "Strict consent withdrawal clears active sample immediately.",
  },
];

export async function getOrCreateSafetyPolicy() {
  const existing = await SafetyPolicyVersionModel.findOne({ active: true });
  if (existing) return existing;
  try {
    return await SafetyPolicyVersionModel.create({
      versionTag: "safety-policy-sim-v1.0",
      active: true,
      allowExternalDelivery: false,
      allowPublicTripShare: false,
      maxShareTtlMinutes: env.SAFETY_SHARE_MAX_TTL_MINUTES,
      terminalGraceMinutes: env.SAFETY_SHARE_TERMINAL_GRACE_MINUTES,
      maxTrustedContactsPerUser: 5,
      workerIntervalSeconds: env.SAFETY_WORKER_INTERVAL_SECONDS,
      workerBatchSize: env.SAFETY_WORKER_BATCH_SIZE,
      workerLeaseSeconds: env.SAFETY_WORKER_LEASE_SECONDS,
      reason: "Initial Phase 12 fail-closed safety policy baseline.",
    });
  } catch (err) {
    if ((err as { code?: number } | null)?.code === 11000) {
      const retry = await SafetyPolicyVersionModel.findOne({ active: true });
      if (retry) return retry;
    }
    throw err;
  }
}

export async function evaluateExternalSafetyGate() {
  const policy = await getOrCreateSafetyPolicy();
  const rideGate = await evaluateRealRideGate();

  const deliveryBlockers: string[] = ["No reviewed provider or verified recipient delivery channel."];
  if (!env.SAFETY_ALLOW_EXTERNAL_DELIVERY) {
    deliveryBlockers.push("SAFETY_ALLOW_EXTERNAL_DELIVERY=false keeps SMS/email emergency dispatch disabled.");
  }
  if (env.EMAIL_PROVIDER === "disabled") {
    deliveryBlockers.push("EMAIL_PROVIDER=disabled; no verified outbound SMTP/SMS gateway is configured.");
  }

  const shareBlockers: string[] = ["Public origin and security review not approved."];
  if (!env.TRIP_SHARE_ALLOW_PUBLIC) {
    shareBlockers.push("TRIP_SHARE_ALLOW_PUBLIC=false locks trip share viewer links to loopback development only.");
  }
  if (!env.CLIENT_URL.startsWith("https://")) {
    shareBlockers.push("CLIENT_URL uses non-HTTPS local origin; external verified HTTPS host is required for public share viewers.");
  }

  return {
    policyVersion: policy.versionTag,
    effectiveMode: "SIMULATED" as const,
    rideMode: rideGate.effectiveMode,
    externalDeliveryAllowed: false,
    publicShareAllowed: false,
    externalDeliveryFlag: env.SAFETY_ALLOW_EXTERNAL_DELIVERY,
    publicShareFlag: env.TRIP_SHARE_ALLOW_PUBLIC,
    privateAttachmentUploadSupported: false,
    privateAttachmentBlocker:
      "Supabase private storage / AV malware scanning remain unconfigured; file uploads stay disabled for safety reports.",
    deliveryBlockers,
    shareBlockers,
    maxShareTtlMinutes: policy.maxShareTtlMinutes,
    terminalGraceMinutes: policy.terminalGraceMinutes,
    maxTrustedContactsPerUser: policy.maxTrustedContactsPerUser,
  };
}

export async function getPhase13HandoffContract() {
  const gate = await evaluateExternalSafetyGate();
  return {
    contractVersion: "phase12-to-phase13/v1",
    phaseProduced: 12,
    phaseConsumedBy: 13,
    policyVersion: gate.policyVersion,
    operationalMode: gate.effectiveMode,
    implementedSafetyRoutes: [
      "/api/v1/safety/capabilities",
      "/api/v1/safety/me/preferences",
      "/api/v1/safety/me/contacts",
      "/api/v1/rides/:id/shares",
      "/api/v1/safety/share/exchange",
      "/api/v1/safety/assistance",
      "/api/v1/safety/me/assistance",
      "/api/v1/safety/reports",
      "/api/v1/safety/me/reports",
      "/api/v1/safety/tickets",
      "/api/v1/safety/me/tickets",
      "/api/v1/operators/:id/safety/readiness",
      "/api/v1/admin/safety/reports",
      "/api/v1/admin/safety/readiness",
      "/api/v1/admin/safety/reconcile",
    ],
    threatModel: ["Forwarded bearer links","Stale access after revocation","Cross-party disclosure","Duplicate requests","Offline replay"],
    testInventory: ["tests/safety.test.ts","tests/rides.test.ts","e2e/phase12.spec.ts","simulate:safety"],
    storagePolicy: "Network-only API. Memory-only viewer. No background replay. Local storage limited to the low-data preference for this feature.",
    securityControlsEstablished: [
      "Opaque 256-bit trip share tokens with keyed HMAC-SHA256 digest storage (never plaintext DB/log/localStorage).",
      "Fragment-to-POST share exchange with Cache-Control: no-store and Referrer-Policy: no-referrer.",
      "Active/expired/revoked grant enforcement on every viewer read; automatic revocation on ride terminal, contact delete, and suspension.",
      "Separated internalNotes vs reporter publicResponses on SafetyReports; zero automatic counterparty alerting.",
      "NetworkOnly PWA API rule & /safety/share navigateFallbackDenylist preventing offline Share/Safety cache leakage.",
    ],
    unresolvedDependencyBlockers: [
      "server: GHSA-qmhq-mh7j-xr7c, GHSA-77w5-j825-v4qm, GHSA-c5cf-gf4q-92vj (mongodb/mongoose), GHSA-mrhx-c7xc-m3w5 (zod) — mitigated locally via validateSafeMongoUri and loopback HOST=127.0.0.1.",
      "client: react-router, ws and zod (4 high and 1 moderate across dependency tree) — deferred to Phase 13 SemVerMajor security & performance testing.",
    ],
    externalServiceBlockers: [
      ...gate.deliveryBlockers,
      ...gate.shareBlockers,
      gate.privateAttachmentBlocker,
    ],
    recommendedPhase13Targets: [
      "Validate mongoose@9, zod@4, react-router-dom@7.18.7+ upgrades cleanly.",
      "Execute OWASP ASVS, IDOR/CSRF fuzzing, and k6/Artillery concurrency testing.",
    ],
  };
}
