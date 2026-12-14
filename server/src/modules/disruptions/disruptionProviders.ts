import crypto from "node:crypto";
import net from "node:net";
import { z } from "zod";
import { env } from "../../config/env.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import type {
  DisruptionAuthorityLevel,
  DisruptionPollOutcome,
} from "../../models/DisruptionSource.model.js";
import type {
  CorridorSegmentDirection,
  DisruptionEstimatedImpactLevel,
  DisruptionIncidentType,
  IAffectedSegment,
} from "../../models/ServiceDisruption.model.js";
import type { DataMode } from "../../types/provenance.js";

export interface NormalizedDisruptionEventInput {
  upstreamEventId?: string | null;
  incidentType: DisruptionIncidentType;
  sourceSeverityLabel?: string | null;
  estimatedImpactLevel: DisruptionEstimatedImpactLevel;
  corridorId: string;
  affectedStationCodes: string[];
  affectedSegments: IAffectedSegment[];
  restrictedPickupZoneCodes: string[];
  restrictedEntranceIds: string[];
  title: string;
  summaryPlainText: string;
  uncertaintyNote?: string | null;
  confidenceExplanation: string;
  publishedAtUtc: Date;
  effectiveStartUtc: Date;
  effectiveEndUtc?: Date | null;
  delayMinutesReported?: number | null;
  evidenceExcerpt?: string | null;
  evidenceUrl?: string | null;
  scenarioKey?: string | null;
}

export interface DisruptionProviderFetchResult {
  providerId: string;
  sourceKey: string;
  publisher: string;
  authorityLevel: DisruptionAuthorityLevel;
  dataMode: "SIMULATED" | "REAL";
  provenance: DataMode;
  fetchOutcome: DisruptionPollOutcome;
  retrievedAtUtc: Date;
  coverageNote: string;
  limitations: string[];
  errorCode?: string | null;
  errorMessage?: string | null;
  events: NormalizedDisruptionEventInput[];
}

export interface DisruptionProvider {
  readonly providerId: string;
  readonly sourceKey: string;
  fetchDisruptions(params: {
    nowUtc?: Date;
    scenarioKeys?: string[];
  }): Promise<DisruptionProviderFetchResult>;
}

const KNOWN_INCIDENT_TYPES = new Set<DisruptionIncidentType>([
  "delay",
  "reduced_frequency",
  "partial_suspension",
  "station_closed",
  "segment_closed",
  "entrance_restricted",
  "planned_maintenance",
  "service_resumed",
  "unknown",
]);

export function mapUpstreamIncidentType(raw?: string | null): DisruptionIncidentType {
  if (!raw) return "unknown";
  const normalized = raw.trim().toLowerCase() as DisruptionIncidentType;
  return KNOWN_INCIDENT_TYPES.has(normalized) ? normalized : "unknown";
}

export function isDisallowedPrivateHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal") ||
    lower === "::1"
  ) {
    return true;
  }
  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split(".").map(Number);
    if (
      parts[0] === 10 ||
      parts[0] === 127 ||
      parts[0] === 0 ||
      (parts[0] === 169 && parts[1] === 254) ||
      (parts[0] === 192 && parts[1] === 168) ||
      (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
    ) {
      return true;
    }
  }
  if (ipVersion === 6) {
    if (lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd")) {
      return true;
    }
  }
  return false;
}

export function validateAllowlistedHttpsUrl(
  rawUrl: string,
  allowedHosts: string[]
): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (isDisallowedPrivateHost(host)) return null;
    if (allowedHosts.length === 0) return null;
    const match = allowedHosts.some((allowed) => {
      const clean = allowed.trim().toLowerCase();
      return clean.length > 0 && (host === clean || host.endsWith(`.${clean}`));
    });
    return match ? parsed : null;
  } catch {
    return null;
  }
}

const authorizedFeedPayloadZod = z.object({
  feedVersion: z.string().max(40).optional(),
  events: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(120),
        incidentType: z.string().trim().max(60).optional(),
        severityLabel: z.string().trim().max(60).optional(),
        corridorId: z.string().trim().max(80).default("purple-indiranagar-whitefield"),
        affectedStationCodes: z.array(z.string().trim().max(24)).max(32).default([]),
        restrictedPickupZoneCodes: z.array(z.string().trim().max(40)).max(32).default([]),
        title: z.string().trim().min(3).max(180),
        summary: z.string().trim().min(5).max(700),
        publishedAtUtc: z.string().datetime(),
        effectiveStartUtc: z.string().datetime(),
        effectiveEndUtc: z.string().datetime().nullable().optional(),
        delayMinutesReported: z.number().int().min(0).max(240).nullable().optional(),
      })
    )
    .max(50),
});

export class AuthorizedFeedAdapter implements DisruptionProvider {
  readonly providerId = "bmrcl-authorized-feed-v1";
  readonly sourceKey = "bmrcl_authorized_feed";

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async fetchDisruptions(params: {
    nowUtc?: Date;
  }): Promise<DisruptionProviderFetchResult> {
    const nowUtc = params.nowUtc ?? new Date();
    const base = {
      providerId: this.providerId,
      sourceKey: this.sourceKey,
      publisher: "BMRCL / IUDX Authorized Service Alert Feed",
      authorityLevel: "official_partner" as const,
      dataMode: "REAL" as const,
      provenance: "LIVE" as const,
      retrievedAtUtc: nowUtc,
      coverageNote: "Indiranagar – Whitefield corridor (partner feed scope)",
      limitations: [
        "Missing or failed feed updates never imply normal metro operations.",
      ],
    };

    if (!env.DISRUPTIONS_AUTH_FEED_ENABLED || !env.DISRUPTIONS_AUTH_FEED_URL) {
      return {
        ...base,
        fetchOutcome: "disabled",
        errorCode: "AUTHORIZED_FEED_NOT_CONFIGURED",
        errorMessage: "No public unauthenticated BMRCL service-alert feed is configured.",
        events: [],
      };
    }

    const allowedHosts = env.DISRUPTIONS_FEED_ALLOWED_HOSTS.split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const safeUrl = validateAllowlistedHttpsUrl(env.DISRUPTIONS_AUTH_FEED_URL, allowedHosts);
    if (!safeUrl) {
      return {
        ...base,
        fetchOutcome: "error",
        errorCode: "DISALLOWED_FEED_URL",
        errorMessage: "Configured feed URL failed HTTPS allowlist / SSRF validation.",
        events: [],
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.DISRUPTIONS_FEED_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(safeUrl.toString(), {
        method: "GET",
        redirect: "error",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });

      if (!response.ok) {
        return {
          ...base,
          fetchOutcome: "error",
          errorCode: `FEED_HTTP_${response.status}`,
          errorMessage: `Authorized feed returned HTTP ${response.status}; corridor status remains unknown.`,
          events: [],
        };
      }

      const rawText = await response.text();
      if (Buffer.byteLength(rawText, "utf8") > env.DISRUPTIONS_MAX_RESPONSE_BYTES) {
        return {
          ...base,
          fetchOutcome: "error",
          errorCode: "FEED_RESPONSE_TOO_LARGE",
          errorMessage: "Feed payload exceeded DISRUPTIONS_MAX_RESPONSE_BYTES.",
          events: [],
        };
      }

      const parsed = authorizedFeedPayloadZod.safeParse(JSON.parse(rawText));
      if (!parsed.success) {
        return {
          ...base,
          fetchOutcome: "error",
          errorCode: "FEED_SCHEMA_INVALID",
          errorMessage: "Upstream feed payload failed schema validation.",
          events: [],
        };
      }

      const events: NormalizedDisruptionEventInput[] = parsed.data.events.map((ev) => {
        const mappedType = mapUpstreamIncidentType(ev.incidentType);
        return {
          upstreamEventId: sanitizePlainText(ev.id),
          incidentType: mappedType,
          sourceSeverityLabel: ev.severityLabel ? sanitizePlainText(ev.severityLabel) : null,
          estimatedImpactLevel:
            mappedType === "station_closed" || mappedType === "segment_closed"
              ? "high"
              : mappedType === "unknown"
                ? "unknown"
                : "moderate",
          corridorId: ev.corridorId,
          affectedStationCodes: ev.affectedStationCodes.map((c) => c.toUpperCase()),
          affectedSegments: [],
          restrictedPickupZoneCodes: ev.restrictedPickupZoneCodes.map((z) => z.toUpperCase()),
          restrictedEntranceIds: [],
          title: sanitizePlainText(ev.title),
          summaryPlainText: sanitizePlainText(ev.summary),
          uncertaintyNote:
            mappedType === "unknown"
              ? "Unrecognized upstream classification retained as 'unknown' pending admin review."
              : null,
          confidenceExplanation:
            "Received from configured official feed; requires lifecycle publication review before public advisory visibility.",
          publishedAtUtc: new Date(ev.publishedAtUtc),
          effectiveStartUtc: new Date(ev.effectiveStartUtc),
          effectiveEndUtc: ev.effectiveEndUtc ? new Date(ev.effectiveEndUtc) : null,
          delayMinutesReported: ev.delayMinutesReported ?? null,
          evidenceExcerpt: sanitizePlainText(ev.summary).slice(0, 280),
          evidenceUrl: safeUrl.origin,
          scenarioKey: null,
        };
      });

      return {
        ...base,
        fetchOutcome: "ok",
        events,
      };
    } catch (err: unknown) {
      return {
        ...base,
        fetchOutcome: "unavailable",
        errorCode: "FEED_FETCH_FAILED",
        errorMessage:
          err instanceof Error
            ? `Feed unavailable (${err.message.slice(0, 140)}).`
            : "Authorized feed unavailable.",
        events: [],
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

export class UnavailableProvider implements DisruptionProvider {
  readonly providerId = "bmrcl-unavailable-provider-v1";
  readonly sourceKey = "bmrcl_authorized_feed";

  async fetchDisruptions(params: {
    nowUtc?: Date;
  }): Promise<DisruptionProviderFetchResult> {
    return {
      providerId: this.providerId,
      sourceKey: this.sourceKey,
      publisher: "Unavailable Transit Alert Provider",
      authorityLevel: "unknown",
      dataMode: "REAL",
      provenance: "ESTIMATED",
      fetchOutcome: "unavailable",
      retrievedAtUtc: params.nowUtc ?? new Date(),
      coverageNote: "Transit alert coverage unavailable; status must render as unknown.",
      limitations: ["Provider unavailable: do not infer normal metro service."],
      errorCode: "PROVIDER_UNAVAILABLE",
      errorMessage: "No live transit alert source connected.",
      events: [],
    };
  }
}

export class DeterministicSimulationProvider implements DisruptionProvider {
  readonly providerId = "metropulse-sim-disruptions-v1";
  readonly sourceKey = "metropulse_sim_disruptions";

  async fetchDisruptions(params: {
    nowUtc?: Date;
    scenarioKeys?: string[];
  }): Promise<DisruptionProviderFetchResult> {
    const nowUtc = params.nowUtc ?? new Date();
    const t0 = new Date(nowUtc.getTime() - 10 * 60_000);
    const tPlus2h = new Date(nowUtc.getTime() + 120 * 60_000);
    const tPlus3h = new Date(nowUtc.getTime() + 180 * 60_000);

    const catalog: Record<string, NormalizedDisruptionEventInput> = {
      sim_segment_byph_kram: {
        upstreamEventId: "SIM-PURPLE-BYPH-KRAM-01",
        incidentType: "segment_closed",
        sourceSeverityLabel: "SIM_HIGH",
        estimatedImpactLevel: "high",
        corridorId: "purple-indiranagar-whitefield",
        affectedStationCodes: ["BYPH", "BNN", "KRAM"],
        affectedSegments: [
          {
            fromStationCode: "BYPH",
            toStationCode: "KRAM",
            direction: "both" as CorridorSegmentDirection,
          },
        ],
        restrictedPickupZoneCodes: ["KRAM-PZ1"],
        restrictedEntranceIds: [],
        title: "Simulated Purple Line Segment Closure: Baiyappanahalli – KR Puram",
        summaryPlainText:
          "SIMULATED SCENARIO: East-west shuttle loop paused between Baiyappanahalli (BYPH) and Krishnarajapura (KRAM); KRAM-PZ1 curbside bay marked restricted in simulation.",
        uncertaintyNote:
          "Synthetic simulation scenario. Westward conditions beyond Indiranagar (IDN) toward Challaghatta are outside pilot monitoring scope.",
        confidenceExplanation:
          "Deterministic Phase 10 simulation fixture matching canonical Purple Line corridor geometry.",
        publishedAtUtc: t0,
        effectiveStartUtc: t0,
        effectiveEndUtc: tPlus2h,
        delayMinutesReported: null,
        evidenceExcerpt: "Simulated maintenance block BYPH-BNN-KRAM",
        evidenceUrl: null,
        scenarioKey: "sim_segment_byph_kram",
      },
      sim_station_closed_whtm: {
        upstreamEventId: "SIM-PURPLE-WHTM-CLOSED-01",
        incidentType: "station_closed",
        sourceSeverityLabel: "SIM_CRITICAL",
        estimatedImpactLevel: "critical",
        corridorId: "purple-indiranagar-whitefield",
        affectedStationCodes: ["WHTM"],
        affectedSegments: [],
        restrictedPickupZoneCodes: ["WHTM-PZ1"],
        restrictedEntranceIds: [],
        title: "Simulated Terminal Closure: Whitefield (Kadugodi)",
        summaryPlainText:
          "SIMULATED SCENARIO: Eastern terminal WHTM temporary closure; last-mile pickups routed for passenger review toward Hopefarm Channasandra (HFCH) or Kadugodi Tree Park (KTP).",
        uncertaintyNote: "Synthetic scenario for testing last-mile fallback ranking.",
        confidenceExplanation: "Deterministic Phase 10 terminal closure fixture.",
        publishedAtUtc: t0,
        effectiveStartUtc: t0,
        effectiveEndUtc: tPlus2h,
        delayMinutesReported: null,
        evidenceExcerpt: "Simulated WHTM terminal gate closure",
        evidenceUrl: null,
        scenarioKey: "sim_station_closed_whtm",
      },
      sim_reduced_freq_corridor: {
        upstreamEventId: "SIM-PURPLE-PEAK-FREQ-01",
        incidentType: "reduced_frequency",
        sourceSeverityLabel: "SIM_MODERATE",
        estimatedImpactLevel: "moderate",
        corridorId: "purple-indiranagar-whitefield",
        affectedStationCodes: ["IDN", "SVRD", "BYPH", "BNN", "KRAM", "SGD", "GDCP", "DKIA"],
        affectedSegments: [],
        restrictedPickupZoneCodes: [],
        restrictedEntranceIds: [],
        title: "Simulated Reduced Frequency: Indiranagar – Hoodi Headway Extension",
        summaryPlainText:
          "SIMULATED SCENARIO: Headways extended ~8–12 min on Indiranagar–Hoodi stretch during simulated traction restriction; crowding possible at interchange pickup bays.",
        uncertaintyNote:
          "Qualitative headway extension in simulation; exact real-time train arrival offsets remain unknown.",
        confidenceExplanation: "Deterministic Phase 10 reduced-frequency fixture.",
        publishedAtUtc: t0,
        effectiveStartUtc: t0,
        effectiveEndUtc: tPlus3h,
        delayMinutesReported: null,
        evidenceExcerpt: "Simulated headway extension IDN–DKIA",
        evidenceUrl: null,
        scenarioKey: "sim_reduced_freq_corridor",
      },
      sim_zone_restricted_kdhl: {
        upstreamEventId: "SIM-PURPLE-KDHL-ZONE-01",
        incidentType: "entrance_restricted",
        sourceSeverityLabel: "SIM_MODERATE",
        estimatedImpactLevel: "moderate",
        corridorId: "purple-indiranagar-whitefield",
        affectedStationCodes: ["KDHL"],
        affectedSegments: [],
        restrictedPickupZoneCodes: ["KDHL-PZ1"],
        restrictedEntranceIds: ["KDHL_A"],
        title: "Simulated Entrance & Bay Restriction: Kundalahalli (KDHL-PZ1)",
        summaryPlainText:
          "SIMULATED SCENARIO: Candidate bay KDHL-PZ1 blocked due to simulated waterlogging; adjacent stations Nallurahalli (VDHP) and Seetharampalya (VWIA) remain open in simulation.",
        uncertaintyNote: "Candidate zones remain unverified for real operations.",
        confidenceExplanation: "Deterministic Phase 10 bay-restriction fixture.",
        publishedAtUtc: t0,
        effectiveStartUtc: t0,
        effectiveEndUtc: tPlus2h,
        delayMinutesReported: null,
        evidenceExcerpt: "Simulated KDHL-PZ1 curbside bay restriction",
        evidenceUrl: null,
        scenarioKey: "sim_zone_restricted_kdhl",
      },
    };

    const keys =
      params.scenarioKeys && params.scenarioKeys.length > 0
        ? params.scenarioKeys
        : ["sim_segment_byph_kram"];
    const events = keys
      .map((k) => catalog[k])
      .filter((e): e is NormalizedDisruptionEventInput => Boolean(e));

    return {
      providerId: this.providerId,
      sourceKey: this.sourceKey,
      publisher: "MetroPulse Deterministic Disruption Simulator",
      authorityLevel: "internal_simulation",
      dataMode: "SIMULATED",
      provenance: "SIMULATED",
      fetchOutcome: "ok",
      retrievedAtUtc: nowUtc,
      coverageNote: "Simulated Purple Line corridor events (clearly isolated from REAL state).",
      limitations: ["Synthetic scenarios do not reflect actual BMRCL train status."],
      events,
    };
  }
}

export function computeDisruptionContentFingerprint(
  input: Pick<
    NormalizedDisruptionEventInput,
    | "incidentType"
    | "corridorId"
    | "affectedStationCodes"
    | "restrictedPickupZoneCodes"
    | "title"
    | "effectiveStartUtc"
  >
): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        incidentType: input.incidentType,
        corridorId: input.corridorId,
        stations: [...input.affectedStationCodes].sort(),
        zones: [...input.restrictedPickupZoneCodes].sort(),
        title: input.title.trim().toLowerCase(),
        startMinute: Math.floor(input.effectiveStartUtc.getTime() / 60_000),
      })
    )
    .digest("hex");
}
