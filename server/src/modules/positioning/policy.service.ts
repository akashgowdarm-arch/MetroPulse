import { env } from "../../config/env.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import {
  PositioningPolicyVersionModel,
  type IPositioningPolicyVersion,
} from "../../models/PositioningPolicyVersion.model.js";
import { StationDemandObservationModel } from "../../models/StationDemandObservation.model.js";
import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import { getAllowedMlMode } from "../forecast/forecast.service.js";

export interface RealOperationalGateStatus {
  realOperationalEnabled: boolean;
  effectiveMode: PositioningDataMode;
  envFlagEnabled: boolean;
  policyFlagEnabled: boolean;
  mlMode: PositioningDataMode;
  realObservationsCount: number;
  fieldVerifiedActiveZonesCount: number;
  serviceRateValidatedForReal: boolean;
  blockingReasons: string[];
}

export const DEFAULT_POLICY_TAG = "pos-policy-v1.0";

export async function getOrCreateActivePositioningPolicy(): Promise<IPositioningPolicyVersion> {
  const existing = await PositioningPolicyVersionModel.findOne({ status: "active" }).sort({
    updatedAt: -1,
  });
  if (existing) {
    return existing;
  }

  try {
    return await PositioningPolicyVersionModel.create({
      versionTag: DEFAULT_POLICY_TAG,
      status: "active",
      allowRealOperationalPositioning: false,
      weights: {
        demandGap: 0.45,
        zoneQuality: 0.2,
        capacityHeadroom: 0.2,
        travelPenalty: 0.15,
        stayPutBias: 0.08,
      },
      heartbeatTtlSeconds: env.POSITIONING_HEARTBEAT_TTL_SECONDS,
      locationTtlSeconds: env.POSITIONING_LOCATION_TTL_SECONDS,
      recommendationTtlSeconds: env.POSITIONING_RECOMMENDATION_TTL_SECONDS,
      commitmentTtlSeconds: env.POSITIONING_COMMITMENT_TTL_SECONDS,
      cooldownSeconds: env.POSITIONING_COOLDOWN_SECONDS,
      maxDeadheadMeters: env.POSITIONING_MAX_DEADHEAD_METERS,
      stationCaptureRadiusMeters: 1500,
      assumedRequestsServedPerVehicle15m: 2.5,
      validatedForRealOperations: false,
      simulatedZoneDefaultCapacity: 6,
      maxZoneShareRatio: 0.5,
      updateReason: "Initial Phase 6 baseline positioning policy (real activation disabled by default).",
    });
  } catch (err) {
    const code = (err as { code?: number } | null)?.code;
    if (code === 11000) {
      const raced = await PositioningPolicyVersionModel.findOne({ status: "active" }).sort({
        updatedAt: -1,
      });
      if (raced) return raced;
    }
    throw err;
  }
}

export async function evaluateRealOperationalGate(
  policyArg?: IPositioningPolicyVersion
): Promise<RealOperationalGateStatus> {
  const policy = policyArg ?? (await getOrCreateActivePositioningPolicy());
  const mlMode = getAllowedMlMode();
  const [realObservationsCount, fieldVerifiedActiveZonesCount] = await Promise.all([
    StationDemandObservationModel.countDocuments({
      dataMode: { $in: ["LIVE", "HISTORICAL"] },
      observationStatus: { $in: ["finalized", "revised"] },
      actualRideRequestsCount: { $ne: null },
    }),
    PickupZoneModel.countDocuments({
      reviewStatus: "field_verified",
      operationalStatus: "active",
      capacity: { $gte: 1 },
      parkingPermissions: { $nin: [null, ""] },
    }),
  ]);

  const blockingReasons: string[] = [];
  if (!env.POSITIONING_ALLOW_REAL_OPERATIONAL) {
    blockingReasons.push(
      "Environment lock POSITIONING_ALLOW_REAL_OPERATIONAL is false."
    );
  }
  if (!policy.allowRealOperationalPositioning) {
    blockingReasons.push(
      "Active positioning policy keeps allowRealOperationalPositioning disabled."
    );
  }
  if (mlMode !== "REAL") {
    blockingReasons.push(
      "Demand forecasting runtime is in SIMULATION mode (ML_ALLOWED_DATA_MODE !== real)."
    );
  }
  if (realObservationsCount <= 0) {
    blockingReasons.push(
      "No active REAL corridor StationDemandObservations exist."
    );
  }
  if (fieldVerifiedActiveZonesCount <= 0) {
    blockingReasons.push(
      "No field-verified active PickupZones with verified capacity and legal parking permission exist."
    );
  }
  if (!policy.validatedForRealOperations || policy.assumedRequestsServedPerVehicle15m === null) {
    blockingReasons.push(
      "Request-serving capacity conversion rate is not field-validated for real operations."
    );
  }

  const realOperationalEnabled = blockingReasons.length === 0;
  return {
    realOperationalEnabled,
    effectiveMode: realOperationalEnabled ? "REAL" : "SIMULATED",
    envFlagEnabled: env.POSITIONING_ALLOW_REAL_OPERATIONAL,
    policyFlagEnabled: policy.allowRealOperationalPositioning,
    mlMode,
    realObservationsCount,
    fieldVerifiedActiveZonesCount,
    serviceRateValidatedForReal:
      policy.validatedForRealOperations &&
      policy.assumedRequestsServedPerVehicle15m !== null,
    blockingReasons,
  };
}
