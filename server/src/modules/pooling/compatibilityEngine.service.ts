import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import type { IPoolingScoringWeights } from "../../models/PoolingPolicyVersion.model.js";
import type { IPoolingRouteStop } from "../../models/PoolingProposal.model.js";
import {
  computeGroupFareAllocation,
  computeSoloFareEstimatePaise,
  type FarePolicyParams,
  type GroupFareAllocationResult,
} from "./fareEngine.service.js";
import {
  angleDifferenceDegrees,
  computeBearingDegrees,
  type RoutingProvider,
} from "./routing.service.js";

export interface IntentEvaluationInput {
  intentId: string;
  passengerUserId: string;
  intentVersion: number;
  dataMode: PositioningDataMode;
  pickupStationId: string;
  pickupStationCode: string;
  pickupZoneId: string;
  pickupZoneCode: string;
  pickupLat: number;
  pickupLng: number;
  destinationLat: number;
  destinationLng: number;
  destinationDisplayArea: string;
  partySize: number;
  requestedDepartureUtc: Date;
  departureFlexMinutes: number;
  maxExtraDetourMinutes: number;
  maxExtraDetourMeters: number;
  sharingOptIn: boolean;
  preferredVehicleCategory?: string | null;
}

export interface EvaluatedGroupCandidate {
  intentIds: string[];
  participants: Array<{
    input: IntentEvaluationInput;
    soloDistanceMeters: number;
    soloDurationMinutes: number;
    inVehicleDistanceMeters: number;
    inVehicleDurationMinutes: number;
    additionalDistanceMeters: number;
    additionalDurationMinutes: number;
    pickupDelayMinutes: number;
    pickupStopIndex: number;
    dropOffStopIndex: number;
  }>;
  requiredSeats: number;
  compatibilityScore: number;
  scoreBreakdown: {
    routeOverlapComponent: number;
    detourEfficiencyComponent: number;
    timeAlignmentComponent: number;
    directionAlignmentComponent: number;
    seatUtilizationComponent: number;
  };
  reasonCodes: string[];
  routingProviderId: string;
  routingProvenance: "SIMULATED" | "ESTIMATED";
  routingDisclaimer: string;
  totalDistanceMeters: number;
  totalDurationMinutes: number;
  segmentOccupancyMaxSeats: number;
  stops: IPoolingRouteStop[];
  fareAllocation: GroupFareAllocationResult;
}

export type NoMatchReasonCode =
  | "NO_CANDIDATE_INTENTS"
  | "TIME_WINDOW_MISMATCH"
  | "CAPACITY_LIMIT_EXCEEDED"
  | "DETOUR_LIMIT_EXCEEDED"
  | "DIRECTION_INCOMPATIBLE"
  | "NO_SAVINGS_OVER_SOLO"
  | "ROUTING_UNAVAILABLE"
  | "SCORE_BELOW_THRESHOLD";

export interface MatchingSearchResult {
  bestGroup: EvaluatedGroupCandidate | null;
  rankedGroups: EvaluatedGroupCandidate[];
  noMatchReasons: NoMatchReasonCode[];
  evaluatedCandidatesCount: number;
  evaluatedCombinationsCount: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getDropOffPermutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  if (items.length === 2) return [[items[0], items[1]], [items[1], items[0]]];
  // Cap permutations at 3 items (3! = 6) for bounded O(1) evaluation
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += 1) {
    const rest = items.filter((_, idx) => idx !== i);
    for (const sub of getDropOffPermutations(rest)) {
      result.push([items[i], ...sub]);
    }
  }
  return result;
}

export function evaluateGroupCombination(params: {
  groupInputs: IntentEvaluationInput[];
  routingProvider: RoutingProvider;
  farePolicy: FarePolicyParams & { requireSavingsForRecommendation: boolean };
  scoringWeights: IPoolingScoringWeights;
  minCompatibilityScore: number;
  assumedVehicleCapacity: number;
}): { feasible: EvaluatedGroupCandidate | null; failureReason?: NoMatchReasonCode } {
  const group = params.groupInputs;
  if (group.length < 2) {
    return { feasible: null, failureReason: "NO_CANDIDATE_INTENTS" };
  }

  // Hard constraint 1: distinct users, same mode, same pickup zone, sharing opt-in
  const userIds = new Set(group.map((g) => g.passengerUserId));
  if (userIds.size !== group.length) {
    return { feasible: null, failureReason: "NO_CANDIDATE_INTENTS" };
  }
  const zoneCode = group[0].pickupZoneCode;
  const dataMode = group[0].dataMode;
  if (group.some((g) => !g.sharingOptIn || g.pickupZoneCode !== zoneCode || g.dataMode !== dataMode)) {
    return { feasible: null, failureReason: "NO_CANDIDATE_INTENTS" };
  }

  // Hard constraint 2: party indivisibility & vehicle seat capacity
  const requiredSeats = group.reduce((acc, g) => acc + g.partySize, 0);
  if (requiredSeats > params.assumedVehicleCapacity) {
    return { feasible: null, failureReason: "CAPACITY_LIMIT_EXCEEDED" };
  }

  // Hard constraint 3: mutual departure time overlap
  let minDep = Infinity;
  let maxDep = -Infinity;
  for (const g of group) {
    const t = g.requestedDepartureUtc.getTime();
    if (t < minDep) minDep = t;
    if (t > maxDep) maxDep = t;
  }
  const depSpreadMin = (maxDep - minDep) / 60_000;
  const minFlexMin = Math.min(...group.map((g) => g.departureFlexMinutes));
  if (depSpreadMin > minFlexMin) {
    return { feasible: null, failureReason: "TIME_WINDOW_MISMATCH" };
  }

  // Hard constraint 4: coarse bearing corridor filter (< 95 deg pairwise spread)
  const bearings = group.map((g) =>
    computeBearingDegrees(
      g.pickupLat,
      g.pickupLng,
      g.destinationLat,
      g.destinationLng
    )
  );
  let maxBearingDiff = 0;
  for (let i = 0; i < bearings.length; i += 1) {
    for (let j = i + 1; j < bearings.length; j += 1) {
      const diff = angleDifferenceDegrees(bearings[i], bearings[j]);
      if (diff > maxBearingDiff) maxBearingDiff = diff;
    }
  }
  if (maxBearingDiff > 95) {
    return { feasible: null, failureReason: "DIRECTION_INCOMPATIBLE" };
  }

  // Evaluate solo baselines first using exact same routing & fare policy
  const soloMap = new Map<
    string,
    { distanceMeters: number; durationMinutes: number; totalPaise: number }
  >();
  for (const g of group) {
    const soloRoute = params.routingProvider.estimateSoloRoute(
      { lat: g.pickupLat, lng: g.pickupLng, label: g.pickupZoneCode },
      { lat: g.destinationLat, lng: g.destinationLng, label: g.destinationDisplayArea }
    );
    if (!soloRoute.available || soloRoute.distanceMeters <= 0) {
      return { feasible: null, failureReason: "ROUTING_UNAVAILABLE" };
    }
    const soloFare = computeSoloFareEstimatePaise({
      distanceMeters: soloRoute.distanceMeters,
      durationMinutes: soloRoute.durationMinutes,
      policy: params.farePolicy,
    });
    soloMap.set(g.intentId, {
      distanceMeters: soloRoute.distanceMeters,
      durationMinutes: soloRoute.durationMinutes,
      totalPaise: soloFare.totalPaise,
    });
  }

  // Evaluate bounded drop-off permutations from common station pickup (stopIndex 0)
  const indexedGroup = group.map((g, idx) => ({ g, idx }));
  const permutations = getDropOffPermutations(indexedGroup);
  let bestPermCandidate: EvaluatedGroupCandidate | null = null;
  let lastDetourFail = false;

  for (const perm of permutations) {
    const waypoints = [
      {
        lat: group[0].pickupLat,
        lng: group[0].pickupLng,
        label: `${group[0].pickupStationCode} Bay`,
      },
      ...perm.map((item) => ({
        lat: item.g.destinationLat,
        lng: item.g.destinationLng,
        label: item.g.destinationDisplayArea,
      })),
    ];

    const multiRoute = params.routingProvider.estimateMultiStopRoute(waypoints);
    if (!multiRoute.available || multiRoute.provenance === "UNAVAILABLE") {
      return { feasible: null, failureReason: "ROUTING_UNAVAILABLE" };
    }

    // Build stop metrics and verify per-party detour caps
    let detourOk = true;
    const participantMetrics: EvaluatedGroupCandidate["participants"] = [];
    let worstDetourRatio = 0;

    for (let pos = 0; pos < perm.length; pos += 1) {
      const { g } = perm[pos];
      const dropStopIndex = pos + 1;
      const solo = soloMap.get(g.intentId)!;

      let inVehDist = 0;
      let inVehDur = 0;
      for (let sIdx = 0; sIdx < dropStopIndex; sIdx += 1) {
        inVehDist += multiRoute.segments[sIdx].distanceMeters;
        inVehDur += multiRoute.segments[sIdx].durationMinutes;
      }

      const additionalDist = Math.max(0, inVehDist - solo.distanceMeters);
      const additionalDur = Math.max(0, inVehDur - solo.durationMinutes);
      const pickupDelayMinutes = Math.round(
        (maxDep - g.requestedDepartureUtc.getTime()) / 60_000
      );

      if (
        additionalDist > g.maxExtraDetourMeters ||
        additionalDur > g.maxExtraDetourMinutes
      ) {
        detourOk = false;
        lastDetourFail = true;
        break;
      }

      const distRatio =
        g.maxExtraDetourMeters > 0 ? additionalDist / g.maxExtraDetourMeters : 0;
      const durRatio =
        g.maxExtraDetourMinutes > 0 ? additionalDur / g.maxExtraDetourMinutes : 0;
      worstDetourRatio = Math.max(worstDetourRatio, distRatio, durRatio);

      participantMetrics.push({
        input: g,
        soloDistanceMeters: solo.distanceMeters,
        soloDurationMinutes: solo.durationMinutes,
        inVehicleDistanceMeters: inVehDist,
        inVehicleDurationMinutes: inVehDur,
        additionalDistanceMeters: additionalDist,
        additionalDurationMinutes: additionalDur,
        pickupDelayMinutes: Math.max(0, pickupDelayMinutes),
        pickupStopIndex: 0,
        dropOffStopIndex: dropStopIndex,
      });
    }

    if (!detourOk) continue;

    // Sort back to input index alignment for deterministic FareEngine input
    const fareInputs = participantMetrics
      .map((pm) => {
        const idx = group.findIndex((g) => g.intentId === pm.input.intentId);
        return {
          intentIndex: idx,
          partySize: pm.input.partySize,
          pickupStopIndex: pm.pickupStopIndex,
          dropOffStopIndex: pm.dropOffStopIndex,
          soloComparablePaise: soloMap.get(pm.input.intentId)!.totalPaise,
        };
      })
      .sort((a, b) => a.intentIndex - b.intentIndex);

    const fareAllocation = computeGroupFareAllocation({
      totalRouteDistanceMeters: multiRoute.totalDistanceMeters,
      totalRouteDurationMinutes: multiRoute.totalDurationMinutes,
      segments: multiRoute.segments,
      parties: fareInputs,
      policy: params.farePolicy,
    });

    if (
      params.farePolicy.requireSavingsForRecommendation &&
      fareAllocation.anyPartyMoreExpensiveThanSolo
    ) {
      continue;
    }

    // Build sanitized stop itinerary (no private coordinates exposed)
    let onboard = requiredSeats;
    const stops: IPoolingRouteStop[] = [
      {
        stopIndex: 0,
        action: "pickup",
        displayLabel: `${group[0].pickupStationCode} Shared Bay`,
        distanceFromPrevMeters: 0,
        onboardSeatsAfter: onboard,
        intentRefIndex: 0,
      },
    ];
    for (let pos = 0; pos < perm.length; pos += 1) {
      onboard -= perm[pos].g.partySize;
      stops.push({
        stopIndex: pos + 1,
        action: "drop_off",
        displayLabel: perm[pos].g.destinationDisplayArea,
        distanceFromPrevMeters: multiRoute.segments[pos].distanceMeters,
        onboardSeatsAfter: Math.max(0, onboard),
        intentRefIndex: perm[pos].idx,
      });
    }

    // Compute normalized 0-100 compatibility score
    const sumSoloDist = Array.from(soloMap.values()).reduce(
      (acc, v) => acc + v.distanceMeters,
      0
    );
    const maxSoloDist = Math.max(
      ...Array.from(soloMap.values()).map((v) => v.distanceMeters)
    );
    const distSavedNumerator = Math.max(0, sumSoloDist - multiRoute.totalDistanceMeters);
    const distSavedDenom = Math.max(500, sumSoloDist - maxSoloDist);
    const overlapNorm = Math.min(1, distSavedNumerator / distSavedDenom);
    const detourNorm = Math.max(0, 1 - worstDetourRatio);
    const timeNorm =
      minFlexMin > 0 ? Math.max(0, 1 - depSpreadMin / minFlexMin) : 1;
    const dirNorm = Math.max(0, 1 - maxBearingDiff / 95);
    const seatNorm = Math.min(1, requiredSeats / params.assumedVehicleCapacity);

    const w = params.scoringWeights;
    const routeOverlapComponent = round2(w.routeOverlap * overlapNorm * 100);
    const detourEfficiencyComponent = round2(w.detourEfficiency * detourNorm * 100);
    const timeAlignmentComponent = round2(w.timeAlignment * timeNorm * 100);
    const directionAlignmentComponent = round2(w.directionAlignment * dirNorm * 100);
    const seatUtilizationComponent = round2(w.seatUtilization * seatNorm * 100);

    const compatibilityScore = round2(
      Math.min(
        100,
        routeOverlapComponent +
          detourEfficiencyComponent +
          timeAlignmentComponent +
          directionAlignmentComponent +
          seatUtilizationComponent
      )
    );

    if (compatibilityScore < params.minCompatibilityScore) continue;

    const reasonCodes = [
      "SAME_PICKUP_ZONE",
      dataMode === "SIMULATED" ? "SIMULATED_POOLING_MODE" : "REAL_POOLING_MODE",
      "DIRECTIONAL_ALIGNMENT_OK",
      "WITHIN_DETOUR_LIMITS",
      fareAllocation.anyPartyMoreExpensiveThanSolo
        ? "COST_DISCLOSURE_REQUIRED"
        : "ESTIMATED_SAVINGS_OVER_SOLO",
    ];

    const candidateObj: EvaluatedGroupCandidate = {
      intentIds: group.map((g) => g.intentId),
      participants: participantMetrics.sort((a, b) => {
        const ai = group.findIndex((g) => g.intentId === a.input.intentId);
        const bi = group.findIndex((g) => g.intentId === b.input.intentId);
        return ai - bi;
      }),
      requiredSeats,
      compatibilityScore,
      scoreBreakdown: {
        routeOverlapComponent,
        detourEfficiencyComponent,
        timeAlignmentComponent,
        directionAlignmentComponent,
        seatUtilizationComponent,
      },
      reasonCodes,
      routingProviderId: multiRoute.routingProviderId,
      routingProvenance: multiRoute.provenance === "ESTIMATED" ? "ESTIMATED" : "SIMULATED",
      routingDisclaimer: multiRoute.disclaimer,
      totalDistanceMeters: multiRoute.totalDistanceMeters,
      totalDurationMinutes: multiRoute.totalDurationMinutes,
      segmentOccupancyMaxSeats: requiredSeats,
      stops,
      fareAllocation,
    };

    if (
      !bestPermCandidate ||
      candidateObj.compatibilityScore > bestPermCandidate.compatibilityScore ||
      (candidateObj.compatibilityScore === bestPermCandidate.compatibilityScore &&
        candidateObj.totalDistanceMeters < bestPermCandidate.totalDistanceMeters)
    ) {
      bestPermCandidate = candidateObj;
    }
  }

  if (!bestPermCandidate) {
    return {
      feasible: null,
      failureReason: lastDetourFail
        ? "DETOUR_LIMIT_EXCEEDED"
        : params.farePolicy.requireSavingsForRecommendation
          ? "NO_SAVINGS_OVER_SOLO"
          : "SCORE_BELOW_THRESHOLD",
    };
  }

  return { feasible: bestPermCandidate };
}

export function searchCompatibleGroupsForAnchor(params: {
  anchor: IntentEvaluationInput;
  candidates: IntentEvaluationInput[];
  routingProvider: RoutingProvider;
  farePolicy: FarePolicyParams & { requireSavingsForRecommendation: boolean };
  scoringWeights: IPoolingScoringWeights;
  minCompatibilityScore: number;
  maxGroupParties: number;
  assumedVehicleCapacity: number;
  maxCandidateEvals: number;
}): MatchingSearchResult {
  const boundedCandidates = [...params.candidates]
    .sort((a, b) => {
      const dtA = Math.abs(
        a.requestedDepartureUtc.getTime() - params.anchor.requestedDepartureUtc.getTime()
      );
      const dtB = Math.abs(
        b.requestedDepartureUtc.getTime() - params.anchor.requestedDepartureUtc.getTime()
      );
      if (dtA !== dtB) return dtA - dtB;
      return a.intentId.localeCompare(b.intentId);
    })
    .slice(0, params.maxCandidateEvals);

  if (boundedCandidates.length === 0) {
    return {
      bestGroup: null,
      rankedGroups: [],
      noMatchReasons: ["NO_CANDIDATE_INTENTS"],
      evaluatedCandidatesCount: 0,
      evaluatedCombinationsCount: 0,
    };
  }

  const failureSet = new Set<NoMatchReasonCode>();
  const feasiblePairs: EvaluatedGroupCandidate[] = [];
  let evalCount = 0;

  // Evaluate 2-party groups cleanly
  for (const c of boundedCandidates) {
    evalCount += 1;
    const res = evaluateGroupCombination({
      groupInputs: [params.anchor, c],
      routingProvider: params.routingProvider,
      farePolicy: params.farePolicy,
      scoringWeights: params.scoringWeights,
      minCompatibilityScore: params.minCompatibilityScore,
      assumedVehicleCapacity: params.assumedVehicleCapacity,
    });
    if (res.feasible) {
      feasiblePairs.push(res.feasible);
    } else if (res.failureReason) {
      failureSet.add(res.failureReason);
    }
  }

  const feasibleGroups: EvaluatedGroupCandidate[] = [...feasiblePairs];

  // Optionally evaluate 3-party expansions from compatible pairs cleanly
  if (params.maxGroupParties >= 3 && feasiblePairs.length >= 2) {
    const pairPartnerIds = Array.from(
      new Set(
        feasiblePairs.flatMap((fp) =>
          fp.intentIds.filter((id) => id !== params.anchor.intentId)
        )
      )
    ).slice(0, 6);

    for (let i = 0; i < pairPartnerIds.length; i += 1) {
      for (let j = i + 1; j < pairPartnerIds.length; j += 1) {
        const c1 = boundedCandidates.find((x) => x.intentId === pairPartnerIds[i]);
        const c2 = boundedCandidates.find((x) => x.intentId === pairPartnerIds[j]);
        if (!c1 || !c2) continue;
        if (params.anchor.partySize + c1.partySize + c2.partySize > params.assumedVehicleCapacity) {
          continue;
        }
        evalCount += 1;
        const res3 = evaluateGroupCombination({
          groupInputs: [params.anchor, c1, c2],
          routingProvider: params.routingProvider,
          farePolicy: params.farePolicy,
          scoringWeights: params.scoringWeights,
          minCompatibilityScore: params.minCompatibilityScore,
          assumedVehicleCapacity: params.assumedVehicleCapacity,
        });
        if (res3.feasible) {
          feasibleGroups.push(res3.feasible);
        }
      }
    }
  }

  feasibleGroups.sort((a, b) => {
    if (b.participants.length !== a.participants.length) {
      return b.participants.length - a.participants.length;
    }
    if (b.compatibilityScore !== a.compatibilityScore) {
      return b.compatibilityScore - a.compatibilityScore;
    }
    return a.intentIds.join(",").localeCompare(b.intentIds.join(","));
  });

  const bestGroup = feasibleGroups[0] ?? null;
  return {
    bestGroup,
    rankedGroups: feasibleGroups.slice(0, 5),
    noMatchReasons: bestGroup
      ? []
      : failureSet.size > 0
        ? Array.from(failureSet)
        : ["NO_CANDIDATE_INTENTS"],
    evaluatedCandidatesCount: boundedCandidates.length,
    evaluatedCombinationsCount: evalCount,
  };
}
