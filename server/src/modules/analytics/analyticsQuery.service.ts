import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import { AnalyticsDataQualityIssueModel } from "../../models/AnalyticsDataQualityIssue.model.js";
import { AnalyticsJobLeaseModel } from "../../models/AnalyticsJobLease.model.js";
import { AnalyticsReconciliationRunModel } from "../../models/AnalyticsReconciliationRun.model.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { OperatorMembershipModel } from "../../models/OperatorMembership.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { RideModel } from "../../models/Ride.model.js";
import { StationDemandObservationModel } from "../../models/StationDemandObservation.model.js";
import { ZoneAllocationCounterModel } from "../../models/ZoneAllocationCounter.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import type { DataMode } from "../../types/provenance.js";
import {
  loadDriverDataset,
  loadOperatorDataset,
  loadSystemDataset,
  type AnalyticsDataMode,
} from "./analyticsIngestion.service.js";
import {
  applyKAnonymityWithComplementarySuppression,
  computeBaselineComparison,
  groupRidesByIstDate,
  reduceDriverAvailabilityAndUtilization,
  reduceEstimatedFareActivity,
  reduceForecastEvaluation,
  reduceReliabilityAndPoolingMetrics,
  splitWindowByIstDay,
} from "./analyticsReducers.service.js";
import {
  ANALYTICS_DEFINITION_VERSION,
  ensureMetricDefinitionsSynced,
  evaluateRealAnalyticsGate,
  formatUtcDateInIst,
  METRIC_DEFINITIONS,
  resolveAnalyticsWindow,
} from "./metricDictionary.service.js";

export interface MetricDto {
  metricId: string;
  label: string;
  definitionVersion: string;
  unit: string;
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  sampleCount: number;
  coverage: string;
  windowStart: string;
  windowEnd: string;
  timezone: "Asia/Kolkata";
  mode: AnalyticsDataMode;
  provenance: DataMode;
  status: "available" | "partial" | "unavailable" | "suppressed" | "stale";
  computedAt: string;
  qualityReason: string | null;
}

function buildMetricDto(params: {
  metricId: string;
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  sampleCount: number;
  coverage: string;
  windowStartUtc: Date;
  windowEndUtc: Date;
  mode: AnalyticsDataMode;
  provenance: DataMode;
  status: MetricDto["status"];
  computedAtUtc: Date;
  qualityReason?: string | null;
}): MetricDto {
  const def = METRIC_DEFINITIONS.find((m) => m.metricId === params.metricId);
  return {
    metricId: params.metricId,
    label: def?.label ?? params.metricId,
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    unit: def?.unit ?? "count",
    value: params.value,
    numerator: params.numerator,
    denominator: params.denominator,
    sampleCount: params.sampleCount,
    coverage: params.coverage,
    windowStart: params.windowStartUtc.toISOString(),
    windowEnd: params.windowEndUtc.toISOString(),
    timezone: "Asia/Kolkata",
    mode: params.mode,
    provenance: params.provenance,
    status: params.status,
    computedAt: params.computedAtUtc.toISOString(),
    qualityReason: params.qualityReason ?? null,
  };
}

export function escapeCsvCell(raw: unknown): string {
  const str = raw === null || raw === undefined ? "" : String(raw);
  const formulaUnsafe = /^[=+\-@\t\r]/.test(str);
  const safe = formulaUnsafe ? `'${str}` : str;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildSafeCsvDocument(
  headers: string[],
  rows: Array<Array<unknown>>,
  metadata: {
    scope: string;
    mode: AnalyticsDataMode;
    definitionVersion: string;
    windowStart: string;
    windowEnd: string;
    generatedAt: string;
  }
): string {
  const boundedRows = rows.slice(0, env.ANALYTICS_MAX_EXPORT_ROWS);
  const metaHeader = [
    ["# MetroPulse Descriptive Analytics Export (Read-Only Non-Settlement)"],
    [`# Scope: ${metadata.scope}`, `Mode: ${metadata.mode}`, `Definition: ${metadata.definitionVersion}`],
    [`# WindowStart: ${metadata.windowStart}`, `WindowEnd: ${metadata.windowEnd}`, `GeneratedAt: ${metadata.generatedAt}`],
  ]
    .map((line) => line.map(escapeCsvCell).join(","))
    .join("\n");

  const headerLine = headers.map(escapeCsvCell).join(",");
  const bodyLines = boundedRows.map((row) => row.map(escapeCsvCell).join(",")).join("\n");
  return [metaHeader, headerLine, bodyLines].filter(Boolean).join("\n");
}

function summarizeDisruptionsForWindow(
  disruptions: Array<{
    disruptionCode: string;
    lifecycleState: string;
    affectedStationCodes: string[];
  }>,
  assessments: Array<{ status: string }>,
  deliveries: Array<{ status: string }>,
  mode: AnalyticsDataMode
) {
  const uniqueCodes = new Set(disruptions.map((d) => d.disruptionCode));
  const affectedJourneys = assessments.filter((a) => a.status === "affected").length;
  const possiblyAffectedJourneys = assessments.filter(
    (a) => a.status === "possibly_affected"
  ).length;
  const unknownJourneys = assessments.filter((a) => a.status === "unknown").length;
  const deliveredNotices = deliveries.filter((d) => d.status === "delivered").length;

  return {
    uniqueIncidentsCount: uniqueCodes.size,
    affectedJourneysCount: affectedJourneys,
    possiblyAffectedJourneysCount: possiblyAffectedJourneys,
    unknownJourneysCount: unknownJourneys,
    deliveredNoticesCount: deliveredNotices,
    deliveryAttemptsCount: deliveries.length,
    liveFeedAvailable: false,
    realFeedNote:
      mode === "REAL"
        ? "Authorized live BMRCL alert feed is disabled/unavailable (DISRUPTIONS_AUTH_FEED_ENABLED=false); absence of incidents does not prove normal metro service."
        : "SIMULATED disruption fixtures only; does not alter commercial revenue or create surcharges.",
  };
}

function summarizeCommutesForWindow(
  occurrences: Array<{
    occurrenceKey: string;
    direction: "station_to_destination" | "destination_to_station";
    dispatchSupported: boolean;
    status: string;
  }>
) {
  const seen = new Set<string>();
  let scheduled = 0;
  let confirmed = 0;
  let handedOff = 0;
  let fulfilled = 0;
  let skipped = 0;
  let cancelled = 0;
  let expired = 0;
  let planningOnly = 0;

  for (const o of occurrences) {
    if (seen.has(o.occurrenceKey)) continue;
    seen.add(o.occurrenceKey);
    if (o.direction === "destination_to_station" || !o.dispatchSupported) {
      planningOnly += 1;
      continue;
    }
    scheduled += 1;
    if (o.status === "consented") confirmed += 1;
    if (o.status === "handoff_pending" || o.status === "handed_off") handedOff += 1;
    if (o.status === "fulfilled") fulfilled += 1;
    if (o.status === "skipped") skipped += 1;
    if (o.status === "cancelled") cancelled += 1;
    if (o.status === "expired") expired += 1;
  }

  return {
    scheduledDispatchEligibleCount: scheduled,
    confirmedCount: confirmed,
    handedOffCount: handedOff,
    fulfilledCount: fulfilled,
    skippedCount: skipped,
    cancelledCount: cancelled,
    expiredCount: expired,
    planningOnlyReverseCount: planningOnly,
    fulfillmentRate:
      scheduled > 0 ? Number((fulfilled / scheduled).toFixed(4)) : null,
  };
}

export async function getDriverAnalyticsSummary(
  userId: string,
  query: {
    dataMode?: AnalyticsDataMode;
    days?: number;
    startDate?: string;
    endDate?: string;
    stationCode?: string;
    comparePrevious?: boolean;
  }
) {
  await ensureMetricDefinitionsSynced();
  const mode: AnalyticsDataMode = query.dataMode ?? "SIMULATED";
  const nowUtc = new Date();
  const window = resolveAnalyticsWindow(query, nowUtc);
  const driverProfile = await DriverProfileModel.findOne({ userId }).lean();
  if (!driverProfile) {
    throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
  }

  const dataset = await loadDriverDataset({
    driverProfileId: driverProfile._id,
    driverUserId: new mongoose.Types.ObjectId(userId),
    dataMode: mode,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
    stationCode: query.stationCode,
  });

  const activity = reduceDriverAvailabilityAndUtilization({
    segments: dataset.segments,
    rides: dataset.rides,
    participants: dataset.participants,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
    cutoffUtc: nowUtc,
  });
  const fare = reduceEstimatedFareActivity({
    rides: dataset.rides,
    coveredOnlineSeconds: activity.coveredOnlineSeconds,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
  });
  const rel = reduceReliabilityAndPoolingMetrics({
    requests: dataset.requests,
    rides: dataset.rides,
    participants: dataset.participants,
    offers: dataset.offers,
    intents: [],
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
  });

  const posIssued = dataset.recommendations.filter(
    (r) => r.status !== "superseded"
  ).length;
  const posAccepted = dataset.recommendations.filter(
    (r) => r.status === "accepted"
  ).length;
  const posArrived = dataset.commitments.filter((c) => c.status === "arrived").length;

  const provenance: DataMode = mode === "SIMULATED" ? "SIMULATED" : "ESTIMATED";
  const kpis: MetricDto[] = [
    buildMetricDto({
      metricId: "driver_covered_online_seconds",
      value: activity.coveredOnlineSeconds,
      numerator: activity.coveredOnlineSeconds,
      denominator: window.days * 86400,
      sampleCount: dataset.segments.length,
      coverage: activity.availabilityCoverage,
      windowStartUtc: window.windowStartUtc,
      windowEndUtc: window.windowEndUtc,
      mode,
      provenance,
      status: activity.availabilityCoverage === "unavailable" ? "unavailable" : "available",
      computedAtUtc: nowUtc,
      qualityReason:
        activity.availabilityCoverage === "unavailable"
          ? "No forward-looking DriverAvailabilityIntervals recorded in this window."
          : null,
    }),
    buildMetricDto({
      metricId: "driver_utilization_rate",
      value: activity.utilizationRate,
      numerator: activity.occupiedSeconds,
      denominator: activity.coveredOnlineSeconds,
      sampleCount: dataset.segments.length,
      coverage: activity.availabilityCoverage,
      windowStartUtc: window.windowStartUtc,
      windowEndUtc: window.windowEndUtc,
      mode,
      provenance,
      status: activity.utilizationRate === null ? "unavailable" : "available",
      computedAtUtc: nowUtc,
      qualityReason:
        activity.utilizationRate === null
          ? "Denominator covered_online_seconds is 0."
          : null,
    }),
    buildMetricDto({
      metricId: "driver_idle_share",
      value: activity.idleShare,
      numerator: activity.idleSeconds,
      denominator: activity.coveredOnlineSeconds,
      sampleCount: activity.idleEpisodesCount,
      coverage: activity.availabilityCoverage,
      windowStartUtc: window.windowStartUtc,
      windowEndUtc: window.windowEndUtc,
      mode,
      provenance,
      status: activity.idleShare === null ? "unavailable" : "available",
      computedAtUtc: nowUtc,
    }),
    buildMetricDto({
      metricId: "completed_ride_estimated_fare_total_paise",
      value: fare.completedRideEstimatedFareTotalPaise,
      numerator: fare.completedRideEstimatedFareTotalPaise,
      denominator: fare.completedRidesWithValidFareCount,
      sampleCount: fare.completedRidesCount,
      coverage: fare.completedRidesCount > 0 ? "observed" : "empty_cohort",
      windowStartUtc: window.windowStartUtc,
      windowEndUtc: window.windowEndUtc,
      mode,
      provenance,
      status: "available",
      computedAtUtc: nowUtc,
      qualityReason:
        mode === "SIMULATED"
          ? "Estimated simulation fare only — not commercial payout or real INR settled revenue."
          : "Estimated quote values only; cash collection & payout settlement remain unverified.",
    }),
    buildMetricDto({
      metricId: "ride_completion_rate",
      value: rel.rideCompletionRate,
      numerator: rel.completedRidesCount,
      denominator:
        rel.completedRidesCount + rel.cancelledRidesCount + rel.interruptedRidesCount,
      sampleCount: rel.assignedRidesCount,
      coverage: rel.assignedRidesCount > 0 ? "mature_terminal" : "empty_cohort",
      windowStartUtc: window.windowStartUtc,
      windowEndUtc: window.windowEndUtc,
      mode,
      provenance,
      status: rel.rideCompletionRate === null ? "unavailable" : "available",
      computedAtUtc: nowUtc,
    }),
    buildMetricDto({
      metricId: "positioning_acceptance_rate",
      value:
        posIssued > 0 ? Number((posAccepted / posIssued).toFixed(4)) : null,
      numerator: posAccepted,
      denominator: posIssued,
      sampleCount: posIssued,
      coverage: posIssued > 0 ? "observed" : "empty_cohort",
      windowStartUtc: window.windowStartUtc,
      windowEndUtc: window.windowEndUtc,
      mode,
      provenance,
      status: posIssued > 0 ? "available" : "unavailable",
      computedAtUtc: nowUtc,
    }),
  ];

  let comparison: ReturnType<typeof computeBaselineComparison>[] | null = null;
  if (query.comparePrevious) {
    const prevEnd = window.windowStartUtc;
    const prevStart = new Date(
      prevEnd.getTime() - (window.windowEndUtc.getTime() - window.windowStartUtc.getTime())
    );
    const prevData = await loadDriverDataset({
      driverProfileId: driverProfile._id,
      driverUserId: new mongoose.Types.ObjectId(userId),
      dataMode: mode,
      windowStartUtc: prevStart,
      windowEndUtc: prevEnd,
      stationCode: query.stationCode,
    });
    const prevFare = reduceEstimatedFareActivity({
      rides: prevData.rides,
      coveredOnlineSeconds: 0,
      windowStartUtc: prevStart,
      windowEndUtc: prevEnd,
    });
    comparison = [
      computeBaselineComparison({
        metricId: "completed_ride_estimated_fare_total_paise",
        metricVersion: ANALYTICS_DEFINITION_VERSION,
        dataMode: mode,
        baselineValue: prevFare.completedRideEstimatedFareTotalPaise,
        comparisonValue: fare.completedRideEstimatedFareTotalPaise,
        baselineSamples: prevFare.completedRidesCount,
        comparisonSamples: fare.completedRidesCount,
      }),
    ];
  }

  return {
    scope: "driver",
    driverVerificationStatus: driverProfile.verificationStatus,
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    dataMode: mode,
    provenance,
    window,
    computedAtUtc: nowUtc.toISOString(),
    disclaimer:
      mode === "SIMULATED"
        ? "SIMULATED DEVELOPMENT ANALYTICS — Descriptive indicators from synthetic or simulated records only; not real commercial payouts or verified field earnings."
        : "READ-ONLY REAL DATA VIEW — Estimated values only. Commercial payments, taxes, expenses, and cash settlements remain unknown/unavailable.",
    waitEstimateAvailable: false,
    emptyStateMessage:
      dataset.segments.length === 0 && dataset.rides.length === 0
        ? "No completed rides or availability intervals recorded in this period."
        : null,
    activity,
    fareActivity: {
      ...fare,
      title: "Estimated fare activity (Estimate-only — no payouts)",
      currency: "INR",
      realMoneySettledStatus: "unavailable",
    },
    reliability: rel,
    positioningSummary: {
      recommendationsIssued: posIssued,
      recommendationsAccepted: posAccepted,
      acceptanceRate:
        posIssued > 0 ? Number((posAccepted / posIssued).toFixed(4)) : null,
      arrivalsRecorded: posArrived,
      distanceLabel: "Synthetic/geodesic distance only; observed road deadhead unavailable",
    },
    kpis,
    comparison,
    qualityWarnings: [
      ...activity.qualityIssues.map((i) => i.summary),
      ...fare.qualityIssues.map((i) => i.summary),
      ...rel.qualityIssues.map((i) => i.summary),
    ],
  };
}

export async function getDriverAnalyticsTrends(
  userId: string,
  query: {
    dataMode?: AnalyticsDataMode;
    days?: number;
    startDate?: string;
    endDate?: string;
    granularity?: "day" | "week";
  }
) {
  const mode: AnalyticsDataMode = query.dataMode ?? "SIMULATED";
  const nowUtc = new Date();
  const window = resolveAnalyticsWindow(query, nowUtc);
  const driverProfile = await DriverProfileModel.findOne({ userId }).lean();
  if (!driverProfile) {
    throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
  }
  const dataset = await loadDriverDataset({
    driverProfileId: driverProfile._id,
    driverUserId: new mongoose.Types.ObjectId(userId),
    dataMode: mode,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
  });

  const dayBuckets = splitWindowByIstDay(window.windowStartUtc, window.windowEndUtc);
  const points = dayBuckets.map((b) => {
    const act = reduceDriverAvailabilityAndUtilization({
      segments: dataset.segments,
      rides: dataset.rides,
      participants: dataset.participants,
      windowStartUtc: b.startUtc,
      windowEndUtc: b.endUtc,
      cutoffUtc: nowUtc,
    });
    const fare = reduceEstimatedFareActivity({
      rides: dataset.rides,
      coveredOnlineSeconds: act.coveredOnlineSeconds,
      windowStartUtc: b.startUtc,
      windowEndUtc: b.endUtc,
    });
    return {
      dateIst: b.serviceDateIst,
      coveredOnlineSeconds: act.coveredOnlineSeconds,
      occupiedSeconds: act.occupiedSeconds,
      idleSeconds: act.idleSeconds,
      utilizationRate: act.utilizationRate,
      completedRidesCount: fare.completedRidesCount,
      estimatedFareTotalPaise: fare.completedRideEstimatedFareTotalPaise,
    };
  });

  return {
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    dataMode: mode,
    window,
    points,
  };
}

export async function getDriverAnalyticsRides(
  userId: string,
  query: {
    dataMode?: AnalyticsDataMode;
    days?: number;
    startDate?: string;
    endDate?: string;
    page?: number;
    limit?: number;
  }
) {
  const mode: AnalyticsDataMode = query.dataMode ?? "SIMULATED";
  const window = resolveAnalyticsWindow(query);
  const driverProfile = await DriverProfileModel.findOne({ userId }).lean();
  if (!driverProfile) {
    throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
  }
  const page = Math.max(query.page ?? 1, 1);
  const limit = Math.min(Math.max(query.limit ?? 15, 1), 50);
  const filter = {
    driverProfileId: driverProfile._id,
    dataMode: mode,
    assignedAtUtc: {
      $gte: window.windowStartUtc,
      $lt: window.windowEndUtc,
    },
  };
  const [total, items] = await Promise.all([
    RideModel.countDocuments(filter),
    RideModel.find(filter)
      .sort({ assignedAtUtc: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select(
        "rideCode rideType pickupStationCode pickupZoneCode status requiredSeats totalEstimatedFarePaise farePolicyVersionTag assignedAtUtc arrivedAtUtc completedAtUtc cancelledAtUtc dataMode"
      )
      .lean(),
  ]);

  return {
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    dataMode: mode,
    window,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    items: items.map((r) => ({
      id: String(r._id),
      rideCode: r.rideCode,
      rideType: r.rideType,
      pickupStationCode: r.pickupStationCode,
      pickupZoneCode: r.pickupZoneCode,
      status: r.status,
      requiredSeats: r.requiredSeats,
      totalEstimatedFarePaise: r.totalEstimatedFarePaise,
      farePolicyVersionTag: r.farePolicyVersionTag,
      assignedAtUtc: r.assignedAtUtc,
      completedAtUtc: r.completedAtUtc ?? null,
    })),
  };
}

export async function getDriverAnalyticsPositioning(
  userId: string,
  query: { dataMode?: AnalyticsDataMode; days?: number; startDate?: string; endDate?: string }
) {
  const summary = await getDriverAnalyticsSummary(userId, query);
  return {
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    dataMode: summary.dataMode,
    window: summary.window,
    positioningSummary: summary.positioningSummary,
  };
}

export async function getDriverAnalyticsFareActivity(
  userId: string,
  query: { dataMode?: AnalyticsDataMode; days?: number; startDate?: string; endDate?: string }
) {
  const summary = await getDriverAnalyticsSummary(userId, query);
  return {
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    dataMode: summary.dataMode,
    window: summary.window,
    fareActivity: summary.fareActivity,
    disclaimer: summary.disclaimer,
  };
}

async function assertAndLoadOperator(operatorId: string, userId: string) {
  if (!mongoose.Types.ObjectId.isValid(operatorId)) {
    throw new AppError("Invalid operator ID.", 400, "INVALID_OPERATOR_ID");
  }
  const op = await MobilityOperatorModel.findById(operatorId).lean();
  if (!op) throw new AppError("Mobility operator not found.", 404, "OPERATOR_NOT_FOUND");
  if (op.verificationStatus !== "approved" || op.operationalStatus !== "active") {
    throw new AppError(
      "Operator organization must be approved and active to view analytics.",
      403,
      "OPERATOR_NOT_VERIFIED"
    );
  }
  const membership = await OperatorMembershipModel.findOne({
    operatorId: op._id,
    userId,
    status: "active",
    membershipRole: { $in: ["owner", "manager", "dispatcher"] },
  }).lean();
  const isOwner = String(op.ownerUserId) === userId;
  if (!isOwner && !membership) {
    throw new AppError(
      "Active operator membership is required for this organization.",
      403,
      "FORBIDDEN_OPERATOR_ANALYTICS"
    );
  }
  return op;
}

export async function getOperatorAnalyticsSummary(
  operatorId: string,
  userId: string,
  query: {
    dataMode?: AnalyticsDataMode;
    days?: number;
    startDate?: string;
    endDate?: string;
    stationCode?: string;
  }
) {
  await ensureMetricDefinitionsSynced();
  const op = await assertAndLoadOperator(operatorId, userId);
  const mode: AnalyticsDataMode = query.dataMode ?? "SIMULATED";
  const nowUtc = new Date();
  const window = resolveAnalyticsWindow(query, nowUtc);

  const { dataset, attributedDriverProfileIds } = await loadOperatorDataset({
    operatorId: op._id,
    dataMode: mode,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
    stationCode: query.stationCode,
  });

  const activity = reduceDriverAvailabilityAndUtilization({
    segments: dataset.segments,
    rides: dataset.rides,
    participants: dataset.participants,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
    cutoffUtc: nowUtc,
  });
  const fare = reduceEstimatedFareActivity({
    rides: dataset.rides,
    coveredOnlineSeconds: activity.coveredOnlineSeconds,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
  });
  const rel = reduceReliabilityAndPoolingMetrics({
    requests: dataset.requests,
    rides: dataset.rides,
    participants: dataset.participants,
    offers: dataset.offers,
    intents: [],
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
  });

  const distinctActiveDrivers = new Set<string>([
    ...dataset.segments.map((s) => s.driverProfileId),
    ...dataset.rides.map((r) => r.driverProfileId),
  ]);
  const fleetAggregateSuppressed =
    distinctActiveDrivers.size > 0 &&
    distinctActiveDrivers.size < env.ANALYTICS_K_ANONYMITY_MIN;

  const provenance: DataMode = mode === "SIMULATED" ? "SIMULATED" : "ESTIMATED";
  return {
    scope: "operator",
    operatorId: String(op._id),
    organizationName: op.organizationName,
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    dataMode: mode,
    provenance,
    window,
    computedAtUtc: nowUtc.toISOString(),
    attributionPolicy:
      "Only rides and availability intervals stamped with this organization operatorId are attributed; past independent rides remain excluded.",
    privacyNotice: `Operator views report organization-scoped aggregates only; exact GPS coordinates, individual rankings, and passenger home destinations are omitted. Breakdown cohorts < k=${env.ANALYTICS_K_ANONYMITY_MIN} are suppressed.`,
    fleetSize: attributedDriverProfileIds.length,
    activeDriversInWindow: distinctActiveDrivers.size,
    fleetAggregateSuppressed,
    activity: fleetAggregateSuppressed
      ? {
          ...activity,
          utilizationRate: null,
          idleShare: null,
          availabilityCoverage: "unavailable" as const,
          suppressionNote: `Per-driver fleet utilization details withheld when active sample < k=${env.ANALYTICS_K_ANONYMITY_MIN}; aggregate counters shown carefully.`,
        }
      : activity,
    fareActivity: {
      ...fare,
      title: "Estimated fleet fare activity (Estimate-only — no payouts)",
      currency: "INR",
    },
    reliability: rel,
    commutes: summarizeCommutesForWindow(dataset.commuteOccurrences),
    disruptions: summarizeDisruptionsForWindow(
      dataset.disruptions,
      [],
      [],
      mode
    ),
  };
}

export async function getOperatorAnalyticsStations(
  operatorId: string,
  userId: string,
  query: {
    dataMode?: AnalyticsDataMode;
    days?: number;
    startDate?: string;
    endDate?: string;
  }
) {
  const op = await assertAndLoadOperator(operatorId, userId);
  const mode: AnalyticsDataMode = query.dataMode ?? "SIMULATED";
  const nowUtc = new Date();
  const window = resolveAnalyticsWindow(query, nowUtc);
  const { dataset } = await loadOperatorDataset({
    operatorId: op._id,
    dataMode: mode,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
  });

  const byStation = new Map<
    string,
    { drivers: Set<string>; rides: number; completed: number; farePaise: number }
  >();
  for (const r of dataset.rides) {
    const entry = byStation.get(r.pickupStationCode) ?? {
      drivers: new Set<string>(),
      rides: 0,
      completed: 0,
      farePaise: 0,
    };
    entry.drivers.add(r.driverProfileId);
    entry.rides += 1;
    if (r.status === "completed") {
      entry.completed += 1;
      entry.farePaise += r.totalEstimatedFarePaise ?? 0;
    }
    byStation.set(r.pickupStationCode, entry);
  }

  const rawBuckets = Array.from(byStation.entries()).map(([stationCode, val]) => ({
    key: stationCode,
    distinctSubjectsCount: val.drivers.size,
    payload: {
      stationCode,
      assignedRides: val.rides,
      completedRides: val.completed,
      estimatedFareTotalPaise: val.farePaise,
    },
  }));

  const suppressed = applyKAnonymityWithComplementarySuppression(
    rawBuckets,
    env.ANALYTICS_K_ANONYMITY_MIN
  );

  return {
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    operatorId: String(op._id),
    dataMode: mode,
    kAnonymityMin: env.ANALYTICS_K_ANONYMITY_MIN,
    window,
    stations: suppressed.map((b) => ({
      stationCode: b.key,
      distinctDriversCount: b.suppressed ? null : b.distinctSubjectsCount,
      suppressed: b.suppressed,
      suppressionReason: b.suppressionReason,
      metrics: b.payload,
    })),
  };
}

export async function getOperatorAnalyticsFleet(
  operatorId: string,
  userId: string,
  query: { dataMode?: AnalyticsDataMode; days?: number; startDate?: string; endDate?: string }
) {
  return getOperatorAnalyticsSummary(operatorId, userId, query);
}

export async function getOperatorAnalyticsTrends(
  operatorId: string,
  userId: string,
  query: { dataMode?: AnalyticsDataMode; days?: number; startDate?: string; endDate?: string }
) {
  const op = await assertAndLoadOperator(operatorId, userId);
  const mode: AnalyticsDataMode = query.dataMode ?? "SIMULATED";
  const nowUtc = new Date();
  const window = resolveAnalyticsWindow(query, nowUtc);
  const { dataset } = await loadOperatorDataset({
    operatorId: op._id,
    dataMode: mode,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
  });

  const ridesByDay = groupRidesByIstDate(dataset.rides);
  const points = splitWindowByIstDay(window.windowStartUtc, window.windowEndUtc).map(
    (b) => {
      const dayRides = ridesByDay.get(b.serviceDateIst) ?? [];
      const fare = reduceEstimatedFareActivity({
        rides: dayRides,
        coveredOnlineSeconds: 0,
        windowStartUtc: b.startUtc,
        windowEndUtc: b.endUtc,
      });
      return {
        dateIst: b.serviceDateIst,
        ridesAssignedCount: dayRides.length,
        completedRidesCount: fare.completedRidesCount,
        estimatedFareTotalPaise: fare.completedRideEstimatedFareTotalPaise,
      };
    }
  );
  return {
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    operatorId: String(op._id),
    dataMode: mode,
    window,
    points,
  };
}

export async function getAdminAnalyticsOverview(query: {
  dataMode?: AnalyticsDataMode;
  days?: number;
  startDate?: string;
  endDate?: string;
  stationCode?: string;
  horizonMinutes?: 5 | 15 | 30;
}) {
  await ensureMetricDefinitionsSynced();
  const mode: AnalyticsDataMode = query.dataMode ?? "SIMULATED";
  const nowUtc = new Date();
  const window = resolveAnalyticsWindow(query, nowUtc);
  const gate = await evaluateRealAnalyticsGate();

  const [dataset, latestRun, lease, qualityIssuesCount, zoneCounters, zonesWithCap] = await Promise.all([
    loadSystemDataset({
      dataMode: mode,
      windowStartUtc: window.windowStartUtc,
      windowEndUtc: window.windowEndUtc,
      stationCode: query.stationCode,
      horizonMinutes: query.horizonMinutes,
    }),
    AnalyticsReconciliationRunModel.findOne().sort({ createdAtUtc: -1 }).lean(),
    AnalyticsJobLeaseModel.findOne({ jobKey: "phase11_analytics_rollup_worker" }).lean(),
    AnalyticsDataQualityIssueModel.countDocuments({ dataMode: mode, resolved: false }),
    ZoneAllocationCounterModel.find({ dataMode: mode }).lean(),
    PickupZoneModel.find({}).select("_id capacity").lean(),
  ]);

  const activity = reduceDriverAvailabilityAndUtilization({
    segments: dataset.segments,
    rides: dataset.rides,
    participants: dataset.participants,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
    cutoffUtc: nowUtc,
  });
  const fare = reduceEstimatedFareActivity({
    rides: dataset.rides,
    coveredOnlineSeconds: activity.coveredOnlineSeconds,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
  });
  const reliability = reduceReliabilityAndPoolingMetrics({
    requests: dataset.requests,
    rides: dataset.rides,
    participants: dataset.participants,
    offers: dataset.offers,
    intents: dataset.intents,
    windowStartUtc: window.windowStartUtc,
    windowEndUtc: window.windowEndUtc,
  });
  const forecastEval = reduceForecastEvaluation(dataset.forecastPairs);
  const commutes = summarizeCommutesForWindow(dataset.commuteOccurrences);
  const disruptions = summarizeDisruptionsForWindow(
    dataset.disruptions,
    dataset.disruptionAssessments,
    dataset.disruptionDeliveries,
    mode
  );

  const zoneCapMap = new Map<string, number | null>(
    zonesWithCap.map((z) => [String(z._id), z.capacity ?? null])
  );
  const overAllocatedZonesCount = zoneCounters.filter((z) => {
    const cap = zoneCapMap.get(String(z.zoneId)) ?? (mode === "SIMULATED" ? 4 : null);
    return typeof cap === "number" && z.activeCount > cap;
  }).length;

  return {
    scope: "system",
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    dataMode: mode,
    provenance: mode === "SIMULATED" ? "SIMULATED" : "ESTIMATED",
    gate,
    window,
    computedAtUtc: nowUtc.toISOString(),
    disclaimer:
      mode === "SIMULATED"
        ? "SIMULATED CORRIDOR ANALYTICS — Reflects simulated dev/test workflows only; zero proof of real Bengaluru operational performance."
        : "REAL MODE ANALYTICS — Real operations remain fail-closed locked; forecast accuracy and operational metrics report unavailable until authorized field observations exist.",
    activity,
    fareActivity: {
      ...fare,
      currency: "INR",
      realMoneySettledStatus: "unavailable",
    },
    reliability,
    forecastEvaluation: {
      ...forecastEval,
      horizonFilter: query.horizonMinutes ?? "all_disjoint_only",
      status: forecastEval.matchedEvaluationRows > 0 ? "available" : "unavailable",
      note:
        forecastEval.matchedEvaluationRows === 0
          ? "0 matched realized StationDemandObservation windows in this mode."
          : "Matched strictly within identical stationCode, horizonMinutes, and dataMode without future leakage.",
    },
    positioning: {
      recommendationsIssued: dataset.recommendations.length,
      commitmentsRecorded: dataset.commitments.length,
      overAllocatedZonesCount,
      zoneCapacityNote:
        gate.fieldVerifiedZonesCount === 0
          ? "All corridor pickup zones remain candidate with capacity=null."
          : "Field-verified zone capacity available for checked bays.",
    },
    commutes,
    disruptions,
    reconciliation: {
      latestRun: latestRun ?? null,
      workerLease: lease ?? null,
      openQualityIssuesCount: qualityIssuesCount,
    },
  };
}

export async function getAdminDataQualityReport(query: {
  dataMode?: AnalyticsDataMode;
  page?: number;
  limit?: number;
}) {
  const mode: AnalyticsDataMode = query.dataMode ?? "SIMULATED";
  const page = Math.max(query.page ?? 1, 1);
  const limit = Math.min(Math.max(query.limit ?? 20, 1), 50);

  const filter = { dataMode: mode };
  const [total, items, recentRuns, realObsCount] = await Promise.all([
    AnalyticsDataQualityIssueModel.countDocuments(filter),
    AnalyticsDataQualityIssueModel.find(filter)
      .sort({ resolved: 1, lastSeenAtUtc: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    AnalyticsReconciliationRunModel.find()
      .sort({ createdAtUtc: -1 })
      .limit(10)
      .lean(),
    StationDemandObservationModel.countDocuments({
      dataMode: { $in: ["LIVE", "HISTORICAL"] },
      actualRideRequestsCount: { $ne: null },
    }),
  ]);

  return {
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    dataMode: mode,
    realObservationsCount: realObsCount,
    pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    issues: items,
    recentReconciliationRuns: recentRuns,
  };
}

export async function getAdminPilotReadinessReport() {
  const gate = await evaluateRealAnalyticsGate();
  const checklist = [
    {
      key: "authorized_live_bmrcl_feed",
      label: "Authorized live BMRCL timetable / alert stream",
      ready: false,
      blocker: "DISRUPTIONS_AUTH_FEED_ENABLED=false; static ODbL GTFS only.",
    },
    {
      key: "field_verified_pickup_zones",
      label: "Field-verified corridor pickup zones with numeric bay capacity",
      ready: gate.fieldVerifiedZonesCount > 0,
      blocker: `${gate.fieldVerifiedZonesCount} field_verified zones with numeric capacity.`,
    },
    {
      key: "real_demand_observations",
      label: "Real StationDemandObservations & ML evaluation baseline",
      ready: gate.realObservationsCount > 0,
      blocker: `${gate.realObservationsCount} real LIVE/HISTORICAL observations collected.`,
    },
    {
      key: "commercial_permits_and_tariffs",
      label: "Verified commercial transport permits & approved tariff schedule",
      ready: false,
      blocker: "Pending external legal/regulatory sign-off; RIDES_ALLOW_REAL_OPERATIONAL=false.",
    },
    {
      key: "security_dependency_migrations",
      label: "Resolve server critical MongoDB driver & client router/ws advisories",
      ready: false,
      blocker: "Tracked for Phase 13 major upgrade & load/security certification.",
    },
  ];

  return {
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    generatedAtUtc: new Date().toISOString(),
    pilotReadyForRealOperations: false,
    gate,
    checklist,
    evaluatedCorridor: "Indiranagar–Whitefield, Namma Metro Purple Line (16 stations)",
    caveat:
      "MetroPulse never computes a fictional readiness score or asserts Bengaluru waiting-time/income improvements prior to Phase 15 controlled pilot telemetry.",
  };
}

export async function exportDriverAnalyticsCsv(params: {
  userId: string;
  dataMode?: AnalyticsDataMode;
  days?: number;
  startDate?: string;
  endDate?: string;
}) {
  const trends = await getDriverAnalyticsTrends(params.userId, params);
  const csv = buildSafeCsvDocument(
    [
      "date_ist",
      "data_mode",
      "covered_online_seconds",
      "occupied_seconds",
      "idle_seconds",
      "utilization_rate",
      "completed_rides_count",
      "estimated_fare_total_paise",
      "definition_version",
    ],
    trends.points.map((p) => [
      p.dateIst,
      trends.dataMode,
      p.coveredOnlineSeconds,
      p.occupiedSeconds,
      p.idleSeconds,
      p.utilizationRate ?? "unavailable",
      p.completedRidesCount,
      p.estimatedFareTotalPaise,
      trends.definitionVersion,
    ]),
    {
      scope: "driver_own_daily_summary",
      mode: trends.dataMode,
      definitionVersion: trends.definitionVersion,
      windowStart: trends.window.windowStartUtc.toISOString(),
      windowEnd: trends.window.windowEndUtc.toISOString(),
      generatedAt: new Date().toISOString(),
    }
  );
  await recordAuditLog({
    actorUserId: params.userId,
    actorRole: "driver",
    actionType: "ANALYTICS_CSV_EXPORTED",
    targetResource: "AnalyticsRollups",
    safeMetadata: {
      scope: "driver",
      dataMode: trends.dataMode,
      rowCount: trends.points.length,
    },
    result: "success",
  });
  return { filename: `metropulse-driver-analytics-${trends.dataMode.toLowerCase()}-${formatUtcDateInIst(new Date())}.csv`, csv };
}

export async function exportOperatorAnalyticsCsv(params: {
  operatorId: string;
  userId: string;
  role: string;
  dataMode?: AnalyticsDataMode;
  days?: number;
  startDate?: string;
  endDate?: string;
}) {
  const trends = await getOperatorAnalyticsTrends(
    params.operatorId,
    params.userId,
    params
  );
  const csv = buildSafeCsvDocument(
    [
      "date_ist",
      "data_mode",
      "rides_assigned_count",
      "completed_rides_count",
      "estimated_fare_total_paise",
      "definition_version",
    ],
    trends.points.map((p) => [
      p.dateIst,
      trends.dataMode,
      p.ridesAssignedCount,
      p.completedRidesCount,
      p.estimatedFareTotalPaise,
      trends.definitionVersion,
    ]),
    {
      scope: `operator_${params.operatorId}`,
      mode: trends.dataMode,
      definitionVersion: trends.definitionVersion,
      windowStart: trends.window.windowStartUtc.toISOString(),
      windowEnd: trends.window.windowEndUtc.toISOString(),
      generatedAt: new Date().toISOString(),
    }
  );
  await recordAuditLog({
    actorUserId: params.userId,
    actorRole: params.role,
    actionType: "ANALYTICS_CSV_EXPORTED",
    targetResource: "AnalyticsRollups",
    targetId: params.operatorId,
    safeMetadata: {
      scope: "operator",
      dataMode: trends.dataMode,
      rowCount: trends.points.length,
    },
    result: "success",
  });
  return { filename: `metropulse-operator-analytics-${trends.dataMode.toLowerCase()}-${formatUtcDateInIst(new Date())}.csv`, csv };
}

export function getPhase12HandoffContract() {
  return {
    contractVersion: "phase11-to-phase12/v1",
    phaseProduced: 11,
    phaseConsumedBy: 12,
    metricDefinitionVersion: ANALYTICS_DEFINITION_VERSION,
    purpose:
      "Versioned handoff exposing privacy-safe driver/operator reliability aggregates, data-quality status, and explicit missing safety/complaint/SOS telemetry boundaries for Phase 12 Trust, Safety & Low-Network Accessibility.",
    availableReadOnlySignals: [
      "ride_completion_rate",
      "ride_cancellation_rate",
      "passenger_pickup_wait_median_seconds",
      "disruption_unique_incidents",
      "disruption_affected_journeys",
    ],
    missingSafetyTelemetry: [
      "Reviews and driver/passenger complaints are not collected until Phase 12.",
      "Emergency SOS / SafetyReports / live trip-sharing telemetry are absent in Phase 11.",
      "Analytics aggregates MUST NOT be used for emergency detection, automated driver discipline, or punitive risk scoring.",
    ],
    privacyAndRetentionRules: {
      kAnonymityMin: env.ANALYTICS_K_ANONYMITY_MIN,
      omitDriverGpsAndPassengerAddresses: true,
      modeIsolationRequired: true,
    },
  };
}
