import { formatUtcDateInIst, istDateMidnightToUtc } from "./metricDictionary.service.js";

export interface UtcInterval {
  startMs: number;
  endMs: number;
}

export interface AvailabilitySegmentInput {
  id: string;
  driverProfileId: string;
  operatorId?: string | null;
  status: "available" | "repositioning" | "temporarily_unavailable";
  dataMode: "SIMULATED" | "REAL";
  startedAtUtc: Date;
  endedAtUtc?: Date | null;
  expiresAtUtc?: Date | null;
}

export interface RideRecordInput {
  id: string;
  rideRequestId: string;
  driverProfileId: string;
  operatorId?: string | null;
  dataMode: "SIMULATED" | "REAL";
  rideType: "solo" | "pooled";
  pickupStationCode: string;
  status:
    | "assigned"
    | "driver_en_route"
    | "driver_arrived"
    | "boarding"
    | "in_progress"
    | "completed"
    | "cancelled"
    | "interrupted";
  requiredSeats: number;
  vehicleSeatingCapacity: number;
  totalEstimatedFarePaise: number | null;
  farePolicyVersionTag: string;
  assignedAtUtc: Date;
  arrivedAtUtc?: Date | null;
  startedAtUtc?: Date | null;
  completedAtUtc?: Date | null;
  cancelledAtUtc?: Date | null;
  interruptedAtUtc?: Date | null;
  terminalReasonCode?: string | null;
}

export interface RideParticipantInput {
  id: string;
  rideId: string;
  rideRequestId: string;
  passengerUserId: string;
  dataMode: "SIMULATED" | "REAL";
  partySize: number;
  estimatedFarePaise: number;
  soloComparablePaise: number | null;
  status: "expected" | "boarded" | "dropped_off" | "cancelled" | "no_show";
  confirmedAtUtc: Date;
  boardedAtUtc?: Date | null;
  droppedOffAtUtc?: Date | null;
}

export interface RideRequestInput {
  id: string;
  dataMode: "SIMULATED" | "REAL";
  pickupStationCode: string;
  requiredSeats: number;
  status:
    | "awaiting_dispatch_consent"
    | "searching"
    | "offer_pending"
    | "assigned"
    | "cancelled"
    | "expired"
    | "no_driver";
  createdAtUtc: Date;
  updatedAtUtc: Date;
}

export interface DriverOfferInput {
  id: string;
  driverProfileId: string;
  dataMode: "SIMULATED" | "REAL";
  status: "pending" | "accepted" | "declined" | "expired" | "superseded" | "cancelled";
  createdAtUtc: Date;
}

export interface PoolingIntentInput {
  id: string;
  dataMode: "SIMULATED" | "REAL";
  state: "open" | "proposed" | "committed" | "cancelled" | "expired";
  createdAtUtc: Date;
}

export interface PositioningRecInput {
  id: string;
  driverProfileId: string;
  dataMode: "SIMULATED" | "REAL";
  status: "offered" | "accepted" | "declined" | "expired" | "cancelled" | "superseded";
  stayPutRecommended: boolean;
  candidates: Array<{
    stationCode: string;
    straightLineDistanceMeters: number;
  }>;
  selectedStationCode?: string | null;
  originUtc: Date;
}

export interface PositioningCommitmentInput {
  id: string;
  driverProfileId: string;
  stationCode: string;
  dataMode: "SIMULATED" | "REAL";
  status: "active" | "arrived" | "cancelled" | "expired";
  acceptedAtUtc: Date;
}

export interface CommuteOccurrenceInput {
  id: string;
  occurrenceKey: string;
  dataMode: "SIMULATED" | "REAL";
  direction: "station_to_destination" | "destination_to_station";
  dispatchSupported: boolean;
  status:
    | "planned"
    | "review_available"
    | "consented"
    | "handoff_pending"
    | "handed_off"
    | "fulfilled"
    | "skipped"
    | "expired"
    | "blocked"
    | "cancelled";
  windowEndUtc: Date;
}

export interface DisruptionInput {
  disruptionCode: string;
  dataMode: "SIMULATED" | "REAL";
  lifecycleState: string;
  affectedStationCodes: string[];
  effectiveStartUtc: Date;
  effectiveEndUtc?: Date | null;
}

export interface DisruptionAssessmentInput {
  id: string;
  dataMode: "SIMULATED" | "REAL";
  status: string;
  evaluatedAtUtc: Date;
}

export interface DisruptionDeliveryInput {
  eventKey: string;
  dataMode: "SIMULATED" | "REAL";
  status: "pending" | "delivered" | "suppressed" | "failed";
}

export interface ForecastEvalPairInput {
  stationCode: string;
  horizonMinutes: 5 | 15 | 30;
  dataMode: "SIMULATED" | "REAL";
  originUtc: Date;
  targetWindowEndUtc: Date;
  forecastComputedAtUtc: Date;
  expectedRequests: number;
  lowerBound: number;
  upperBound: number;
  intervalAvailable: boolean;
  actualRideRequestsCount: number | null;
}

export interface DetectedQualityIssue {
  issueType:
    | "negative_duration"
    | "missing_event_pair"
    | "missing_fare_coverage"
    | "open_stale_interval"
    | "unattributed_operator_record"
    | "mixed_provenance_excluded";
  sourceCollection: string;
  summary: string;
}

export function mergeUtcIntervals(intervals: UtcInterval[]): UtcInterval[] {
  const valid = intervals
    .filter((i) => Number.isFinite(i.startMs) && Number.isFinite(i.endMs) && i.endMs > i.startMs)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  if (valid.length === 0) return [];

  const merged: UtcInterval[] = [{ ...valid[0] }];
  for (let i = 1; i < valid.length; i += 1) {
    const curr = valid[i];
    const last = merged[merged.length - 1];
    if (curr.startMs <= last.endMs) {
      last.endMs = Math.max(last.endMs, curr.endMs);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

export function sumIntervalSeconds(intervals: UtcInterval[]): number {
  const merged = mergeUtcIntervals(intervals);
  let totalMs = 0;
  for (const iv of merged) {
    totalMs += iv.endMs - iv.startMs;
  }
  return Math.round(totalMs / 1000);
}

export function subtractIntervals(
  baseIntervals: UtcInterval[],
  subtractors: UtcInterval[]
): UtcInterval[] {
  let result = mergeUtcIntervals(baseIntervals);
  const subs = mergeUtcIntervals(subtractors);
  if (result.length === 0 || subs.length === 0) return result;

  for (const sub of subs) {
    const next: UtcInterval[] = [];
    for (const iv of result) {
      if (sub.endMs <= iv.startMs || sub.startMs >= iv.endMs) {
        next.push(iv);
        continue;
      }
      if (sub.startMs > iv.startMs) {
        next.push({ startMs: iv.startMs, endMs: sub.startMs });
      }
      if (sub.endMs < iv.endMs) {
        next.push({ startMs: sub.endMs, endMs: iv.endMs });
      }
    }
    result = next;
  }
  return result;
}

export function clipIntervalsToWindow(
  intervals: UtcInterval[],
  windowStartMs: number,
  windowEndMs: number
): UtcInterval[] {
  const clipped: UtcInterval[] = [];
  for (const iv of intervals) {
    const s = Math.max(iv.startMs, windowStartMs);
    const e = Math.min(iv.endMs, windowEndMs);
    if (e > s) clipped.push({ startMs: s, endMs: e });
  }
  return mergeUtcIntervals(clipped);
}

export function computeQuantileSeconds(
  samplesSeconds: number[],
  q: number
): number | null {
  if (samplesSeconds.length === 0) return null;
  const sorted = [...samplesSeconds].sort((a, b) => a - b);
  if (sorted.length === 1) return Math.round(sorted[0]);
  const idx = Math.ceil(q * sorted.length) - 1;
  return Math.round(sorted[Math.min(Math.max(idx, 0), sorted.length - 1)]);
}

export interface ReducedDriverActivityMetrics {
  coveredOnlineSeconds: number;
  occupiedSeconds: number;
  repositioningSeconds: number;
  idleSeconds: number;
  idleEpisodesCount: number;
  avgIdleEpisodeSeconds: number | null;
  utilizationRate: number | null;
  idleShare: number | null;
  availabilityCoverage: "covered" | "partial" | "unavailable";
  qualityIssues: DetectedQualityIssue[];
}

export function reduceDriverAvailabilityAndUtilization(params: {
  segments: AvailabilitySegmentInput[];
  rides: RideRecordInput[];
  participants: RideParticipantInput[];
  windowStartUtc: Date;
  windowEndUtc: Date;
  cutoffUtc: Date;
}): ReducedDriverActivityMetrics {
  const issues: DetectedQualityIssue[] = [];
  const winStartMs = params.windowStartUtc.getTime();
  const winEndMs = Math.min(params.windowEndUtc.getTime(), params.cutoffUtc.getTime());

  const onlineRaw: UtcInterval[] = [];
  const repositioningRaw: UtcInterval[] = [];
  let hadOpenStaleInterval = false;

  for (const seg of params.segments) {
    if (seg.status === "temporarily_unavailable") continue;
    const startMs = seg.startedAtUtc.getTime();
    let endMs: number | null = seg.endedAtUtc ? seg.endedAtUtc.getTime() : null;

    if (endMs === null) {
      // Never extend an open or expired availability record to present unconditionally:
      // bound strictly by expiresAtUtc and cutoffUtc.
      if (seg.expiresAtUtc) {
        endMs = Math.min(seg.expiresAtUtc.getTime(), params.cutoffUtc.getTime());
        if (seg.expiresAtUtc.getTime() < params.cutoffUtc.getTime()) {
          hadOpenStaleInterval = true;
        }
      } else {
        issues.push({
          issueType: "open_stale_interval",
          sourceCollection: "DriverAvailabilityIntervals",
          summary: `Open interval ${seg.id} omitted because expiresAtUtc is missing.`,
        });
        continue;
      }
    }

    if (endMs < startMs) {
      issues.push({
        issueType: "negative_duration",
        sourceCollection: "DriverAvailabilityIntervals",
        summary: `Interval ${seg.id} ended before startedAtUtc.`,
      });
      continue;
    }

    const clipped = clipIntervalsToWindow([{ startMs, endMs }], winStartMs, winEndMs);
    onlineRaw.push(...clipped);
    if (seg.status === "repositioning") {
      repositioningRaw.push(...clipped);
    }
  }

  if (hadOpenStaleInterval) {
    issues.push({
      issueType: "open_stale_interval",
      sourceCollection: "DriverAvailabilityIntervals",
      summary: "One or more open availability intervals truncated at expiresAtUtc.",
    });
  }

  // Group participant boarding intervals per ride so vehicle occupied time counts
  // intervals with >= 1 boarded participant, never summing overlapping riders twice.
  const participantsByRide = new Map<string, RideParticipantInput[]>();
  for (const p of params.participants) {
    const arr = participantsByRide.get(p.rideId) ?? [];
    arr.push(p);
    participantsByRide.set(p.rideId, arr);
  }

  const occupiedRaw: UtcInterval[] = [];
  for (const r of params.rides) {
    const parts = participantsByRide.get(r.id) ?? [];
    const boardedTimes = parts
      .map((p) => p.boardedAtUtc?.getTime())
      .filter((t): t is number => typeof t === "number");
    const droppedTimes = parts
      .map((p) => p.droppedOffAtUtc?.getTime())
      .filter((t): t is number => typeof t === "number");

    const startCandidate =
      boardedTimes.length > 0
        ? Math.min(...boardedTimes)
        : r.startedAtUtc?.getTime() ?? null;
    const endCandidate =
      r.completedAtUtc?.getTime() ??
      (droppedTimes.length > 0 ? Math.max(...droppedTimes) : null) ??
      r.cancelledAtUtc?.getTime() ??
      r.interruptedAtUtc?.getTime() ??
      null;

    if (startCandidate !== null && endCandidate !== null) {
      if (endCandidate < startCandidate) {
        issues.push({
          issueType: "negative_duration",
          sourceCollection: "Rides",
          summary: `Ride ${r.id} has occupied end before start.`,
        });
      } else {
        occupiedRaw.push(
          ...clipIntervalsToWindow(
            [{ startMs: startCandidate, endMs: endCandidate }],
            winStartMs,
            winEndMs
          )
        );
      }
    }
  }

  const coveredOnlineMerged = mergeUtcIntervals(onlineRaw);
  const occupiedMerged = mergeUtcIntervals(occupiedRaw);
  // If covered online intervals exist, clip repositioning & idle strictly inside covered online intervals;
  // also ensure repositioning doesn't overlap occupied time (occupied takes precedence).
  const coveredBase =
    coveredOnlineMerged.length > 0 ? coveredOnlineMerged : occupiedMerged;
  const occupiedOnOnline =
    coveredOnlineMerged.length > 0
      ? subtractIntervals(coveredOnlineMerged, subtractIntervals(coveredOnlineMerged, occupiedMerged))
      : occupiedMerged;
  const repositioningExclOccupied =
    coveredOnlineMerged.length > 0
      ? subtractIntervals(
          subtractIntervals(repositioningRaw, subtractIntervals(repositioningRaw, coveredOnlineMerged)),
          occupiedOnOnline
        )
      : [];
  const idleIntervals =
    coveredOnlineMerged.length > 0
      ? subtractIntervals(
          subtractIntervals(coveredOnlineMerged, occupiedOnOnline),
          repositioningExclOccupied
        )
      : [];

  const coveredOnlineSeconds = sumIntervalSeconds(coveredOnlineMerged);
  const occupiedSeconds = sumIntervalSeconds(occupiedOnOnline);
  const repositioningSeconds = sumIntervalSeconds(repositioningExclOccupied);
  const idleSeconds = sumIntervalSeconds(idleIntervals);
  const idleEpisodesCount = idleIntervals.length;

  let availabilityCoverage: "covered" | "partial" | "unavailable" = "unavailable";
  if (params.segments.length > 0) {
    availabilityCoverage = hadOpenStaleInterval ? "partial" : "covered";
  } else if (occupiedMerged.length > 0) {
    availabilityCoverage = "partial";
  }

  const denomSeconds =
    coveredOnlineSeconds > 0
      ? coveredOnlineSeconds
      : sumIntervalSeconds(coveredBase);

  return {
    coveredOnlineSeconds: coveredOnlineSeconds > 0 ? coveredOnlineSeconds : denomSeconds,
    occupiedSeconds,
    repositioningSeconds,
    idleSeconds,
    idleEpisodesCount,
    avgIdleEpisodeSeconds:
      idleEpisodesCount > 0 ? Math.round(idleSeconds / idleEpisodesCount) : null,
    utilizationRate:
      coveredOnlineSeconds > 0 ? Number((occupiedSeconds / coveredOnlineSeconds).toFixed(4)) : null,
    idleShare:
      coveredOnlineSeconds > 0 ? Number((idleSeconds / coveredOnlineSeconds).toFixed(4)) : null,
    availabilityCoverage,
    qualityIssues: issues,
  };
}

export interface ReducedFareActivityMetrics {
  completedRideEstimatedFareTotalPaise: number;
  completedRidesCount: number;
  completedRidesWithValidFareCount: number;
  completedRideEstimatedFareAvgPaise: number | null;
  estimatedFarePerCoveredOnlineHourPaise: number | null;
  quotedCancelledOrInterruptedPaise: number;
  quotedPendingActivePaise: number;
  policyVersionTags: string[];
  excludedMissingFareCount: number;
  qualityIssues: DetectedQualityIssue[];
}

export function reduceEstimatedFareActivity(params: {
  rides: RideRecordInput[];
  coveredOnlineSeconds: number;
  windowStartUtc: Date;
  windowEndUtc: Date;
}): ReducedFareActivityMetrics {
  const issues: DetectedQualityIssue[] = [];
  const winStartMs = params.windowStartUtc.getTime();
  const winEndMs = params.windowEndUtc.getTime();
  const seenRideIds = new Set<string>();
  const policyTags = new Set<string>();

  let completedRideEstimatedFareTotalPaise = 0;
  let completedRidesCount = 0;
  let completedRidesWithValidFareCount = 0;
  let quotedCancelledOrInterruptedPaise = 0;
  let quotedPendingActivePaise = 0;
  let excludedMissingFareCount = 0;

  for (const r of params.rides) {
    if (seenRideIds.has(r.id)) continue;
    seenRideIds.add(r.id);

    const eventInstantMs = (
      r.completedAtUtc ??
      r.cancelledAtUtc ??
      r.interruptedAtUtc ??
      r.assignedAtUtc
    ).getTime();
    if (eventInstantMs < winStartMs || eventInstantMs >= winEndMs) continue;

    if (r.farePolicyVersionTag) policyTags.add(r.farePolicyVersionTag);
    const fare =
      typeof r.totalEstimatedFarePaise === "number" &&
      Number.isInteger(r.totalEstimatedFarePaise) &&
      r.totalEstimatedFarePaise >= 0
        ? r.totalEstimatedFarePaise
        : null;

    if (r.status === "completed") {
      completedRidesCount += 1;
      if (fare !== null) {
        completedRideEstimatedFareTotalPaise += fare;
        completedRidesWithValidFareCount += 1;
      } else {
        excludedMissingFareCount += 1;
        issues.push({
          issueType: "missing_fare_coverage",
          sourceCollection: "Rides",
          summary: `Completed ride ${r.id} missing valid integer-paise fare snapshot.`,
        });
      }
    } else if (r.status === "cancelled" || r.status === "interrupted") {
      if (fare !== null) quotedCancelledOrInterruptedPaise += fare;
    } else {
      if (fare !== null) quotedPendingActivePaise += fare;
    }
  }

  return {
    completedRideEstimatedFareTotalPaise,
    completedRidesCount,
    completedRidesWithValidFareCount,
    completedRideEstimatedFareAvgPaise:
      completedRidesWithValidFareCount > 0
        ? Math.round(completedRideEstimatedFareTotalPaise / completedRidesWithValidFareCount)
        : null,
    estimatedFarePerCoveredOnlineHourPaise:
      params.coveredOnlineSeconds > 0 && completedRidesWithValidFareCount > 0
        ? Math.round(
            (completedRideEstimatedFareTotalPaise * 3600) / params.coveredOnlineSeconds
          )
        : null,
    quotedCancelledOrInterruptedPaise,
    quotedPendingActivePaise,
    policyVersionTags: Array.from(policyTags).sort(),
    excludedMissingFareCount,
    qualityIssues: issues,
  };
}

export interface ReducedReliabilityAndPoolingMetrics {
  uniqueRideRequestsCount: number;
  openRideRequestsCount: number;
  matureConfirmedRequestsCount: number;
  noDriverRequestsCount: number;
  assignedRidesCount: number;
  completedRidesCount: number;
  cancelledRidesCount: number;
  interruptedRidesCount: number;
  completedParticipantJourneysCount: number;
  rideCompletionRate: number | null;
  rideCancellationRate: number | null;
  noDriverRate: number | null;
  requestToAssignmentMedianSeconds: number | null;
  requestToAssignmentP90Seconds: number | null;
  pickupWaitMedianSeconds: number | null;
  pickupWaitP90Seconds: number | null;
  pickupWaitSampleCount: number;
  driverPickupTravelMedianSeconds: number | null;
  driverOffersTotal: number;
  driverOffersAccepted: number;
  driverOffersDeclined: number;
  driverOffersExpiredOrSuperseded: number;
  poolingEligibleIntents: number;
  poolingConsentedIntents: number;
  poolingAcceptedMatchRate: number | null;
  completedPooledRidesCount: number;
  pooledRideShare: number | null;
  avgBoardedSeatOccupancy: number | null;
  estimatedPoolingSavingsTotalPaise: number | null;
  estimatedPoolingSavingsSampleCount: number;
  qualityIssues: DetectedQualityIssue[];
}

export function reduceReliabilityAndPoolingMetrics(params: {
  requests: RideRequestInput[];
  rides: RideRecordInput[];
  participants: RideParticipantInput[];
  offers: DriverOfferInput[];
  intents: PoolingIntentInput[];
  windowStartUtc: Date;
  windowEndUtc: Date;
}): ReducedReliabilityAndPoolingMetrics {
  const issues: DetectedQualityIssue[] = [];
  const winStartMs = params.windowStartUtc.getTime();
  const winEndMs = params.windowEndUtc.getTime();

  const seenReqIds = new Set<string>();
  const reqById = new Map<string, RideRequestInput>();
  let uniqueRideRequestsCount = 0;
  let openRideRequestsCount = 0;
  let matureConfirmedRequestsCount = 0;
  let noDriverRequestsCount = 0;
  let cancelledRequestCount = 0;

  for (const req of params.requests) {
    if (seenReqIds.has(req.id)) continue;
    seenReqIds.add(req.id);
    reqById.set(req.id, req);

    const tMs = req.createdAtUtc.getTime();
    if (tMs < winStartMs || tMs >= winEndMs) continue;

    uniqueRideRequestsCount += 1;
    if (
      req.status === "awaiting_dispatch_consent" ||
      req.status === "searching" ||
      req.status === "offer_pending"
    ) {
      openRideRequestsCount += 1;
    } else {
      matureConfirmedRequestsCount += 1;
      if (req.status === "no_driver") noDriverRequestsCount += 1;
      if (req.status === "cancelled") cancelledRequestCount += 1;
    }
  }

  const seenRideIds = new Set<string>();
  let assignedRidesCount = 0;
  let matureTerminalRidesCount = 0;
  let completedRidesCount = 0;
  let cancelledRidesCount = 0;
  let interruptedRidesCount = 0;
  let completedPooledRidesCount = 0;
  const reqToAssignSamples: number[] = [];
  const drvPickupTravelSamples: number[] = [];
  const occupancyRatios: number[] = [];

  const rideMap = new Map<string, RideRecordInput>();
  for (const r of params.rides) {
    if (seenRideIds.has(r.id)) continue;
    seenRideIds.add(r.id);
    rideMap.set(r.id, r);

    const tMs = (r.completedAtUtc ?? r.cancelledAtUtc ?? r.interruptedAtUtc ?? r.assignedAtUtc).getTime();
    if (tMs < winStartMs || tMs >= winEndMs) continue;

    assignedRidesCount += 1;
    if (r.status === "completed") {
      matureTerminalRidesCount += 1;
      completedRidesCount += 1;
      if (r.rideType === "pooled") completedPooledRidesCount += 1;
    } else if (r.status === "cancelled") {
      matureTerminalRidesCount += 1;
      cancelledRidesCount += 1;
    } else if (r.status === "interrupted") {
      matureTerminalRidesCount += 1;
      interruptedRidesCount += 1;
    }

    const req = reqById.get(r.rideRequestId);
    if (req) {
      const diffSec = Math.round(
        (r.assignedAtUtc.getTime() - req.createdAtUtc.getTime()) / 1000
      );
      if (diffSec < 0) {
        issues.push({
          issueType: "negative_duration",
          sourceCollection: "Rides",
          summary: `Ride ${r.id} assignedAtUtc precedes RideRequest createdAtUtc.`,
        });
      } else {
        reqToAssignSamples.push(diffSec);
      }
    }

    if (r.arrivedAtUtc) {
      const travelSec = Math.round(
        (r.arrivedAtUtc.getTime() - r.assignedAtUtc.getTime()) / 1000
      );
      if (travelSec < 0) {
        issues.push({
          issueType: "negative_duration",
          sourceCollection: "Rides",
          summary: `Ride ${r.id} arrivedAtUtc precedes assignedAtUtc.`,
        });
      } else {
        drvPickupTravelSamples.push(travelSec);
      }
    }
  }

  const seenParticipantIds = new Set<string>();
  const boardedSeatsByRide = new Map<string, number>();
  const pickupWaitSamples: number[] = [];
  let completedParticipantJourneysCount = 0;
  let savingsSumPaise = 0;
  let savingsCount = 0;

  for (const p of params.participants) {
    if (seenParticipantIds.has(p.id)) continue;
    seenParticipantIds.add(p.id);

    const refMs = (p.droppedOffAtUtc ?? p.boardedAtUtc ?? p.confirmedAtUtc).getTime();
    if (refMs < winStartMs || refMs >= winEndMs) continue;

    if (p.status === "boarded" || p.status === "dropped_off") {
      boardedSeatsByRide.set(
        p.rideId,
        (boardedSeatsByRide.get(p.rideId) ?? 0) + p.partySize
      );
    }

    if (p.boardedAtUtc) {
      const waitSec = Math.round(
        (p.boardedAtUtc.getTime() - p.confirmedAtUtc.getTime()) / 1000
      );
      if (waitSec < 0) {
        issues.push({
          issueType: "negative_duration",
          sourceCollection: "RideParticipants",
          summary: `Participant ${p.id} boardedAtUtc precedes confirmedAtUtc.`,
        });
      } else {
        pickupWaitSamples.push(waitSec);
      }
    } else if (p.status === "dropped_off") {
      issues.push({
        issueType: "missing_event_pair",
        sourceCollection: "RideParticipants",
        summary: `Dropped-off participant ${p.id} missing boardedAtUtc.`,
      });
    }

    if (p.status === "dropped_off") {
      completedParticipantJourneysCount += 1;
      const ride = rideMap.get(p.rideId);
      if (
        ride?.rideType === "pooled" &&
        ride.status === "completed" &&
        typeof p.soloComparablePaise === "number"
      ) {
        savingsSumPaise += p.soloComparablePaise - p.estimatedFarePaise;
        savingsCount += 1;
      }
    }
  }

  for (const [rideId, seatsBoarded] of boardedSeatsByRide.entries()) {
    const ride = rideMap.get(rideId);
    if (ride && ride.status === "completed" && ride.vehicleSeatingCapacity > 0) {
      occupancyRatios.push(
        Math.min(1, seatsBoarded / ride.vehicleSeatingCapacity)
      );
    }
  }

  const seenOfferIds = new Set<string>();
  let driverOffersTotal = 0;
  let driverOffersAccepted = 0;
  let driverOffersDeclined = 0;
  let driverOffersExpiredOrSuperseded = 0;

  for (const off of params.offers) {
    if (seenOfferIds.has(off.id)) continue;
    seenOfferIds.add(off.id);
    const tMs = off.createdAtUtc.getTime();
    if (tMs < winStartMs || tMs >= winEndMs) continue;
    driverOffersTotal += 1;
    if (off.status === "accepted") driverOffersAccepted += 1;
    else if (off.status === "declined") driverOffersDeclined += 1;
    else if (off.status === "expired" || off.status === "superseded") {
      driverOffersExpiredOrSuperseded += 1;
    }
  }

  const seenIntentIds = new Set<string>();
  let poolingEligibleIntents = 0;
  let poolingConsentedIntents = 0;
  for (const intent of params.intents) {
    if (seenIntentIds.has(intent.id)) continue;
    seenIntentIds.add(intent.id);
    const tMs = intent.createdAtUtc.getTime();
    if (tMs < winStartMs || tMs >= winEndMs) continue;
    poolingEligibleIntents += 1;
    if (
      intent.state === "committed"
    ) {
      poolingConsentedIntents += 1;
    }
  }

  const totalCancelledMature = cancelledRequestCount + cancelledRidesCount;

  return {
    uniqueRideRequestsCount,
    openRideRequestsCount,
    matureConfirmedRequestsCount,
    noDriverRequestsCount,
    assignedRidesCount,
    completedRidesCount,
    cancelledRidesCount,
    interruptedRidesCount,
    completedParticipantJourneysCount,
    rideCompletionRate:
      matureTerminalRidesCount > 0
        ? Number((completedRidesCount / matureTerminalRidesCount).toFixed(4))
        : null,
    rideCancellationRate:
      matureConfirmedRequestsCount > 0
        ? Number(
            Math.min(1, totalCancelledMature / matureConfirmedRequestsCount).toFixed(4)
          )
        : null,
    noDriverRate:
      matureConfirmedRequestsCount > 0
        ? Number((noDriverRequestsCount / matureConfirmedRequestsCount).toFixed(4))
        : null,
    requestToAssignmentMedianSeconds: computeQuantileSeconds(reqToAssignSamples, 0.5),
    requestToAssignmentP90Seconds:
      reqToAssignSamples.length >= 2 ? computeQuantileSeconds(reqToAssignSamples, 0.9) : null,
    pickupWaitMedianSeconds: computeQuantileSeconds(pickupWaitSamples, 0.5),
    pickupWaitP90Seconds:
      pickupWaitSamples.length >= 2 ? computeQuantileSeconds(pickupWaitSamples, 0.9) : null,
    pickupWaitSampleCount: pickupWaitSamples.length,
    driverPickupTravelMedianSeconds: computeQuantileSeconds(drvPickupTravelSamples, 0.5),
    driverOffersTotal,
    driverOffersAccepted,
    driverOffersDeclined,
    driverOffersExpiredOrSuperseded,
    poolingEligibleIntents,
    poolingConsentedIntents,
    poolingAcceptedMatchRate:
      poolingEligibleIntents > 0
        ? Number((poolingConsentedIntents / poolingEligibleIntents).toFixed(4))
        : null,
    completedPooledRidesCount,
    pooledRideShare:
      completedRidesCount > 0
        ? Number((completedPooledRidesCount / completedRidesCount).toFixed(4))
        : null,
    avgBoardedSeatOccupancy:
      occupancyRatios.length > 0
        ? Number(
            (
              occupancyRatios.reduce((a, b) => a + b, 0) / occupancyRatios.length
            ).toFixed(4)
          )
        : null,
    estimatedPoolingSavingsTotalPaise: savingsCount > 0 ? savingsSumPaise : null,
    estimatedPoolingSavingsSampleCount: savingsCount,
    qualityIssues: issues,
  };
}

export interface ReducedForecastEvalMetrics {
  matchedEvaluationRows: number;
  mae: number | null;
  rmse: number | null;
  signedBias: number | null;
  wape: number | null;
  interval80Coverage: number | null;
  excludedContaminatedCount: number;
}

export function reduceForecastEvaluation(
  pairs: ForecastEvalPairInput[]
): ReducedForecastEvalMetrics {
  const seenKey = new Set<string>();
  let count = 0;
  let sumAbs = 0;
  let sumSq = 0;
  let sumSigned = 0;
  let sumActual = 0;
  let inInterval = 0;
  let intervalRows = 0;
  let excludedContaminatedCount = 0;

  for (const row of pairs) {
    if (row.actualRideRequestsCount === null) continue;
    // Strict causal as-of cutoff: prediction MUST be computed at or before originUtc
    // (forecasts issued mid-window during [originUtc, targetWindowEndUtc] risk target leakage).
    if (
      row.originUtc.getTime() >= row.targetWindowEndUtc.getTime() ||
      row.forecastComputedAtUtc.getTime() > row.originUtc.getTime()
    ) {
      excludedContaminatedCount += 1;
      continue;
    }
    const dedup = `${row.dataMode}|${row.stationCode}|${row.horizonMinutes}|${row.originUtc.toISOString()}`;
    if (seenKey.has(dedup)) continue;
    seenKey.add(dedup);

    const err = row.expectedRequests - row.actualRideRequestsCount;
    count += 1;
    sumAbs += Math.abs(err);
    sumSq += err * err;
    sumSigned += err;
    sumActual += row.actualRideRequestsCount;

    if (row.intervalAvailable) {
      intervalRows += 1;
      if (
        row.actualRideRequestsCount >= row.lowerBound &&
        row.actualRideRequestsCount <= row.upperBound
      ) {
        inInterval += 1;
      }
    }
  }

  return {
    matchedEvaluationRows: count,
    mae: count > 0 ? Number((sumAbs / count).toFixed(4)) : null,
    rmse: count > 0 ? Number(Math.sqrt(sumSq / count).toFixed(4)) : null,
    signedBias: count > 0 ? Number((sumSigned / count).toFixed(4)) : null,
    wape: count > 0 && sumActual > 0 ? Number((sumAbs / sumActual).toFixed(4)) : null,
    interval80Coverage:
      intervalRows > 0 ? Number((inInterval / intervalRows).toFixed(4)) : null,
    excludedContaminatedCount,
  };
}

export interface KAnonymityBucket<T> {
  key: string;
  distinctSubjectsCount: number;
  suppressed: boolean;
  suppressionReason: string | null;
  payload: T | null;
}

/**
 * Enforces minimum cohort k-anonymity plus complementary suppression:
 * if exactly one non-zero bucket falls below kMin, also suppress the next-smallest
 * non-zero bucket so totals cannot reveal the suppressed singleton via differencing.
 */
export function applyKAnonymityWithComplementarySuppression<T>(
  buckets: Array<{ key: string; distinctSubjectsCount: number; payload: T }>,
  kMin: number
): Array<KAnonymityBucket<T>> {
  const directSuppressed = new Set<string>();
  for (const b of buckets) {
    if (b.distinctSubjectsCount > 0 && b.distinctSubjectsCount < kMin) {
      directSuppressed.add(b.key);
    }
  }

  const complementarySuppressed = new Set<string>();
  if (directSuppressed.size === 1) {
    const candidates = buckets
      .filter((b) => b.distinctSubjectsCount >= kMin && !directSuppressed.has(b.key))
      .sort((a, b) => a.distinctSubjectsCount - b.distinctSubjectsCount);
    if (candidates.length > 0) {
      complementarySuppressed.add(candidates[0].key);
    }
  }

  return buckets.map((b) => {
    if (directSuppressed.has(b.key)) {
      return {
        key: b.key,
        distinctSubjectsCount: b.distinctSubjectsCount,
        suppressed: true,
        suppressionReason: `Suppressed for privacy (distinct subjects < k=${kMin}).`,
        payload: null,
      };
    }
    if (complementarySuppressed.has(b.key)) {
      return {
        key: b.key,
        distinctSubjectsCount: b.distinctSubjectsCount,
        suppressed: true,
        suppressionReason: "Complementary suppression applied to prevent subgroup differencing.",
        payload: null,
      };
    }
    return {
      key: b.key,
      distinctSubjectsCount: b.distinctSubjectsCount,
      suppressed: false,
      suppressionReason: null,
      payload: b.payload,
    };
  });
}

export function computeBaselineComparison(params: {
  metricId: string;
  metricVersion: string;
  dataMode: "SIMULATED" | "REAL";
  baselineValue: number | null;
  comparisonValue: number | null;
  baselineSamples: number;
  comparisonSamples: number;
}) {
  if (params.baselineValue === null || params.comparisonValue === null) {
    return {
      metricId: params.metricId,
      metricVersion: params.metricVersion,
      dataMode: params.dataMode,
      status: "unavailable" as const,
      baselineValue: params.baselineValue,
      comparisonValue: params.comparisonValue,
      absoluteDiff: null,
      relativeChangePct: null,
      baselineSamples: params.baselineSamples,
      comparisonSamples: params.comparisonSamples,
    };
  }
  const absoluteDiff = Number((params.comparisonValue - params.baselineValue).toFixed(4));
  const relativeChangePct =
    params.baselineValue !== 0
      ? Number(((absoluteDiff / Math.abs(params.baselineValue)) * 100).toFixed(2))
      : null;

  return {
    metricId: params.metricId,
    metricVersion: params.metricVersion,
    dataMode: params.dataMode,
    status: "available" as const,
    baselineValue: params.baselineValue,
    comparisonValue: params.comparisonValue,
    absoluteDiff,
    relativeChangePct,
    baselineSamples: params.baselineSamples,
    comparisonSamples: params.comparisonSamples,
  };
}

export function groupRidesByIstDate(rides: RideRecordInput[]): Map<string, RideRecordInput[]> {
  const byDay = new Map<string, RideRecordInput[]>();
  for (const r of rides) {
    const dt = r.completedAtUtc ?? r.cancelledAtUtc ?? r.interruptedAtUtc ?? r.assignedAtUtc;
    const key = formatUtcDateInIst(dt);
    const list = byDay.get(key) ?? [];
    list.push(r);
    byDay.set(key, list);
  }
  return byDay;
}

export function splitWindowByIstDay(windowStartUtc: Date, windowEndUtc: Date) {
  const buckets: Array<{ serviceDateIst: string; startUtc: Date; endUtc: Date }> = [];
  let cursor = istDateMidnightToUtc(formatUtcDateInIst(windowStartUtc));
  while (cursor.getTime() < windowEndUtc.getTime()) {
    const next = new Date(cursor.getTime() + 86_400_000);
    const clippedStart = new Date(Math.max(cursor.getTime(), windowStartUtc.getTime()));
    const clippedEnd = new Date(Math.min(next.getTime(), windowEndUtc.getTime()));
    if (clippedEnd.getTime() > clippedStart.getTime()) {
      buckets.push({
        serviceDateIst: formatUtcDateInIst(cursor),
        startUtc: clippedStart,
        endUtc: clippedEnd,
      });
    }
    cursor = next;
  }
  return buckets;
}
