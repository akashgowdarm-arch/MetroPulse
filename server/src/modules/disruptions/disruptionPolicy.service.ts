import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import {
  DisruptionPolicyVersionModel,
  type IDisruptionPolicyVersion,
} from "../../models/DisruptionPolicyVersion.model.js";
import {
  DisruptionSourceModel,
  type IDisruptionSource,
} from "../../models/DisruptionSource.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { evaluateRealCommuteGate } from "../commutes/commutePolicy.service.js";
import { evaluateRealPoolingGate } from "../pooling/poolingPolicy.service.js";
import { evaluateRealOperationalGate } from "../positioning/policy.service.js";
import { evaluateRealRideGate } from "../rides/ridePolicy.service.js";

export interface RealDisruptionGateResult {
  allowed: boolean;
  effectiveMode: "SIMULATED" | "REAL";
  blockers: string[];
  flagEnabled: boolean;
  policyAllowReal: boolean;
  policyVersion: string;
}

export async function getOrCreateActiveDisruptionPolicy(): Promise<IDisruptionPolicyVersion> {
  const active = await DisruptionPolicyVersionModel.findOne({ active: true }).sort({
    createdAt: -1,
  });
  if (active) return active;

  try {
    return await DisruptionPolicyVersionModel.create({
      versionTag: "disruption-policy-sim-v1.0",
      active: true,
      allowRealOperational: false,
      corridorIds: ["purple-indiranagar-whitefield"],
      maxAlternativesPerQuery: 8,
      staleNoticeMinutes: 60,
      maxPollRetriesBeforeUnknown: 2,
      conflictResolutionDefault: "require_review",
      fallbackDistanceMode: "straight_line_fallback",
      autoSupersedeOnHigherAuthority: false,
      notes:
        "Default Phase 10 fail-closed disruption policy: real operational dispatch alternatives remain disabled until verified feeds, field-verified zones, and approved tariffs exist.",
    });
  } catch (err: unknown) {
    if ((err as { code?: number })?.code === 11000) {
      const retry = await DisruptionPolicyVersionModel.findOne({ active: true });
      if (retry) return retry;
    }
    throw err;
  }
}

export async function ensureDefaultDisruptionSources(): Promise<IDisruptionSource[]> {
  const defaults = [
    {
      sourceKey: "bmrcl_authorized_feed",
      adapterType: "authorized_feed" as const,
      publisher: "BMRCL / IUDX Authorized Service Alert Feed",
      authorityLevel: "official_partner" as const,
      defaultDataMode: "REAL" as const,
      defaultProvenance: "LIVE" as const,
      licenseSummary: "Requires official BMRCL / IUDX AAA resource licensing",
      termsNote:
        "No public unauthenticated real-time BMRCL GTFS-RT alert feed is published; polling stays disabled unless explicitly authorized and allowlisted.",
      coverageScope: "Namma Metro Purple Line (when authorized)",
      expectedFreshnessMinutes: 5,
      enabled: true,
      pollingEnabled: env.DISRUPTIONS_AUTH_FEED_ENABLED,
      allowedHostnames: env.DISRUPTIONS_FEED_ALLOWED_HOSTS.split(",")
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
      lastPollOutcome: env.DISRUPTIONS_AUTH_FEED_ENABLED
        ? ("unavailable" as const)
        : ("disabled" as const),
      lastPollMessage: env.DISRUPTIONS_AUTH_FEED_ENABLED
        ? "Authorized feed enabled; awaiting poll."
        : "Disabled by default: no public BMRCL alert API authorized.",
      limitations: [
        "No open public real-time BMRCL alert endpoint.",
        "Provider failure yields unknown corridor status, never assumed normal service.",
      ],
    },
    {
      sourceKey: "bmrcl_manual_notices",
      adapterType: "manual_reviewed" as const,
      publisher: "BMRCL Official Website & Reviewed Press Advisories",
      authorityLevel: "official_reviewed_manual" as const,
      defaultDataMode: "REAL" as const,
      defaultProvenance: "SCHEDULED" as const,
      licenseSummary: "Public BMRCL passenger informational notice summary (attribution required)",
      termsNote:
        "Administrator-entered informational summaries derived from published BMRCL notices; kept read-only and never enables real ride dispatch.",
      coverageScope: "Indiranagar – Whitefield Purple Line (informational only)",
      expectedFreshnessMinutes: 120,
      enabled: true,
      pollingEnabled: false,
      allowedHostnames: ["english.bmrc.co.in"],
      lastPollOutcome: "ok" as const,
      lastPollMessage: "Ready for administrator-reviewed notice intake.",
      limitations: [
        "Requires human review and publication; does not provide real-time train telemetry.",
      ],
    },
    {
      sourceKey: "metropulse_sim_disruptions",
      adapterType: "deterministic_simulation" as const,
      publisher: "MetroPulse Deterministic Disruption Simulator",
      authorityLevel: "internal_simulation" as const,
      defaultDataMode: "SIMULATED" as const,
      defaultProvenance: "SIMULATED" as const,
      licenseSummary: "Internal MetroPulse Phase 10 synthetic scenario generator",
      termsNote:
        "Strictly isolated SIMULATED scenarios for development, pilot rehearsal, and automated testing. Must never mix with REAL notices or analytics.",
      coverageScope: "Indiranagar – Whitefield Pilot Corridor (16 stations, 16 candidate zones)",
      expectedFreshnessMinutes: 30,
      enabled: true,
      pollingEnabled: false,
      allowedHostnames: [],
      lastPollOutcome: "ok" as const,
      lastPollMessage: "Deterministic simulator ready.",
      limitations: [
        "Synthetic disruptions are not real BMRCL service alerts.",
      ],
    },
  ];

  const out: IDisruptionSource[] = [];
  for (const spec of defaults) {
    const existing = await DisruptionSourceModel.findOne({ sourceKey: spec.sourceKey });
    if (existing) {
      out.push(existing);
    } else {
      try {
        out.push(await DisruptionSourceModel.create(spec));
      } catch (err: unknown) {
        if ((err as { code?: number })?.code === 11000) {
          const race = await DisruptionSourceModel.findOne({ sourceKey: spec.sourceKey });
          if (race) out.push(race);
        } else {
          throw err;
        }
      }
    }
  }
  return out;
}

export async function evaluateRealDisruptionGate(
  policyArg?: IDisruptionPolicyVersion
): Promise<RealDisruptionGateResult> {
  const policy = policyArg ?? (await getOrCreateActiveDisruptionPolicy());
  const blockers: string[] = [];

  if (!env.DISRUPTIONS_ALLOW_REAL_OPERATIONAL) {
    blockers.push(
      "Environment flag DISRUPTIONS_ALLOW_REAL_OPERATIONAL=false keeps real disruption dispatch alternatives locked."
    );
  }
  if (!policy.allowRealOperational) {
    blockers.push(
      `Active DisruptionPolicyVersion '${policy.versionTag}' has allowRealOperational=false.`
    );
  }

  const [posGate, poolGate, rideGate, commuteGate, fieldVerifiedZones, partnerSource] =
    await Promise.all([
      evaluateRealOperationalGate().catch(() => ({
        realOperationalEnabled: false,
        blockingReasons: ["Positioning gate unavailable."],
      })),
      evaluateRealPoolingGate().catch(() => ({
        realOperationalEnabled: false,
        blockingReasons: ["Pooling gate unavailable."],
      })),
      evaluateRealRideGate().catch(() => ({
        realOperationalEnabled: false,
        blockingReasons: ["Ride gate unavailable."],
      })),
      evaluateRealCommuteGate().catch(() => ({
        realOperationalEnabled: false,
        blockingReasons: ["Commute gate unavailable."],
      })),
      PickupZoneModel.countDocuments({
        reviewStatus: "field_verified",
        operationalStatus: "active",
        capacity: { $gte: 1 },
      }),
      DisruptionSourceModel.findOne({
        adapterType: "authorized_feed",
        enabled: true,
        pollingEnabled: true,
      }).lean(),
    ]);

  if (!posGate.realOperationalEnabled) {
    blockers.push(...posGate.blockingReasons.slice(0, 1));
  }
  if (!poolGate.realOperationalEnabled) {
    blockers.push(...poolGate.blockingReasons.slice(0, 1));
  }
  if (!rideGate.realOperationalEnabled) {
    blockers.push(...rideGate.blockingReasons.slice(0, 1));
  }
  if (!commuteGate.realOperationalEnabled) {
    blockers.push(...commuteGate.blockingReasons.slice(0, 1));
  }
  if (fieldVerifiedZones === 0) {
    blockers.push(
      "Zero field-verified PickupZones with measured positive capacity exist; real operational pickup alternatives cannot be declared safe or legal."
    );
  }
  if (!partnerSource) {
    blockers.push(
      "No authorized live BMRCL / IUDX service-alert partner feed is configured and active."
    );
  }

  return {
    allowed: blockers.length === 0,
    effectiveMode: blockers.length === 0 ? "REAL" : "SIMULATED",
    blockers,
    flagEnabled: env.DISRUPTIONS_ALLOW_REAL_OPERATIONAL,
    policyAllowReal: policy.allowRealOperational,
    policyVersion: policy.versionTag,
  };
}

export async function assertRealDisruptionGateOrThrow(): Promise<void> {
  const gate = await evaluateRealDisruptionGate();
  if (!gate.allowed) {
    throw new AppError(
      `Real operational disruption alternatives remain fail-closed: ${gate.blockers[0] ?? "Prerequisites unmet."}`,
      409,
      "DISRUPTION_REAL_MODE_LOCKED"
    );
  }
}
