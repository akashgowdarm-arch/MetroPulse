import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import { CommutePolicyVersionModel, type ICommutePolicyVersion } from "../../models/CommutePolicyVersion.model.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { evaluateRealRideGate } from "../rides/ridePolicy.service.js";
import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import type { CommuteDirection } from "../../models/ScheduledCommute.model.js";

export interface RealCommuteGateEvaluation {
  effectiveMode: PositioningDataMode;
  realOperationalEnabled: boolean;
  blockingReasons: string[];
}

export async function getOrCreateActiveCommutePolicy(
  dataMode: PositioningDataMode = "SIMULATED"
): Promise<ICommutePolicyVersion> {
  const existing = await CommutePolicyVersionModel.findOne({ dataMode, status: "active" });
  if (existing) return existing;

  const created = await CommutePolicyVersionModel.findOneAndUpdate(
    { dataMode, status: "active" },
    {
      $setOnInsert: {
        versionTag: dataMode === "REAL" ? "commute-policy-real-v1.0" : "commute-policy-sim-v1.0",
        dataMode,
        status: "active",
        allowRealOperationalCommutes: false,
        defaultHorizonDays: env.COMMUTE_HORIZON_DAYS,
        maxHorizonDays: 30,
        maxTemplateValidityDays: env.COMMUTE_TEMPLATE_MAX_DAYS,
        matchingLeadMinutes: env.COMMUTE_MATCHING_LEAD_MINUTES,
        dispatchLeadMinutes: env.COMMUTE_DISPATCH_LEAD_MINUTES,
        occurrenceReviewTtlMinutes: 30,
        reminderLeadMinutes: 60,
        maxWorkerRetries: 3,
        workerBatchSize: env.COMMUTE_WORKER_BATCH_SIZE,
        workerLeaseSeconds: env.COMMUTE_WORKER_LEASE_SECONDS,
        reverseDirectionMode: "planning_only",
        supportedTimezones: ["Asia/Kolkata"],
        updateReason: "Default Phase 9 recurring commute policy",
      },
    },
    { new: true, upsert: true }
  );
  return created!;
}

export async function evaluateRealCommuteGate(
  policyArg?: ICommutePolicyVersion
): Promise<RealCommuteGateEvaluation> {
  const [policy, upstreamRideGate, verifiedZoneCount] = await Promise.all([
    policyArg ? Promise.resolve(policyArg) : getOrCreateActiveCommutePolicy("SIMULATED"),
    evaluateRealRideGate(),
    PickupZoneModel.countDocuments({
      reviewStatus: "field_verified",
      operationalStatus: "active",
      capacity: { $gte: 1 },
    }),
  ]);

  const blockingReasons = [...upstreamRideGate.blockingReasons];

  if (!env.COMMUTES_ALLOW_REAL_OPERATIONAL) {
    blockingReasons.push("COMMUTES_ALLOW_REAL_OPERATIONAL environment flag is false.");
  }
  if (!policy.allowRealOperationalCommutes) {
    blockingReasons.push("CommutePolicyVersion.allowRealOperationalCommutes is false.");
  }
  if (verifiedZoneCount < 1 && !blockingReasons.some((b) => b.includes("field-verified"))) {
    blockingReasons.push("No field-verified PickupZones exist in the corridor.");
  }

  const deduped = Array.from(new Set(blockingReasons));
  const realOperationalEnabled =
    env.COMMUTES_ALLOW_REAL_OPERATIONAL &&
    Boolean(policy.allowRealOperationalCommutes) &&
    upstreamRideGate.realOperationalEnabled &&
    verifiedZoneCount > 0 &&
    deduped.length === 0;

  return {
    effectiveMode: realOperationalEnabled ? "REAL" : "SIMULATED",
    realOperationalEnabled,
    blockingReasons: deduped,
  };
}

export function isDirectionDispatchSupported(
  direction: CommuteDirection,
  policy: ICommutePolicyVersion
): boolean {
  if (direction === "station_to_destination") return true;
  return policy.reverseDirectionMode === "full_dispatch";
}

export async function validateActiveStationAndZoneForCommute(params: {
  stationCode: string;
  pickupZoneCode: string;
  dataMode: PositioningDataMode;
}) {
  const [station, zone] = await Promise.all([
    MetroStationModel.findOne({
      stationCode: params.stationCode.trim().toUpperCase(),
      operationalStatus: { $in: ["operational", "partial"] },
    }).lean(),
    PickupZoneModel.findOne({
      zoneCode: params.pickupZoneCode.trim().toUpperCase(),
      reviewStatus: { $nin: ["rejected", "deactivated"] },
      operationalStatus: { $ne: "inactive" },
    }).lean(),
  ]);
  if (!station) {
    throw new AppError("Active corridor metro station not found.", 404, "STATION_NOT_FOUND");
  }
  if (!zone || zone.stationCode !== station.stationCode) {
    throw new AppError(
      "Pickup zone does not belong to the selected corridor metro station.",
      404,
      "ZONE_NOT_FOUND"
    );
  }
  if (
    params.dataMode === "REAL" &&
    (zone.reviewStatus !== "field_verified" ||
      zone.operationalStatus !== "active" ||
      !zone.capacity ||
      zone.capacity < 1)
  ) {
    throw new AppError(
      "Selected pickup zone is not field-verified for REAL scheduled commutes.",
      409,
      "REAL_ZONE_INELIGIBLE"
    );
  }
  return { station, zone };
}
