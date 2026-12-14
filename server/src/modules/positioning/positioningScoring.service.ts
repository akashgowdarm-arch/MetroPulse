import crypto from "node:crypto";
import type { Types } from "mongoose";
import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import type {
  PickupZoneOperationalStatus,
  PickupZoneReviewStatus,
} from "../../models/PickupZone.model.js";
import type { IPositioningPolicyWeights } from "../../models/PositioningPolicyVersion.model.js";
import type {
  IRecommendationCandidate,
  IWaitEstimate,
} from "../../models/PositioningRecommendation.model.js";
import type { VehicleCategory } from "../../models/Vehicle.model.js";
import { haversineDistanceMeters } from "../../services/geospatial.service.js";
import type { PositioningHorizon, StationSupplyDTO } from "./supplySnapshot.service.js";

export interface ZoneScoringInput {
  _id: string | Types.ObjectId;
  zoneCode: string;
  stationId: string | Types.ObjectId;
  stationCode: string;
  name: string;
  location: { type: "Point"; coordinates: [number, number] };
  vehicleSuitability?: string[];
  capacity?: number | null;
  parkingPermissions?: string | null;
  reviewStatus: PickupZoneReviewStatus;
  operationalStatus: PickupZoneOperationalStatus;
}

export interface ScoringParameters {
  dataMode: PositioningDataMode;
  horizonMinutes: PositioningHorizon;
  driverLat: number;
  driverLng: number;
  vehicleCategory: VehicleCategory;
  preferredStationCodes: string[];
  preferredZoneCodes: string[];
  maxDeadheadMeters: number;
  simulatedZoneDefaultCapacity: number;
  weights: IPositioningPolicyWeights;
  stationsSupply: StationSupplyDTO[];
  zones: ZoneScoringInput[];
  activeZoneCommitments: Map<string, number>; // key: zoneCode -> active commitments
  closedStationCodes?: Set<string>;
  restrictedZoneCodes?: Set<string>;
}

export interface ScoringOutput {
  candidates: IRecommendationCandidate[];
  stayPutRecommended: boolean;
  stayPutReason: string | null;
  waitEstimate: IWaitEstimate;
  excludedReasons: {
    unverifiedOrInactiveZone: number;
    vehicleSuitabilityMismatch: number;
    exceedsDeadheadOrHorizon: number;
    zoneAtCapacity: number;
    disruptedZoneOrStation: number;
  };
  inputSnapshotHash: string;
}

// Conservative urban Bengaluru corridor average speed (20 km/h) used solely for horizon reachability bounds.
const CONSERVATIVE_URBAN_SPEED_MPS = 5.55;

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function buildWaitEstimatePlaceholder(): IWaitEstimate {
  return {
    available: false,
    minMinutes: null,
    maxMinutes: null,
    method: null,
    reason:
      "Observed pickup turnaround wait calibration unavailable prior to Phase 8 ride completion telemetry.",
  };
}

export function isZoneEligibleForMode(
  zone: ZoneScoringInput,
  dataMode: PositioningDataMode,
  simulatedDefaultCap: number
): {
  eligible: boolean;
  effectiveCapacity: number;
  isSimulatedZoneFallback: boolean;
  qualityScore: number;
  reasonIfIneligible?: string;
} {
  if (zone.reviewStatus === "rejected" || zone.reviewStatus === "deactivated") {
    return {
      eligible: false,
      effectiveCapacity: 0,
      isSimulatedZoneFallback: false,
      qualityScore: 0,
      reasonIfIneligible: `zone_status_${zone.reviewStatus}`,
    };
  }
  if (zone.operationalStatus === "inactive") {
    return {
      eligible: false,
      effectiveCapacity: 0,
      isSimulatedZoneFallback: false,
      qualityScore: 0,
      reasonIfIneligible: "zone_operational_inactive",
    };
  }

  const isFieldVerified =
    zone.reviewStatus === "field_verified" &&
    zone.operationalStatus === "active" &&
    typeof zone.capacity === "number" &&
    zone.capacity >= 1 &&
    Boolean(zone.parkingPermissions);

  if (dataMode === "REAL") {
    if (!isFieldVerified) {
      return {
        eligible: false,
        effectiveCapacity: 0,
        isSimulatedZoneFallback: false,
        qualityScore: 0,
        reasonIfIneligible: "real_mode_requires_field_verified_active_zone",
      };
    }
    return {
      eligible: true,
      effectiveCapacity: zone.capacity as number,
      isSimulatedZoneFallback: false,
      qualityScore: 1.0,
    };
  }

  // SIMULATED mode permits non-rejected reviewed/candidate zones with clear fallback labeling.
  if (isFieldVerified) {
    return {
      eligible: true,
      effectiveCapacity: zone.capacity as number,
      isSimulatedZoneFallback: false,
      qualityScore: 1.0,
    };
  }

  const hasExplicitCap = typeof zone.capacity === "number" && zone.capacity >= 1;
  return {
    eligible: true,
    effectiveCapacity: hasExplicitCap ? (zone.capacity as number) : simulatedDefaultCap,
    isSimulatedZoneFallback: true,
    qualityScore: zone.reviewStatus === "reviewed" ? 0.55 : 0.4,
  };
}

export function scoreCandidateZones(params: ScoringParameters): ScoringOutput {
  const stationMap = new Map(params.stationsSupply.map((s) => [s.stationCode, s]));
  const excludedReasons = {
    unverifiedOrInactiveZone: 0,
    vehicleSuitabilityMismatch: 0,
    exceedsDeadheadOrHorizon: 0,
    zoneAtCapacity: 0,
    disruptedZoneOrStation: 0,
  };

  // Max horizon reachability bound capped at maxDeadheadMeters
  const horizonReachMeters = Math.max(
    1800,
    Math.round(params.horizonMinutes * 60 * CONSERVATIVE_URBAN_SPEED_MPS * 1.15)
  );
  const effectiveMaxDistanceMeters = Math.min(params.maxDeadheadMeters, horizonReachMeters);

  const scored: Array<Omit<IRecommendationCandidate, "rank">> = [];

  for (const zone of params.zones) {
    const station = stationMap.get(zone.stationCode);
    if (!station) continue;

    if (
      params.closedStationCodes?.has(zone.stationCode.toUpperCase()) ||
      params.restrictedZoneCodes?.has(zone.zoneCode.toUpperCase())
    ) {
      excludedReasons.disruptedZoneOrStation += 1;
      continue;
    }

    const eligibility = isZoneEligibleForMode(
      zone,
      params.dataMode,
      params.simulatedZoneDefaultCapacity
    );
    if (!eligibility.eligible) {
      excludedReasons.unverifiedOrInactiveZone += 1;
      continue;
    }

    if (
      Array.isArray(zone.vehicleSuitability) &&
      zone.vehicleSuitability.length > 0 &&
      !zone.vehicleSuitability.includes(params.vehicleCategory)
    ) {
      excludedReasons.vehicleSuitabilityMismatch += 1;
      continue;
    }

    const [zLng, zLat] = zone.location.coordinates;
    const straightLineDistanceMeters = haversineDistanceMeters(
      params.driverLat,
      params.driverLng,
      zLat,
      zLng
    );

    if (straightLineDistanceMeters > effectiveMaxDistanceMeters) {
      excludedReasons.exceedsDeadheadOrHorizon += 1;
      continue;
    }

    const activeInZone = params.activeZoneCommitments.get(zone.zoneCode) ?? 0;
    const zoneHeadroomRemaining = Math.max(0, eligibility.effectiveCapacity - activeInZone);
    if (zoneHeadroomRemaining <= 0) {
      excludedReasons.zoneAtCapacity += 1;
      continue;
    }

    const demandGap = station.demandGapRequests;
    const normGap =
      demandGap !== null && Number.isFinite(demandGap)
        ? Math.max(-0.5, Math.min(1, demandGap / 8))
        : 0;
    const headroomRatio = zoneHeadroomRemaining / eligibility.effectiveCapacity;
    const travelRatio =
      effectiveMaxDistanceMeters > 0
        ? Math.min(1, straightLineDistanceMeters / effectiveMaxDistanceMeters)
        : 0;

    const demandGapComponent = round4(params.weights.demandGap * normGap);
    const zoneQualityComponent = round4(params.weights.zoneQuality * eligibility.qualityScore);
    const headroomComponent = round4(params.weights.capacityHeadroom * headroomRatio);
    const travelPenaltyComponent = round4(params.weights.travelPenalty * travelRatio);

    const preferredBonus =
      params.preferredStationCodes.includes(station.stationCode) ||
      params.preferredZoneCodes.includes(zone.zoneCode)
        ? 0.05
        : 0;

    const totalScore = round4(
      demandGapComponent +
        zoneQualityComponent +
        headroomComponent -
        travelPenaltyComponent +
        preferredBonus
    );

    const reasonCodes: string[] = [];
    if (params.dataMode === "SIMULATED") {
      reasonCodes.push("SIMULATED_MODE");
    }
    if (eligibility.isSimulatedZoneFallback) {
      reasonCodes.push("SIMULATED_CANDIDATE_ZONE_FALLBACK");
    } else {
      reasonCodes.push("FIELD_VERIFIED_ACTIVE_ZONE");
    }
    if (demandGap !== null && demandGap > 1) {
      reasonCodes.push("POSITIVE_DEMAND_GAP");
    } else if (demandGap === null) {
      reasonCodes.push("DEMAND_OR_SERVICE_RATE_UNVALIDATED");
    } else {
      reasonCodes.push("ADEQUATE_STATION_SUPPLY");
    }
    if (straightLineDistanceMeters <= 1200) {
      reasonCodes.push("NEAR_STRAIGHT_LINE_DISTANCE");
    }
    if (headroomRatio >= 0.5) {
      reasonCodes.push("ZONE_HEADROOM_AVAILABLE");
    }

    scored.push({
      stationId: station.stationId as unknown as Types.ObjectId,
      stationCode: station.stationCode,
      stationName: station.stationName,
      zoneId: zone._id as unknown as Types.ObjectId,
      zoneCode: zone.zoneCode,
      zoneName: zone.name,
      zoneReviewStatus: zone.reviewStatus,
      zoneOperationalStatus: zone.operationalStatus,
      zoneCapacity: zone.capacity ?? null,
      effectiveCapacity: eligibility.effectiveCapacity,
      isSimulatedZoneFallback: eligibility.isSimulatedZoneFallback,
      score: totalScore,
      scoreBreakdown: {
        demandGapComponent,
        zoneQualityComponent,
        headroomComponent,
        travelPenaltyComponent,
      },
      reasonCodes,
      straightLineDistanceMeters,
      distanceType: "straight_line_geodesic",
      estimatedTravelSpeedNote:
        "Straight-line geodesic estimate only (no live road routing)",
      demandRequests: station.comparableDemandRequests,
      demandCategory: station.demandCategory,
      estimatedServiceCapacity: station.estimatedRequestServingCapacity,
      demandGapRequests: station.demandGapRequests,
      presentVehicles: station.presentVehicles,
      incomingCommittedVehicles: station.incomingCommittedVehicles,
      zoneHeadroomRemaining,
    });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.straightLineDistanceMeters - b.straightLineDistanceMeters;
  });

  const topCandidates: IRecommendationCandidate[] = scored.slice(0, 5).map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));

  // Determine whether stay-put is preferable to avoid unnecessary deadheading.
  let stayPutRecommended = false;
  let stayPutReason: string | null = null;

  if (topCandidates.length === 0) {
    stayPutRecommended = true;
    stayPutReason =
      params.dataMode === "REAL" && excludedReasons.unverifiedOrInactiveZone > 0
        ? "No field-verified active pickup zones with confirmed capacity and legal permission exist within range."
        : "No eligible pickup zones with remaining headroom exist within range and horizon limits.";
  } else {
    const best = topCandidates[0];
    const hasPositiveGap = best.demandGapRequests !== null && best.demandGapRequests > 0.5;
    if (!hasPositiveGap) {
      stayPutRecommended = true;
      stayPutReason =
        best.demandGapRequests === null
          ? "Forecast demand or request-serving rate is unavailable; staying put avoids ungrounded repositioning."
          : "Nearby stations currently show balanced or surplus supply relative to forecasted demand; staying put avoids unnecessary deadhead travel.";
    } else {
      const localZone = topCandidates.find((c) => c.straightLineDistanceMeters <= 700);
      if (
        localZone &&
        localZone.zoneCode !== best.zoneCode &&
        best.score - localZone.score < params.weights.stayPutBias
      ) {
        stayPutRecommended = true;
        stayPutReason = `Nearby zone ${localZone.zoneCode} (${localZone.straightLineDistanceMeters}m away) has comparable demand-supply utility; staying put avoids ${best.straightLineDistanceMeters}m deadheading.`;
      }
    }
  }

  const hashPayload = JSON.stringify({
    dataMode: params.dataMode,
    horizonMinutes: params.horizonMinutes,
    driverLat: Math.round(params.driverLat * 1000) / 1000,
    driverLng: Math.round(params.driverLng * 1000) / 1000,
    topZoneCodes: topCandidates.map((c) => c.zoneCode),
    gaps: topCandidates.map((c) => c.demandGapRequests),
  });
  const inputSnapshotHash = crypto.createHash("sha256").update(hashPayload).digest("hex");

  return {
    candidates: topCandidates,
    stayPutRecommended,
    stayPutReason,
    waitEstimate: buildWaitEstimatePlaceholder(),
    excludedReasons,
    inputSnapshotHash,
  };
}
