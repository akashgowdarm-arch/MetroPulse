import mongoose from "mongoose";
import { CommuteOccurrenceModel, type ICommuteOccurrence } from "../../models/CommuteOccurrence.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { searchCompatibleGroupsForAnchor, type IntentEvaluationInput } from "../pooling/compatibilityEngine.service.js";
import { getOrCreateActiveFarePolicy, getOrCreateActivePoolingPolicy } from "../pooling/poolingPolicy.service.js";
import { getActiveRoutingProvider } from "../pooling/routing.service.js";
import { computeCorridorSupplySnapshots } from "../positioning/supplySnapshot.service.js";

function toSyntheticEvalInput(occ: ICommuteOccurrence, pickupCoords: [number, number]): IntentEvaluationInput {
  return {
    intentId: String(occ._id),
    passengerUserId: String(occ.passengerUserId),
    intentVersion: occ.version,
    dataMode: occ.dataMode,
    pickupStationId: String(occ.stationId),
    pickupStationCode: occ.stationCode,
    pickupZoneId: String(occ.pickupZoneId),
    pickupZoneCode: occ.pickupZoneCode,
    pickupLat: pickupCoords[1],
    pickupLng: pickupCoords[0],
    destinationLat: occ.destinationPoint.coordinates[1],
    destinationLng: occ.destinationPoint.coordinates[0],
    destinationDisplayArea: occ.destinationDisplayArea,
    partySize: occ.partySize,
    requestedDepartureUtc: occ.desiredDepartureUtc,
    departureFlexMinutes: Math.max(
      5,
      Math.round((occ.windowEndUtc.getTime() - occ.windowStartUtc.getTime()) / 120_000)
    ),
    maxExtraDetourMinutes: occ.maxExtraDetourMinutes,
    maxExtraDetourMeters: occ.maxExtraDetourMeters,
    sharingOptIn: occ.ridePreference !== "solo",
    preferredVehicleCategory: occ.preferredVehicleCategory ?? null,
  };
}

export interface RecurringMatchSuggestion {
  suggestionKey: string;
  stationCode: string;
  pickupZoneCode: string;
  localTimeWindow: string;
  compatibleDatesCount: number;
  sampleDates: string[];
  estimatedSharedPaisePerSeat: number | null;
  soloComparablePaise: number | null;
  estimatedSavingsPaise: number | null;
  compatibilityScore: number;
  coarsePeerCorridorSummary: string;
  disclaimer: string;
}

/**
 * Bounded multi-date commute suggestion engine.
 * Evaluates indexed occurrences at the same station/zone & overlapping UTC/local windows using
 * Phase 7 route compatibility & fare engine without exposing peer identity, exact home coordinates,
 * or auto-enrolling passengers / holding seats weeks in advance.
 */
export async function findRecurringScheduleMatchSuggestions(params: {
  passengerUserId: string | mongoose.Types.ObjectId;
  scheduledCommuteId: string;
  nowUtc?: Date;
}): Promise<{
  suggestions: RecurringMatchSuggestion[];
  noMatchReasons: string[];
  evaluatedDates: number;
}> {
  const nowUtc = params.nowUtc ?? new Date();
  const anchorOccurrences = await CommuteOccurrenceModel.find({
    scheduledCommuteId: params.scheduledCommuteId,
    passengerUserId: params.passengerUserId,
    active: true,
    status: { $in: ["planned", "review_available", "consented"] },
    expiresAtUtc: { $gt: nowUtc },
  })
    .sort({ desiredDepartureUtc: 1 })
    .limit(14)
    .exec();

  if (anchorOccurrences.length === 0) {
    return {
      suggestions: [],
      noMatchReasons: ["NO_UPCOMING_OCCURRENCES"],
      evaluatedDates: 0,
    };
  }

  const first = anchorOccurrences[0];
  if (!first.dispatchSupported || first.direction !== "station_to_destination") {
    return {
      suggestions: [],
      noMatchReasons: ["REVERSE_DIRECTION_PLANNING_ONLY"],
      evaluatedDates: anchorOccurrences.length,
    };
  }
  if (first.ridePreference === "solo") {
    return {
      suggestions: [],
      noMatchReasons: ["SOLO_PREFERENCE_SELECTED"],
      evaluatedDates: anchorOccurrences.length,
    };
  }

  const [poolingPolicy, farePolicy, zone] = await Promise.all([
    getOrCreateActivePoolingPolicy(),
    getOrCreateActiveFarePolicy(first.dataMode),
    PickupZoneModel.findById(first.pickupZoneId).lean(),
  ]);
  if (!farePolicy || !zone) {
    return {
      suggestions: [],
      noMatchReasons: ["POLICY_OR_ZONE_UNAVAILABLE"],
      evaluatedDates: anchorOccurrences.length,
    };
  }

  const routingProvider = getActiveRoutingProvider();
  let assumedVehicleCapacity = poolingPolicy.maxVehiclePassengerSeats;
  if (first.dataMode === "REAL") {
    const supply = await computeCorridorSupplySnapshots({
      corridorId: first.corridorId,
      horizonMinutes: 15,
      nowUtc,
      persistSnapshots: false,
    });
    const st = supply.stations.find((s) => s.stationCode === first.stationCode);
    if (!st || st.presentSeats <= 0) {
      return {
        suggestions: [],
        noMatchReasons: ["NO_VERIFIED_REAL_CAPACITY"],
        evaluatedDates: anchorOccurrences.length,
      };
    }
    assumedVehicleCapacity = Math.min(assumedVehicleCapacity, st.presentSeats);
  }

  const dateBuckets = new Map<
    string,
    {
      compatibleDates: string[];
      totalSharedPaise: number;
      totalSoloPaise: number;
      totalScore: number;
      areas: Set<string>;
      zoneCode: string;
    }
  >();
  const noMatchReasonSet = new Set<string>();
  const pickupCoords = zone.location.coordinates as [number, number];

  for (const occ of anchorOccurrences) {
    const flexMs = Math.max(5 * 60_000, occ.windowEndUtc.getTime() - occ.desiredDepartureUtc.getTime());
    const peers = await CommuteOccurrenceModel.find({
      _id: { $ne: occ._id },
      passengerUserId: { $ne: occ.passengerUserId },
      dataMode: occ.dataMode,
      stationCode: occ.stationCode,
      pickupZoneCode: occ.pickupZoneCode,
      direction: "station_to_destination",
      dispatchSupported: true,
      active: true,
      ridePreference: { $in: ["shared", "either"] },
      status: { $in: ["planned", "review_available", "consented"] },
      desiredDepartureUtc: {
        $gte: new Date(occ.desiredDepartureUtc.getTime() - flexMs),
        $lte: new Date(occ.desiredDepartureUtc.getTime() + flexMs),
      },
    })
      .sort({ desiredDepartureUtc: 1, _id: 1 })
      .limit(Math.min(poolingPolicy.maxCandidateSearchLimit, 12))
      .exec();

    if (peers.length === 0) {
      noMatchReasonSet.add("NO_OVERLAPPING_COMMUTERS");
      continue;
    }

    const evalRes = searchCompatibleGroupsForAnchor({
      anchor: toSyntheticEvalInput(occ, pickupCoords),
      candidates: peers.map((p) => toSyntheticEvalInput(p, pickupCoords)),
      routingProvider,
      farePolicy,
      scoringWeights: poolingPolicy.weights,
      minCompatibilityScore: poolingPolicy.minCompatibilityScore,
      maxGroupParties: poolingPolicy.maxGroupParties,
      assumedVehicleCapacity,
      maxCandidateEvals: 12,
    });

    if (!evalRes.bestGroup) {
      for (const r of evalRes.noMatchReasons) noMatchReasonSet.add(r);
      continue;
    }

    const anchorPartIdx = evalRes.bestGroup.participants.findIndex(
      (p) => p.input.intentId === String(occ._id)
    );
    const anchorAlloc =
      evalRes.bestGroup.fareAllocation.participantAllocations.find(
        (a) => a.intentIndex === (anchorPartIdx >= 0 ? anchorPartIdx : 0)
      ) ?? evalRes.bestGroup.fareAllocation.participantAllocations[0];
    const peerAreas = evalRes.bestGroup.participants
      .filter((p) => p.input.intentId !== String(occ._id))
      .map((p) => p.input.destinationDisplayArea);

    const bucketKey = `${occ.stationCode}:${occ.pickupZoneCode}:${occ.localTimeHHMM}`;
    const existingBucket = dateBuckets.get(bucketKey) ?? {
      compatibleDates: [],
      totalSharedPaise: 0,
      totalSoloPaise: 0,
      totalScore: 0,
      areas: new Set<string>(),
      zoneCode: occ.pickupZoneCode,
    };
    existingBucket.compatibleDates.push(occ.localDate);
    existingBucket.totalSharedPaise += anchorAlloc?.perSeatPaise ?? 0;
    existingBucket.totalSoloPaise += anchorAlloc?.soloComparablePaise ?? 0;
    existingBucket.totalScore += evalRes.bestGroup.compatibilityScore;
    peerAreas.forEach((a) => existingBucket.areas.add(a));
    dateBuckets.set(bucketKey, existingBucket);
  }

  const suggestions: RecurringMatchSuggestion[] = Array.from(dateBuckets.entries())
    .map(([key, bucket]) => {
      const count = bucket.compatibleDates.length;
      const avgShared = count > 0 ? Math.round(bucket.totalSharedPaise / count) : null;
      const avgSolo = count > 0 ? Math.round(bucket.totalSoloPaise / count) : null;
      return {
        suggestionKey: key,
        stationCode: first.stationCode,
        pickupZoneCode: bucket.zoneCode,
        localTimeWindow: `${first.localTimeHHMM} IST (+-${first.windowEndUtc.getTime() > first.desiredDepartureUtc.getTime() ? Math.round((first.windowEndUtc.getTime() - first.desiredDepartureUtc.getTime()) / 60_000) : 10}m)`,
        compatibleDatesCount: count,
        sampleDates: bucket.compatibleDates.slice(0, 5),
        estimatedSharedPaisePerSeat: avgShared,
        soloComparablePaise: avgSolo,
        estimatedSavingsPaise:
          avgSolo !== null && avgShared !== null ? Math.max(0, avgSolo - avgShared) : null,
        compatibilityScore: count > 0 ? Math.round((bucket.totalScore / count) * 100) / 100 : 0,
        coarsePeerCorridorSummary:
          Array.from(bucket.areas).slice(0, 2).join(" / ") || "Corridor overlap",
        disclaimer:
          "Candidate planning overlap only — quotes & capacity are recomputed per date and never auto-book or guarantee a seat.",
      };
    })
    .sort((a, b) => b.compatibleDatesCount - a.compatibleDatesCount || b.compatibilityScore - a.compatibilityScore);

  return {
    suggestions,
    noMatchReasons: suggestions.length === 0 ? Array.from(noMatchReasonSet) : [],
    evaluatedDates: anchorOccurrences.length,
  };
}
