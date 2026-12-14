import crypto from "node:crypto";
import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import {
  DisruptionAlternativeModel,
  type IDisruptionAlternativeOption,
} from "../../models/DisruptionAlternative.model.js";
import { DisruptionAssessmentModel } from "../../models/DisruptionAssessment.model.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { haversineDistanceMeters } from "../../services/geospatial.service.js";
import { computeSoloFareEstimatePaise } from "../pooling/fareEngine.service.js";
import { getOrCreateActiveFarePolicy } from "../pooling/poolingPolicy.service.js";
import { getActiveRoutingProvider } from "../pooling/routing.service.js";
import { computeCorridorSupplySnapshots } from "../positioning/supplySnapshot.service.js";
import { evaluateCorridorReachability, loadOrderedCorridorNodes } from "./corridorGraph.service.js";
import {
  assessDisruptionImpact,
  computeActiveDisruptionDigest,
} from "./disruptionAssessment.service.js";
import { getPublishedEffectiveDisruptions } from "./disruptionIngestion.service.js";
import {
  evaluateRealDisruptionGate,
  getOrCreateActiveDisruptionPolicy,
} from "./disruptionPolicy.service.js";

function computeQuoteHash(payload: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex")
    .slice(0, 24);
}

/**
 * Computes bounded (<= 8), deterministic, explainable pickup alternatives during a disruption.
 * Strictly applies hard closures/zone verification exclusions BEFORE scoring and prohibits
 * disruption fare surcharges or fake real-mode readiness.
 */
export async function recommendDisruptionAlternatives(params: {
  passengerUserId?: string | null;
  dataMode?: "SIMULATED" | "REAL";
  stationCode: string;
  pickupZoneCode?: string | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  destinationDisplayArea?: string | null;
  partySize?: number;
  direction?: "station_to_destination" | "destination_to_station";
  atUtc?: Date;
}) {
  const nowUtc = params.atUtc ?? new Date();
  const gate = await evaluateRealDisruptionGate();
  const effectiveMode =
    params.dataMode === "REAL" && gate.allowed ? "REAL" : params.dataMode === "REAL" ? "REAL" : "SIMULATED";

  // Fail closed in REAL mode when operational real disruption gate is locked
  if (params.dataMode === "REAL" && !gate.allowed) {
    const assessmentRes = await assessDisruptionImpact({
      dataMode: "REAL",
      contextType: "station",
      passengerUserId: params.passengerUserId ?? null,
      stationCode: params.stationCode,
      pickupZoneCode: params.pickupZoneCode ?? null,
      direction: params.direction ?? null,
      atUtc: nowUtc,
      persist: true,
    });
    const altCode = `ALT-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    const doc = await DisruptionAlternativeModel.create({
      alternativeCode: altCode,
      assessmentId: assessmentRes.assessment._id,
      assessmentCode: assessmentRes.assessment.assessmentCode,
      disruptionRevisionDigest: assessmentRes.digest,
      dataMode: "REAL",
      isSimulated: false,
      passengerUserId: params.passengerUserId ?? null,
      originStationCode: params.stationCode.toUpperCase(),
      originZoneCode: params.pickupZoneCode?.toUpperCase() ?? null,
      destinationDisplayArea: params.destinationDisplayArea ?? null,
      reviewOnly: true,
      waitEstimateAvailable: false,
      exclusionsApplied: [
        "REAL_OPERATIONAL_GATE_LOCKED: Zero field-verified pickup zones with measured capacity and no approved commercial tariff/routing provider exist.",
      ],
      options: [],
      expiresAtUtc: new Date(nowUtc.getTime() + 10 * 60_000),
      version: 1,
    });
    return {
      alternative: doc,
      assessment: assessmentRes.assessment,
      realOperationalGate: gate,
    };
  }

  const policy = await getOrCreateActiveDisruptionPolicy();
  const assessmentRes = await assessDisruptionImpact({
    dataMode: effectiveMode,
    contextType: "ad_hoc_journey",
    passengerUserId: params.passengerUserId ?? null,
    stationCode: params.stationCode,
    pickupZoneCode: params.pickupZoneCode ?? null,
    direction: params.direction ?? "station_to_destination",
    atUtc: nowUtc,
    persist: true,
  });

  const [publishedDisruptions, nodes, originStationDoc, zones, supplyRes, farePolicy] =
    await Promise.all([
      getPublishedEffectiveDisruptions({
        dataMode: effectiveMode,
        atUtc: nowUtc,
      }),
      loadOrderedCorridorNodes("purple-indiranagar-whitefield"),
      MetroStationModel.findOne({ stationCode: params.stationCode.toUpperCase() }).lean(),
      PickupZoneModel.find({
        reviewStatus: { $nin: ["rejected", "deactivated"] },
        operationalStatus: { $ne: "inactive" },
      }).lean(),
      computeCorridorSupplySnapshots({
        corridorId: "purple-indiranagar-whitefield",
        horizonMinutes: 15,
        nowUtc,
        persistSnapshots: false,
      }).catch(() => null),
      getOrCreateActiveFarePolicy(effectiveMode),
    ]);

  if (!originStationDoc) {
    throw new AppError("Origin station not found.", 404, "STATION_NOT_FOUND");
  }

  const closedStations = new Set<string>();
  const restrictedZones = new Set<string>();
  const segmentImpactStations = new Set<string>();
  for (const d of publishedDisruptions) {
    if (d.incidentType === "station_closed") {
      d.affectedStationCodes.forEach((s) => closedStations.add(s.toUpperCase()));
    }
    if (d.incidentType === "segment_closed" || d.incidentType === "partial_suspension") {
      d.affectedStationCodes.forEach((s) => segmentImpactStations.add(s.toUpperCase()));
    }
    d.restrictedPickupZoneCodes.forEach((z) => restrictedZones.add(z.toUpperCase()));
  }

  const exclusionsApplied: string[] = [];
  if (closedStations.size > 0) {
    exclusionsApplied.push(
      `Excluded closed station(s): ${Array.from(closedStations).join(", ")}`
    );
  }
  if (restrictedZones.size > 0) {
    exclusionsApplied.push(
      `Excluded restricted pickup zone(s): ${Array.from(restrictedZones).join(", ")}`
    );
  }
  if (params.direction === "destination_to_station") {
    exclusionsApplied.push(
      "Reverse direction (destination_to_station) marked planning_only; dispatch confirmation disabled."
    );
  }

  const reach = evaluateCorridorReachability({
    nodes,
    originStationCode: originStationDoc.stationCode,
    closedStationCodes: closedStations,
    closedSegments: publishedDisruptions.flatMap((d) =>
      d.incidentType === "segment_closed" || d.incidentType === "partial_suspension"
        ? d.affectedSegments
        : []
    ),
  });

  const supplyByStation = new Map(
    (supplyRes?.stations ?? []).map((s) => [s.stationCode, s])
  );
  const routingProvider = getActiveRoutingProvider();
  const hasDest =
    typeof params.destinationLat === "number" &&
    typeof params.destinationLng === "number";

  const scoredCandidates: Array<Omit<IDisruptionAlternativeOption, "rank">> = [];
  for (const z of zones) {
    const stCode = z.stationCode.toUpperCase();
    // Hard exclusions BEFORE scoring
    if (closedStations.has(stCode)) continue;
    if (restrictedZones.has(z.zoneCode.toUpperCase())) continue;
    if (effectiveMode === "REAL" && (z.reviewStatus !== "field_verified" || !z.capacity || z.capacity < 1)) {
      continue;
    }

    const stNode = nodes.find((n) => n.stationCode === stCode);
    if (!stNode) continue;

    const origCoords = originStationDoc.location.coordinates;
    const distFromOrig = Math.round(
      haversineDistanceMeters(
        origCoords[1],
        origCoords[0],
        z.location.coordinates[1],
        z.location.coordinates[0]
      )
    );
    if (distFromOrig > 6500) continue;

    let lastMileDistanceMeters: number | null = null;
    let lastMileDistanceBasis: "route_estimate" | "straight_line_fallback" | "unavailable" =
      "unavailable";
    let estimatedTravelMinutes: number | null = null;
    let estimatedFarePaise: number | null = null;
    let fareProvenance = "unavailable_no_destination";

    if (hasDest) {
      const straightLm = Math.round(
        haversineDistanceMeters(
          z.location.coordinates[1],
          z.location.coordinates[0],
          params.destinationLat!,
          params.destinationLng!
        )
      );
      const routed = routingProvider.estimateSoloRoute(
        { lat: z.location.coordinates[1], lng: z.location.coordinates[0], label: z.zoneCode },
        {
          lat: params.destinationLat!,
          lng: params.destinationLng!,
          label: params.destinationDisplayArea ?? "Destination",
        }
      );
      if (routed.available) {
        lastMileDistanceMeters = routed.distanceMeters;
        lastMileDistanceBasis = "route_estimate";
        estimatedTravelMinutes = routed.durationMinutes;
      } else {
        lastMileDistanceMeters = straightLm;
        lastMileDistanceBasis = "straight_line_fallback";
      }

      if (lastMileDistanceMeters !== null && lastMileDistanceBasis === "route_estimate" && farePolicy) {
        // Strictly baseline policy without disruption surcharges
        const soloComputation = computeSoloFareEstimatePaise({
          distanceMeters: lastMileDistanceMeters,
          durationMinutes: estimatedTravelMinutes ?? Math.max(4, Math.round(lastMileDistanceMeters / 333)),
          policy: farePolicy,
        });
        estimatedFarePaise = soloComputation.totalPaise;
        fareProvenance = `${farePolicy.versionTag} (zero_disruption_surcharge)`;
      } else {
        fareProvenance = "unavailable_routing_fallback";
      }
    }

    const supply = supplyByStation.get(stCode);
    const presentVehicles = supply ? supply.presentVehicles : null;
    const adjacentBonus = reach.adjacentUnaffectedCodes.includes(stCode) ? 18 : 0;
    const segmentPenalty = segmentImpactStations.has(stCode) ? -12 : 0;
    const supplyBonus = (presentVehicles ?? 0) * 6;
    const distScore = Math.max(0, 50 - distFromOrig / 120);
    const lmBonus =
      lastMileDistanceMeters !== null ? Math.max(0, 25 - lastMileDistanceMeters / 350) : 0;
    const score = Number((distScore + adjacentBonus + supplyBonus + lmBonus + segmentPenalty).toFixed(2));

    const scoreFactors = [
      `Station separation ${distFromOrig}m (straight_line_fallback)`,
      ...(adjacentBonus > 0 ? ["Adjacent unaffected corridor station"] : []),
      ...(presentVehicles !== null
        ? [`${presentVehicles} fresh simulated eligible vehicle(s) near zone`]
        : ["Supply snapshot unavailable"]),
      ...(estimatedFarePaise !== null
        ? [`Baseline estimate ${estimatedFarePaise}p (${fareProvenance})`]
        : []),
    ];

    const optionType: IDisruptionAlternativeOption["optionType"] =
      params.direction === "destination_to_station"
        ? "planning_only_notice"
        : stCode === originStationDoc.stationCode
          ? "same_station_alternate_zone"
          : "alternative_station_pickup";

    const quoteHash = computeQuoteHash({
      digest: assessmentRes.digest,
      stCode,
      zoneCode: z.zoneCode,
      estimatedFarePaise,
      lastMileDistanceMeters,
      optionType,
    });

    scoredCandidates.push({
      optionType,
      candidateStationCode: stCode,
      candidateStationName: stNode.canonicalName,
      candidateZoneCode: z.zoneCode,
      candidateZoneName: z.name,
      zoneReviewStatus: z.reviewStatus,
      distanceFromOriginalMeters: distFromOrig,
      distanceBasis: "straight_line_fallback",
      lastMileDistanceMeters,
      lastMileDistanceBasis,
      estimatedTravelMinutes,
      estimatedFarePaise,
      fareProvenance,
      supplyCoverageStatus: supply?.coverageStatus ?? "unavailable",
      presentEligibleVehicles: presentVehicles,
      score,
      scoreFactors,
      safetyDisclaimer:
        effectiveMode === "SIMULATED"
          ? `SIMULATED review-only suggestion; zone '${z.zoneCode}' is reviewStatus='${z.reviewStatus}'. No seat guaranteed or driver dispatched.`
          : "Field-verified real zone suggestion; review only.",
      quoteHash,
    });
  }

  const maxOpts = Math.min(policy.maxAlternativesPerQuery, 8);
  const topOptions: IDisruptionAlternativeOption[] = scoredCandidates
    .sort((a, b) => b.score - a.score)
    .slice(0, maxOpts)
    .map((item, idx) => ({
      ...item,
      rank: idx + 1,
    }));

  const doc = await DisruptionAlternativeModel.create({
    alternativeCode: `ALT-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
    assessmentId: assessmentRes.assessment._id,
    assessmentCode: assessmentRes.assessment.assessmentCode,
    disruptionRevisionDigest: assessmentRes.digest,
    dataMode: effectiveMode,
    isSimulated: effectiveMode === "SIMULATED",
    passengerUserId: params.passengerUserId
      ? new mongoose.Types.ObjectId(String(params.passengerUserId))
      : null,
    originStationCode: originStationDoc.stationCode,
    originZoneCode: params.pickupZoneCode?.toUpperCase() ?? null,
    destinationDisplayArea: params.destinationDisplayArea ?? null,
    reviewOnly: true,
    waitEstimateAvailable: false,
    exclusionsApplied,
    options: topOptions,
    expiresAtUtc: new Date(nowUtc.getTime() + 10 * 60_000),
    version: 1,
  });

  return {
    alternative: doc,
    assessment: assessmentRes.assessment,
    realOperationalGate: gate,
  };
}

export async function selectDisruptionAlternativeOption(params: {
  passengerUserId: string;
  alternativeId: string;
  selectedRank: number;
  expectedQuoteHash: string;
  correlationId?: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  if (!mongoose.Types.ObjectId.isValid(params.alternativeId)) {
    throw new AppError("Invalid alternative ID.", 400, "INVALID_ALTERNATIVE_ID");
  }
  const doc = await DisruptionAlternativeModel.findById(params.alternativeId);
  if (!doc) {
    throw new AppError("Alternative recommendation not found.", 404, "ALTERNATIVE_NOT_FOUND");
  }
  if (doc.passengerUserId && String(doc.passengerUserId) !== String(params.passengerUserId)) {
    throw new AppError("Forbidden alternative selection.", 403, "FORBIDDEN_ALTERNATIVE");
  }
  if (doc.expiresAtUtc.getTime() <= nowUtc.getTime()) {
    throw new AppError(
      "Disruption alternative recommendation has expired; recompute alternatives.",
      409,
      "DISRUPTION_ALTERNATIVE_EXPIRED"
    );
  }

  const chosen = doc.options.find((o) => o.rank === params.selectedRank);
  if (!chosen) {
    throw new AppError("Selected alternative rank does not exist.", 400, "INVALID_ALTERNATIVE_RANK");
  }
  if (chosen.optionType === "planning_only_notice") {
    throw new AppError(
      "Reverse direction (destination_to_station) alternatives remain planning-only.",
      422,
      "REVERSE_DIRECTION_DISPATCH_UNSUPPORTED"
    );
  }
  if (chosen.quoteHash !== params.expectedQuoteHash) {
    throw new AppError(
      "Selected alternative quoteHash does not match current recommendation snapshot.",
      409,
      "DISRUPTION_QUOTE_HASH_MISMATCH"
    );
  }

  // Re-verify active disruption digest hasn't shifted since computation
  const currentPublished = await getPublishedEffectiveDisruptions({
    dataMode: doc.dataMode,
    atUtc: nowUtc,
  });
  const liveDigest = computeActiveDisruptionDigest(currentPublished);
  if (liveDigest !== doc.disruptionRevisionDigest) {
    throw new AppError(
      "Published disruptions changed since this alternative was evaluated; re-run assessment before confirming.",
      409,
      "DISRUPTION_ASSESSMENT_STALE"
    );
  }

  // Also ensure chosen station/zone did not just become restricted
  const stillSafe = !currentPublished.some(
    (d) =>
      (d.incidentType === "station_closed" &&
        d.affectedStationCodes.includes(chosen.candidateStationCode)) ||
      d.restrictedPickupZoneCodes.includes(chosen.candidateZoneCode)
  );
  if (!stillSafe) {
    throw new AppError(
      "Chosen alternative pickup zone is now affected by a published disruption.",
      409,
      "ALTERNATIVE_ZONE_IMPACTED"
    );
  }

  const updated = await DisruptionAlternativeModel.findOneAndUpdate(
    { _id: doc._id, version: doc.version },
    {
      $set: {
        selectedRank: chosen.rank,
        selectedAtUtc: nowUtc,
        confirmedQuoteHash: chosen.quoteHash,
      },
      $inc: { version: 1 },
    },
    { new: true }
  );

  if (!updated) {
    throw new AppError("Concurrent selection conflict.", 409, "DISRUPTION_VERSION_CONFLICT");
  }

  await DisruptionAssessmentModel.updateOne(
    { _id: doc.assessmentId },
    { $set: { expiresAtUtc: new Date(nowUtc.getTime() + 15 * 60_000) } }
  );

  await recordAuditLog({
    actorUserId: params.passengerUserId,
    actorRole: "passenger",
    actionType: "DISRUPTION_ALTERNATIVE_SELECTED",
    targetResource: "DisruptionAlternatives",
    targetId: String(updated._id),
    safeMetadata: {
      alternativeCode: updated.alternativeCode,
      selectedRank: chosen.rank,
      candidateStationCode: chosen.candidateStationCode,
      candidateZoneCode: chosen.candidateZoneCode,
      dataMode: updated.dataMode,
      reviewOnly: true,
    },
    correlationId: params.correlationId,
    result: "success",
  });

  return {
    alternative: updated,
    chosenOption: chosen,
    nextStepGuidance:
      "Alternative confirmed for planning review only. Proceed to Pooling or Individual Ride Request with this station and pickup zone to request dispatch.",
  };
}
