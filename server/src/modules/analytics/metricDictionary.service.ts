import { env } from "../../config/env.js";
import {
  AnalyticsMetricDefinitionVersionModel,
  type IMetricDefinitionItem,
} from "../../models/AnalyticsMetricDefinitionVersion.model.js";
import { StationDemandObservationModel } from "../../models/StationDemandObservation.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { AppError } from "../../middleware/errorHandler.js";

export const ANALYTICS_DEFINITION_VERSION = "analytics-metrics/v1.0.0";
export const IST_OFFSET_MS = 330 * 60 * 1000;

export const METRIC_DEFINITIONS: IMetricDefinitionItem[] = [
  {
    metricId: "driver_covered_online_seconds",
    label: "Covered Online Duration",
    domain: "availability",
    formula: "sum(length(union(eligible online intervals clipped to [start, end))))",
    numeratorLabel: "Union of covered online interval seconds",
    denominatorLabel: "Requested window coverage",
    unit: "seconds",
    cohort: "Verified driver availability sessions in active window",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "0 when driver had no online intervals with full forward telemetry coverage; unavailable prior to telemetry coverage start",
  },
  {
    metricId: "driver_idle_seconds",
    label: "Eligible Idle Duration",
    domain: "availability",
    formula: "covered_online_seconds - occupied_seconds - repositioning_seconds (mutually exclusive)",
    numeratorLabel: "Available online seconds without active commitment or boarded ride",
    denominatorLabel: "Covered online intervals",
    unit: "seconds",
    cohort: "Covered online driver intervals excluding temporarily_unavailable",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "0 if covered online intervals exist with full occupied/repositioning state; null if no intervals",
  },
  {
    metricId: "driver_idle_share",
    label: "Idle Time Share",
    domain: "availability",
    formula: "driver_idle_seconds / driver_covered_online_seconds",
    numeratorLabel: "Eligible idle seconds",
    denominatorLabel: "Covered online seconds",
    unit: "ratio",
    cohort: "Drivers with covered_online_seconds > 0",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null (unavailable) when covered_online_seconds === 0",
  },
  {
    metricId: "driver_occupied_seconds",
    label: "Occupied Ride Duration",
    domain: "availability",
    formula: "sum(length(union(ride intervals with >=1 boarded participant clipped to [start, end))))",
    numeratorLabel: "Union of vehicle occupied intervals (never summed per overlapping passenger)",
    denominatorLabel: "Covered online intervals",
    unit: "seconds",
    cohort: "Rides with authoritative boarding and completion/drop-off timestamps",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null if occupied interval timestamps are incomplete/negative; 0 if completed rides = 0 with coverage",
  },
  {
    metricId: "driver_utilization_rate",
    label: "Occupied Vehicle Utilization",
    domain: "availability",
    formula: "driver_occupied_seconds / driver_covered_online_seconds",
    numeratorLabel: "Occupied ride seconds",
    denominatorLabel: "Covered online seconds",
    unit: "ratio",
    cohort: "Drivers with covered_online_seconds > 0",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null (unavailable) when covered_online_seconds === 0 or unknown",
  },
  {
    metricId: "completed_ride_estimated_fare_total_paise",
    label: "Completed Ride Estimated Fare Total",
    domain: "fare_activity",
    formula: "sum(ride.totalEstimatedFarePaise for ride.status === 'completed' counted once per rideId)",
    numeratorLabel: "Completed ride quoted fare sum in integer paise",
    denominatorLabel: "Completed rides count",
    unit: "paise",
    cohort: "Mature completed rides with immutable quote snapshot (SIMULATED = fictional tariff; never commercial payout)",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 0,
    missingDataRule: "0 when completed rides = 0; incomplete/cancelled quotes reported separately",
  },
  {
    metricId: "completed_ride_estimated_fare_avg_paise",
    label: "Estimated Fare per Completed Ride",
    domain: "fare_activity",
    formula: "completed_ride_estimated_fare_total_paise / completed_rides_with_fare_count",
    numeratorLabel: "Completed ride estimated fare paise",
    denominatorLabel: "Completed rides with valid immutable fare snapshot",
    unit: "paise",
    cohort: "Completed rides with non-null fare snapshot",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null (unavailable) when denominator === 0",
  },
  {
    metricId: "estimated_fare_per_covered_online_hour_paise",
    label: "Estimated Fare per Covered Online Hour",
    domain: "fare_activity",
    formula: "round((completed_ride_estimated_fare_total_paise * 3600) / covered_online_seconds)",
    numeratorLabel: "Completed ride estimated fare paise * 3600",
    denominatorLabel: "Covered online seconds",
    unit: "paise_per_hour",
    cohort: "Drivers/fleets with covered_online_seconds > 0",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null when covered_online_seconds === 0; gross estimate only (excludes expenses/taxes/cash)",
  },
  {
    metricId: "ride_completion_rate",
    label: "Assigned Ride Completion Rate",
    domain: "reliability",
    formula: "completed_rides / mature_assigned_or_terminal_rides",
    numeratorLabel: "Completed rides",
    denominatorLabel: "Assigned + terminal rides (excludes open/in_progress unless resolved in window)",
    unit: "ratio",
    cohort: "Assigned rides reaching terminal states (completed/cancelled/interrupted)",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null when mature terminal ride denominator === 0",
  },
  {
    metricId: "ride_cancellation_rate",
    label: "Request & Ride Cancellation Rate",
    domain: "reliability",
    formula: "cancelled_requests_and_rides / mature_confirmed_requests",
    numeratorLabel: "Cancelled confirmed requests or cancelled assigned rides",
    denominatorLabel: "Mature confirmed requests excluding still-open searching/offer_pending",
    unit: "ratio",
    cohort: "Confirmed ride requests",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null when mature confirmed request denominator === 0",
  },
  {
    metricId: "passenger_pickup_wait_median_seconds",
    label: "Median Historical Pickup Wait",
    domain: "reliability",
    formula: "median(participant.boardedAtUtc - participant.confirmedAtUtc) in seconds",
    numeratorLabel: "Valid positive participant request-to-boarding pairs",
    denominatorLabel: "Boarded participants with valid pair",
    unit: "seconds",
    cohort: "Historical boarded RideParticipants (distinct from operational waitEstimateAvailable=false)",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null when sampleCount === 0; negative pairs excluded and logged to AnalyticsDataQualityIssues",
  },
  {
    metricId: "passenger_pickup_wait_p90_seconds",
    label: "P90 Historical Pickup Wait",
    domain: "reliability",
    formula: "p90(participant.boardedAtUtc - participant.confirmedAtUtc) in seconds",
    numeratorLabel: "Valid positive participant request-to-boarding pairs",
    denominatorLabel: "Boarded participants with valid pair",
    unit: "seconds",
    cohort: "Historical boarded RideParticipants",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 2,
    missingDataRule: "null when fewer than 2 valid boarded observations exist",
  },
  {
    metricId: "pooling_accepted_match_rate",
    label: "Pooling Accepted Match Rate",
    domain: "pooling",
    formula: "unique_consented_pooling_intents / unique_eligible_pooling_intents",
    numeratorLabel: "Unique eligible intents reaching all-party consent / dispatch handoff",
    denominatorLabel: "Unique eligible PoolingIntents in window",
    unit: "ratio",
    cohort: "Authenticated passenger PoolingIntents (deduplicated per intentId)",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null when unique_eligible_pooling_intents === 0",
  },
  {
    metricId: "pooled_ride_share",
    label: "Pooled Share of Completed Rides",
    domain: "pooling",
    formula: "completed_pooled_rides / completed_rides",
    numeratorLabel: "Completed rides with rideType === 'pooled'",
    denominatorLabel: "Total completed rides",
    unit: "ratio",
    cohort: "Completed rides",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null when completed_rides === 0",
  },
  {
    metricId: "estimated_pooling_savings_total_paise",
    label: "Estimated Pooling Fare Comparison Difference",
    domain: "pooling",
    formula: "sum(soloComparablePaise - estimatedFarePaise) over completed comparable pooled participants",
    numeratorLabel: "Solo comparable baseline minus shared fare across matching policy completed journeys",
    denominatorLabel: "Comparable completed pooled participant count",
    unit: "paise",
    cohort: "Completed pooled RideParticipants with non-null soloComparablePaise (negative values preserved)",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null if no completed pooled participants have soloComparablePaise; comparison estimate only",
  },
  {
    metricId: "positioning_acceptance_rate",
    label: "Positioning Recommendation Acceptance Rate",
    domain: "positioning",
    formula: "accepted_recommendations / valid_issued_recommendations",
    numeratorLabel: "Accepted PositioningRecommendations",
    denominatorLabel: "Issued non-superseded PositioningRecommendations in window",
    unit: "ratio",
    cohort: "Approved drivers offered positioning guidance",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null when valid_issued_recommendations === 0",
  },
  {
    metricId: "forecast_mae",
    label: "Demand Forecast MAE",
    domain: "forecast",
    formula: "mean(|expectedRequests - actualRideRequestsCount|) on aligned non-null future windows",
    numeratorLabel: "Absolute error sum across matched station-horizon windows",
    denominatorLabel: "Aligned matched evaluation windows (originUtc < targetWindowEndUtc, computedAtUtc <= targetWindowEndUtc)",
    unit: "requests",
    cohort: "StationDemandObservations paired to DemandForecasts within identical dataMode",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null (unavailable) when matched evaluation rows === 0 (e.g. 0 real observations)",
  },
  {
    metricId: "commute_fulfillment_rate",
    label: "Scheduled Commute Fulfillment Rate",
    domain: "commutes",
    formula: "fulfilled_dispatch_eligible_occurrences / dispatch_eligible_mature_occurrences",
    numeratorLabel: "Occurrences fulfilled via completed Phase 8 participant journey",
    denominatorLabel: "Station-to-destination occurrences past departure window (excludes reverse planning_only cohort)",
    unit: "ratio",
    cohort: "Station-to-destination CommuteOccurrences",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 1,
    missingDataRule: "null when mature dispatch-eligible occurrences === 0",
  },
  {
    metricId: "disruption_unique_incidents",
    label: "Unique Published/Resolved Disruption Incidents",
    domain: "disruptions",
    formula: "count(distinct disruptionCode where lifecycleState in ['published','resolved','expired'] by dataMode)",
    numeratorLabel: "Distinct disruption incidents (revisions deduplicated)",
    denominatorLabel: "Mode-isolated corridor window",
    unit: "count",
    cohort: "ServiceDisruptions deduplicated by disruptionCode and isolated by dataMode",
    applicableModes: ["SIMULATED", "REAL"],
    minSampleCount: 0,
    missingDataRule: "0 if mode is covered; live external BMRCL alert feed unavailability stays reported as feedStatus=unknown",
  },
];

export interface NormalizedAnalyticsWindow {
  windowStartUtc: Date;
  windowEndUtc: Date;
  granularity: "day" | "week";
  days: number;
  startDateIst: string;
  endDateIst: string;
  timezone: "Asia/Kolkata";
}

export function formatUtcDateInIst(date: Date): string {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function istDateMidnightToUtc(dateStr: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new AppError(
      `Invalid Asia/Kolkata calendar date '${dateStr}'. Expected YYYY-MM-DD.`,
      400,
      "INVALID_ANALYTICS_DATE"
    );
  }
  const [y, m, d] = dateStr.split("-").map(Number);
  const utcCheck = new Date(Date.UTC(y, m - 1, d));
  if (
    utcCheck.getUTCFullYear() !== y ||
    utcCheck.getUTCMonth() !== m - 1 ||
    utcCheck.getUTCDate() !== d
  ) {
    throw new AppError(
      `Calendar date '${dateStr}' does not exist.`,
      400,
      "INVALID_ANALYTICS_DATE"
    );
  }
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0, 0) - IST_OFFSET_MS);
}

export function listIstDatesInRange(startUtc: Date, endUtc: Date): string[] {
  const dates: string[] = [];
  let cursor = istDateMidnightToUtc(formatUtcDateInIst(startUtc));
  while (cursor.getTime() < endUtc.getTime()) {
    dates.push(formatUtcDateInIst(cursor));
    cursor = new Date(cursor.getTime() + 86_400_000);
  }
  return dates;
}

export function resolveAnalyticsWindow(
  params: {
    startDate?: string;
    endDate?: string;
    days?: number;
    granularity?: "day" | "week";
  },
  nowUtc: Date = new Date()
): NormalizedAnalyticsWindow {
  const maxDays = env.ANALYTICS_MAX_QUERY_DAYS;
  const granularity = params.granularity === "week" ? "week" : "day";

  let windowStartUtc: Date;
  let windowEndUtc: Date;
  let days: number;

  if (params.startDate || params.endDate) {
    if (!params.startDate || !params.endDate) {
      throw new AppError(
        "Both startDate and endDate (YYYY-MM-DD in Asia/Kolkata) must be supplied together.",
        400,
        "INVALID_ANALYTICS_WINDOW"
      );
    }
    const startMidnight = istDateMidnightToUtc(params.startDate);
    const endMidnightInclusive = istDateMidnightToUtc(params.endDate);
    if (endMidnightInclusive.getTime() < startMidnight.getTime()) {
      throw new AppError(
        "endDate cannot precede startDate.",
        400,
        "INVALID_ANALYTICS_WINDOW"
      );
    }
    // Half-open [start, end) through end of endDate IST calendar day
    windowStartUtc = startMidnight;
    windowEndUtc = new Date(endMidnightInclusive.getTime() + 86_400_000);
    days = Math.round((windowEndUtc.getTime() - windowStartUtc.getTime()) / 86_400_000);
    if (days > maxDays) {
      throw new AppError(
        `Requested analytics span (${days} days) exceeds maximum interactive cap of ${maxDays} days.`,
        400,
        "ANALYTICS_WINDOW_TOO_LARGE"
      );
    }
  } else {
    days = Math.min(Math.max(params.days ?? 7, 1), maxDays);
    const todayIst = formatUtcDateInIst(nowUtc);
    const todayStartUtc = istDateMidnightToUtc(todayIst);
    windowEndUtc = new Date(todayStartUtc.getTime() + 86_400_000);
    windowStartUtc = new Date(windowEndUtc.getTime() - days * 86_400_000);
  }

  return {
    windowStartUtc,
    windowEndUtc,
    granularity,
    days,
    startDateIst: formatUtcDateInIst(windowStartUtc),
    endDateIst: formatUtcDateInIst(new Date(windowEndUtc.getTime() - 1)),
    timezone: "Asia/Kolkata",
  };
}

export async function ensureMetricDefinitionsSynced() {
  const existing = await AnalyticsMetricDefinitionVersionModel.findOne({
    definitionVersionTag: ANALYTICS_DEFINITION_VERSION,
  });
  if (existing) return existing;
  try {
    return await AnalyticsMetricDefinitionVersionModel.create({
      definitionVersionTag: ANALYTICS_DEFINITION_VERSION,
      active: true,
      timezoneDefault: "Asia/Kolkata",
      maxQueryDays: env.ANALYTICS_MAX_QUERY_DAYS,
      kAnonymityMin: env.ANALYTICS_K_ANONYMITY_MIN,
      definitions: METRIC_DEFINITIONS,
      publishedAtUtc: new Date(),
    });
  } catch (err) {
    if ((err as { code?: number } | null)?.code === 11000) {
      const retry = await AnalyticsMetricDefinitionVersionModel.findOne({
        definitionVersionTag: ANALYTICS_DEFINITION_VERSION,
      });
      if (retry) return retry;
    }
    throw err;
  }
}

export async function evaluateRealAnalyticsGate() {
  const [realObsCount, verifiedZonesCount] = await Promise.all([
    StationDemandObservationModel.countDocuments({
      dataMode: { $in: ["LIVE", "HISTORICAL"] },
      actualRideRequestsCount: { $ne: null },
    }),
    PickupZoneModel.countDocuments({
      reviewStatus: "field_verified",
      capacity: { $ne: null },
    }),
  ]);

  const blockers: string[] = [];
  if (!env.ANALYTICS_ALLOW_REAL_OPERATIONAL) {
    blockers.push("ANALYTICS_ALLOW_REAL_OPERATIONAL=false (read-only analytics never activates real operations).");
  }
  if (!env.RIDES_ALLOW_REAL_OPERATIONAL) {
    blockers.push("RIDES_ALLOW_REAL_OPERATIONAL=false (commercial rides remain disabled).");
  }
  if (!env.POSITIONING_ALLOW_REAL_OPERATIONAL) {
    blockers.push("POSITIONING_ALLOW_REAL_OPERATIONAL=false.");
  }
  if (verifiedZonesCount === 0) {
    blockers.push("0 pickup zones are field_verified with verified numeric capacity.");
  }
  if (realObsCount === 0) {
    blockers.push("0 real LIVE/HISTORICAL StationDemandObservations exist in storage.");
  }

  return {
    flagEnabled: env.ANALYTICS_ALLOW_REAL_OPERATIONAL,
    realCommercialEnabled: false,
    effectiveDefaultMode: "SIMULATED" as const,
    realObservationsCount: realObsCount,
    fieldVerifiedZonesCount: verifiedZonesCount,
    kAnonymityMin: env.ANALYTICS_K_ANONYMITY_MIN,
    maxQueryDays: env.ANALYTICS_MAX_QUERY_DAYS,
    blockers,
  };
}
