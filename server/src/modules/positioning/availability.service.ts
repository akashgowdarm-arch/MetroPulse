import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import {
  DriverAvailabilityModel,
  type IDriverAvailability,
  type PositioningAvailabilityState,
} from "../../models/DriverAvailability.model.js";
import { DriverCurrentLocationModel } from "../../models/DriverCurrentLocation.model.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { PositioningCommitmentModel } from "../../models/PositioningCommitment.model.js";
import { PositioningRecommendationModel } from "../../models/PositioningRecommendation.model.js";
import { VehicleModel } from "../../models/Vehicle.model.js";
import { ZoneAllocationCounterModel } from "../../models/ZoneAllocationCounter.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { emitToOperator, emitToRole, emitToUser } from "../../sockets/index.js";
import { maskIdentifier } from "../../utils/crypto.js";
import {
  evaluateDriverEligibility,
  invalidateDriverPositioningState,
} from "./eligibility.service.js";
import {
  evaluateRealOperationalGate,
  getOrCreateActivePositioningPolicy,
} from "./policy.service.js";
import {
  closeDriverAvailabilityIntervals,
  recordAvailabilityTransitionInterval,
  refreshAvailabilityIntervalExpiry,
} from "../analytics/availabilityTelemetry.service.js";

export interface UpdateAvailabilityInput {
  status?: PositioningAvailabilityState;
  declaredAvailableSeats?: number;
  selectedVehicleId?: string | null;
  preferredStationCodes?: string[];
  preferredZoneCodes?: string[];
  maxDeadheadMeters?: number;
  locationConsentGranted?: boolean;
  expectedVersion?: number;
}

export async function expireStaleDriverStates(nowUtc: Date = new Date()): Promise<{
  expiredAvailabilities: number;
  expiredCommitments: number;
  expiredRecommendations: number;
  expiredLocations: number;
}> {
  const staleCommitments = await PositioningCommitmentModel.find({
    active: true,
    expiresAtUtc: { $lte: nowUtc },
  });

  let expiredCommitments = 0;
  for (const comm of staleCommitments) {
    const flipped = await PositioningCommitmentModel.findOneAndUpdate(
      { _id: comm._id, active: true },
      {
        $set: {
          status: "expired",
          active: false,
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (flipped) {
      expiredCommitments += 1;
      await ZoneAllocationCounterModel.findOneAndUpdate(
        {
          zoneId: flipped.zoneId,
          dataMode: flipped.dataMode,
          activeCount: { $gt: 0 },
        },
        {
          $inc: { activeCount: -1, version: 1 },
          $set: { updatedAtUtc: nowUtc },
        }
      );
      await PositioningRecommendationModel.updateOne(
        { _id: flipped.recommendationId, status: "accepted" },
        { $set: { status: "expired" } }
      );
      await DriverAvailabilityModel.updateOne(
        { driverProfileId: flipped.driverProfileId, status: "repositioning" },
        { $set: { status: "available" }, $inc: { version: 1 } }
      );
      await DriverProfileModel.updateOne(
        { _id: flipped.driverProfileId, availabilityStatus: "en_route" },
        { $set: { availabilityStatus: "available" } }
      );
    }
  }

  const staleAvails = await DriverAvailabilityModel.find({
    status: { $in: ["available", "repositioning", "temporarily_unavailable"] },
    expiresAtUtc: { $lte: nowUtc },
  });

  let expiredAvailabilities = 0;
  for (const av of staleAvails) {
    const flipped = await DriverAvailabilityModel.findOneAndUpdate(
      {
        _id: av._id,
        status: { $in: ["available", "repositioning", "temporarily_unavailable"] },
      },
      {
        $set: {
          status: "offline",
          activeVehicleId: null,
          declaredAvailableSeats: 0,
          expiresAtUtc: null,
          offlineReason: "Heartbeat timeout expired.",
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (flipped) {
      expiredAvailabilities += 1;
      await closeDriverAvailabilityIntervals({
        driverProfileId: flipped.driverProfileId,
        endedAtUtc: flipped.expiresAtUtc ?? nowUtc,
        endReason: "Heartbeat timeout expired.",
      }).catch(() => undefined);
      await DriverProfileModel.updateOne(
        { _id: flipped.driverProfileId },
        { $set: { availabilityStatus: "offline" } }
      );
      await DriverCurrentLocationModel.deleteMany({ driverProfileId: flipped.driverProfileId });
      emitToUser(String(flipped.userId), "availability:updated", {
        status: "offline",
        reason: "heartbeat_expired",
        atUtc: nowUtc.toISOString(),
      });
    }
  }

  const recRes = await PositioningRecommendationModel.updateMany(
    {
      status: "offered",
      expiresAtUtc: { $lte: nowUtc },
    },
    { $set: { status: "expired" } }
  );

  const locRes = await DriverCurrentLocationModel.deleteMany({
    expiresAtUtc: { $lte: nowUtc },
  });

  return {
    expiredAvailabilities,
    expiredCommitments,
    expiredRecommendations: recRes.modifiedCount,
    expiredLocations: locRes.deletedCount,
  };
}

export async function getOrInitDriverAvailability(
  userId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
) {
  await expireStaleDriverStates(nowUtc);
  const policy = await getOrCreateActivePositioningPolicy();
  const gate = await evaluateRealOperationalGate(policy);
  const eligibility = await evaluateDriverEligibility(userId, gate.effectiveMode);

  let availability: IDriverAvailability | null = null;
  if (eligibility.driverProfile) {
    availability = await DriverAvailabilityModel.findOne({
      driverProfileId: eligibility.driverProfile._id,
    });
    if (!availability) {
      try {
        availability = await DriverAvailabilityModel.create({
          driverProfileId: eligibility.driverProfile._id,
          userId: eligibility.driverProfile.userId,
          status: "offline",
          dataMode: gate.effectiveMode,
          declaredAvailableSeats: 0,
          preferredStationCodes: [],
          preferredZoneCodes: [],
          maxDeadheadMeters: policy.maxDeadheadMeters,
          locationConsentGranted: false,
          version: 1,
        });
      } catch (err) {
        if ((err as { code?: number } | null)?.code === 11000) {
          availability = await DriverAvailabilityModel.findOne({
            driverProfileId: eligibility.driverProfile._id,
          });
        } else {
          throw err;
        }
      }
    }
  }

  const [locationDoc, activeCommitment] = eligibility.driverProfile
    ? await Promise.all([
        DriverCurrentLocationModel.findOne({
          driverProfileId: eligibility.driverProfile._id,
          expiresAtUtc: { $gt: nowUtc },
        }).lean(),
        PositioningCommitmentModel.findOne({
          driverProfileId: eligibility.driverProfile._id,
          active: true,
          expiresAtUtc: { $gt: nowUtc },
        }).lean(),
      ])
    : [null, null];

  return {
    gate,
    policy: {
      versionTag: policy.versionTag,
      heartbeatTtlSeconds: policy.heartbeatTtlSeconds,
      locationTtlSeconds: policy.locationTtlSeconds,
      recommendationTtlSeconds: policy.recommendationTtlSeconds,
      commitmentTtlSeconds: policy.commitmentTtlSeconds,
      cooldownSeconds: policy.cooldownSeconds,
      maxDeadheadMeters: policy.maxDeadheadMeters,
    },
    eligibility: {
      eligible: eligibility.eligible,
      blockingReasons: eligibility.blockingReasons,
      advisories: eligibility.advisories,
      checklist: eligibility.checklist,
      driverProfileId: eligibility.driverProfile ? String(eligibility.driverProfile._id) : null,
      activeVehicle: eligibility.activeVehicle
        ? {
            id: String(eligibility.activeVehicle._id),
            registrationNumberMasked: maskIdentifier(
              eligibility.activeVehicle.registrationNumber
            ),
            vehicleCategory: eligibility.activeVehicle.vehicleCategory,
            seatingCapacity: eligibility.activeVehicle.seatingCapacity,
            verificationStatus: eligibility.activeVehicle.verificationStatus,
            operationalStatus: eligibility.activeVehicle.operationalStatus,
            commercialPermitDeclared: Boolean(
              eligibility.activeVehicle.permitInfo?.commercialPermitDeclared
            ),
          }
        : null,
    },
    availability: availability
      ? {
          id: String(availability._id),
          status: availability.status,
          dataMode: availability.dataMode,
          activeVehicleId: availability.activeVehicleId
            ? String(availability.activeVehicleId)
            : null,
          declaredAvailableSeats: availability.declaredAvailableSeats,
          preferredStationCodes: availability.preferredStationCodes,
          preferredZoneCodes: availability.preferredZoneCodes,
          maxDeadheadMeters: availability.maxDeadheadMeters,
          locationConsentGranted: availability.locationConsentGranted,
          onlineSinceUtc: availability.onlineSinceUtc,
          lastHeartbeatUtc: availability.lastHeartbeatUtc,
          expiresAtUtc: availability.expiresAtUtc,
          offlineReason: availability.offlineReason,
          version: availability.version,
        }
      : null,
    locationStatus: locationDoc
      ? {
          hasFreshLocation: true,
          source: locationDoc.source,
          manualStationCode: locationDoc.manualStationCode ?? null,
          accuracyMeters: locationDoc.accuracyMeters ?? null,
          isUncertain: locationDoc.isUncertain,
          qualityReason: locationDoc.qualityReason ?? null,
          capturedAtUtc: locationDoc.capturedAtUtc,
          expiresAtUtc: locationDoc.expiresAtUtc,
        }
      : {
          hasFreshLocation: false,
          source: null,
          manualStationCode: null,
          accuracyMeters: null,
          isUncertain: false,
          qualityReason: null,
          capturedAtUtc: null,
          expiresAtUtc: null,
        },
    activeCommitment: activeCommitment
      ? {
          id: String(activeCommitment._id),
          recommendationId: String(activeCommitment.recommendationId),
          stationCode: activeCommitment.stationCode,
          zoneCode: activeCommitment.zoneCode,
          horizonMinutes: activeCommitment.horizonMinutes,
          status: activeCommitment.status,
          allocatedSeats: activeCommitment.allocatedSeats,
          acceptedAtUtc: activeCommitment.acceptedAtUtc,
          expiresAtUtc: activeCommitment.expiresAtUtc,
          cooldownUntilUtc: activeCommitment.cooldownUntilUtc,
          dataMode: activeCommitment.dataMode,
        }
      : null,
  };
}

export async function updateDriverAvailability(
  userId: string | mongoose.Types.ObjectId,
  input: UpdateAvailabilityInput,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  await expireStaleDriverStates(nowUtc);
  const policy = await getOrCreateActivePositioningPolicy();
  const gate = await evaluateRealOperationalGate(policy);
  await getOrInitDriverAvailability(userId, nowUtc);
  const eligibility = await evaluateDriverEligibility(userId, gate.effectiveMode);

  if (!eligibility.driverProfile) {
    throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
  }

  let availabilityDoc = await DriverAvailabilityModel.findOne({
    driverProfileId: eligibility.driverProfile._id,
  });
  if (!availabilityDoc) {
    availabilityDoc = await DriverAvailabilityModel.create({
      driverProfileId: eligibility.driverProfile._id,
      userId: eligibility.driverProfile.userId,
      status: "offline",
      dataMode: gate.effectiveMode,
      declaredAvailableSeats: 0,
      maxDeadheadMeters: policy.maxDeadheadMeters,
      locationConsentGranted: false,
      version: 1,
    });
  }

  if (
    input.expectedVersion !== undefined &&
    availabilityDoc.version !== input.expectedVersion
  ) {
    throw new AppError(
      "Availability record changed concurrently; reload state and retry.",
      409,
      "VERSION_CONFLICT"
    );
  }

  const targetStatus = input.status ?? availabilityDoc.status;

  if (input.preferredStationCodes !== undefined) {
    const cleanCodes = Array.from(
      new Set(input.preferredStationCodes.map((c) => c.trim().toUpperCase()).filter(Boolean))
    );
    if (cleanCodes.length > 0) {
      const matched = await MetroStationModel.countDocuments({
        stationCode: { $in: cleanCodes },
      });
      if (matched !== cleanCodes.length) {
        throw new AppError(
          "One or more preferredStationCodes do not exist in the metro corridor registry.",
          400,
          "INVALID_STATION_CODE"
        );
      }
    }
    availabilityDoc.preferredStationCodes = cleanCodes;
  }

  if (input.preferredZoneCodes !== undefined) {
    availabilityDoc.preferredZoneCodes = Array.from(
      new Set(input.preferredZoneCodes.map((z) => z.trim().toUpperCase()).filter(Boolean))
    );
  }

  if (input.maxDeadheadMeters !== undefined) {
    availabilityDoc.maxDeadheadMeters = input.maxDeadheadMeters;
  }

  if (input.locationConsentGranted !== undefined) {
    availabilityDoc.locationConsentGranted = input.locationConsentGranted;
    availabilityDoc.locationConsentUpdatedAtUtc = nowUtc;
    if (!input.locationConsentGranted) {
      await DriverCurrentLocationModel.deleteMany({
        driverProfileId: eligibility.driverProfile._id,
      });
    }
  }

  // Going offline always permitted cleanly and releases live state immediately.
  if (targetStatus === "offline") {
    availabilityDoc.version += 1;
    await availabilityDoc.save();
    await invalidateDriverPositioningState({
      userId,
      reason: "Driver switched availability to offline.",
      correlationId,
      actorUserId: String(userId),
      actorRole: "driver",
      revokeLocationConsent: false,
    });
    return getOrInitDriverAvailability(userId, nowUtc);
  }

  // Active online states require full operational eligibility.
  if (!eligibility.eligible || !eligibility.activeVehicle) {
    throw new AppError(
      `Driver is not eligible for positioning activation: ${eligibility.blockingReasons.join(" ")}`,
      403,
      "DRIVER_NOT_ELIGIBLE"
    );
  }

  let selectedVehicle = eligibility.activeVehicle;
  if (input.selectedVehicleId !== undefined && input.selectedVehicleId !== null) {
    if (!mongoose.Types.ObjectId.isValid(input.selectedVehicleId)) {
      throw new AppError("Invalid selectedVehicleId.", 400, "INVALID_VEHICLE_ID");
    }
    const requestedVehicle = await VehicleModel.findOne({
      _id: input.selectedVehicleId,
      $or: [
        { ownerUserId: eligibility.user!._id },
        { assignedDriverId: eligibility.driverProfile._id },
      ],
    });
    if (
      !requestedVehicle ||
      requestedVehicle.verificationStatus !== "approved" ||
      requestedVehicle.operationalStatus !== "active"
    ) {
      throw new AppError(
        "Selected vehicle is not owned/assigned or is not approved and active.",
        403,
        "VEHICLE_NOT_ELIGIBLE"
      );
    }
    selectedVehicle = requestedVehicle;
  }

  if (targetStatus === "repositioning") {
    const activeComm = await PositioningCommitmentModel.findOne({
      driverProfileId: eligibility.driverProfile._id,
      active: true,
      expiresAtUtc: { $gt: nowUtc },
    });
    if (!activeComm) {
      throw new AppError(
        "Cannot set status to repositioning without an accepted positioning recommendation.",
        400,
        "NO_ACTIVE_COMMITMENT"
      );
    }
  }

  const desiredSeats =
    input.declaredAvailableSeats !== undefined
      ? input.declaredAvailableSeats
      : availabilityDoc.declaredAvailableSeats > 0
        ? Math.min(availabilityDoc.declaredAvailableSeats, selectedVehicle.seatingCapacity)
        : selectedVehicle.seatingCapacity;

  if (targetStatus === "available" && desiredSeats < 1) {
    throw new AppError(
      "At least 1 available passenger seat must be declared when online.",
      400,
      "INVALID_SEAT_COUNT"
    );
  }
  if (desiredSeats > selectedVehicle.seatingCapacity) {
    throw new AppError(
      `Declared seats (${desiredSeats}) exceed vehicle seatingCapacity (${selectedVehicle.seatingCapacity}).`,
      400,
      "SEATS_EXCEED_VEHICLE_CAPACITY"
    );
  }

  if (targetStatus === "temporarily_unavailable") {
    // Pause releases any active incoming zone commitment so headroom stays accurate.
    const activeCommitments = await PositioningCommitmentModel.find({
      driverProfileId: eligibility.driverProfile._id,
      active: true,
    });
    for (const comm of activeCommitments) {
      const flipped = await PositioningCommitmentModel.findOneAndUpdate(
        { _id: comm._id, active: true },
        {
          $set: {
            status: "cancelled",
            active: false,
            cancelledAtUtc: nowUtc,
            cancelReason: "Driver switched to temporarily_unavailable.",
          },
          $inc: { version: 1 },
        },
        { new: true }
      );
      if (flipped) {
        await ZoneAllocationCounterModel.findOneAndUpdate(
          { zoneId: flipped.zoneId, dataMode: flipped.dataMode, activeCount: { $gt: 0 } },
          { $inc: { activeCount: -1, version: 1 }, $set: { updatedAtUtc: nowUtc } }
        );
      }
    }
  }

  const filter: Record<string, unknown> = {
    _id: availabilityDoc._id,
  };
  if (input.expectedVersion !== undefined) {
    filter.version = input.expectedVersion;
  }

  const expiresAtUtc = new Date(nowUtc.getTime() + policy.heartbeatTtlSeconds * 1000);
  try {
    const updated = await DriverAvailabilityModel.findOneAndUpdate(
      filter,
      {
        $set: {
          status: targetStatus,
          dataMode: gate.effectiveMode,
          activeVehicleId: selectedVehicle._id,
          declaredAvailableSeats:
            targetStatus === "temporarily_unavailable" ? 0 : desiredSeats,
          preferredStationCodes: availabilityDoc.preferredStationCodes,
          preferredZoneCodes: availabilityDoc.preferredZoneCodes,
          maxDeadheadMeters: availabilityDoc.maxDeadheadMeters,
          locationConsentGranted: availabilityDoc.locationConsentGranted,
          locationConsentUpdatedAtUtc: availabilityDoc.locationConsentUpdatedAtUtc,
          onlineSinceUtc: availabilityDoc.onlineSinceUtc ?? nowUtc,
          lastHeartbeatUtc: nowUtc,
          expiresAtUtc,
          offlineReason: null,
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (!updated) {
      throw new AppError(
        "Availability state changed concurrently; retry request.",
        409,
        "VERSION_CONFLICT"
      );
    }
  } catch (err) {
    if ((err as { code?: number } | null)?.code === 11000) {
      throw new AppError(
        "This vehicle is already active online on another driver session.",
        409,
        "VEHICLE_ALREADY_ACTIVE"
      );
    }
    throw err;
  }

  eligibility.driverProfile.availabilityStatus =
    targetStatus === "repositioning"
      ? "en_route"
      : targetStatus === "available"
        ? "available"
        : "offline";
  eligibility.driverProfile.activeVehicleId = selectedVehicle._id as mongoose.Types.ObjectId;
  await eligibility.driverProfile.save();

  const opId = selectedVehicle.operatorId ?? eligibility.driverProfile.operatorId ?? null;
  await recordAvailabilityTransitionInterval({
    driverProfileId: eligibility.driverProfile._id,
    userId: eligibility.user!._id,
    operatorId: opId,
    vehicleId: selectedVehicle._id as mongoose.Types.ObjectId,
    dataMode: gate.effectiveMode,
    status: targetStatus,
    atUtc: nowUtc,
    expiresAtUtc,
    reason: `Driver switched to ${targetStatus}`,
  }).catch(() => undefined);

  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "driver",
    actionType: "DRIVER_AVAILABILITY_UPDATED",
    targetResource: "DriverAvailability",
    targetId: String(eligibility.driverProfile._id),
    safeMetadata: {
      status: targetStatus,
      dataMode: gate.effectiveMode,
      declaredAvailableSeats: targetStatus === "temporarily_unavailable" ? 0 : desiredSeats,
      locationConsentGranted: availabilityDoc.locationConsentGranted,
    },
    correlationId,
    result: "success",
  });

  emitToUser(String(userId), "availability:updated", {
    status: targetStatus,
    dataMode: gate.effectiveMode,
    atUtc: nowUtc.toISOString(),
  });
  emitToRole("admin", "supply:updated", {
    dataMode: gate.effectiveMode,
    atUtc: nowUtc.toISOString(),
  });
  if (opId) {
    emitToOperator(String(opId), "supply:updated", {
      operatorId: String(opId),
      dataMode: gate.effectiveMode,
      atUtc: nowUtc.toISOString(),
    });
  }

  return getOrInitDriverAvailability(userId, nowUtc);
}

export async function recordAvailabilityHeartbeat(
  userId: string | mongoose.Types.ObjectId,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  await expireStaleDriverStates(nowUtc);
  const policy = await getOrCreateActivePositioningPolicy();
  const gate = await evaluateRealOperationalGate(policy);
  const eligibility = await evaluateDriverEligibility(userId, gate.effectiveMode);

  if (!eligibility.eligible || !eligibility.driverProfile) {
    await invalidateDriverPositioningState({
      userId,
      reason: "Eligibility revoked on availability heartbeat.",
      correlationId,
      actorUserId: String(userId),
      actorRole: "system",
    });
    throw new AppError(
      `Driver is no longer eligible: ${eligibility.blockingReasons.join(" ")}`,
      403,
      "DRIVER_NOT_ELIGIBLE"
    );
  }

  const avail = await DriverAvailabilityModel.findOne({
    driverProfileId: eligibility.driverProfile._id,
  });
  if (!avail || avail.status === "offline") {
    throw new AppError(
      "Driver is currently offline; set status to available before sending heartbeats.",
      400,
      "DRIVER_OFFLINE"
    );
  }

  const expiresAtUtc = new Date(nowUtc.getTime() + policy.heartbeatTtlSeconds * 1000);
  avail.lastHeartbeatUtc = nowUtc;
  avail.expiresAtUtc = expiresAtUtc;
  avail.version += 1;
  await avail.save();

  await refreshAvailabilityIntervalExpiry({
    driverProfileId: avail.driverProfileId,
    expiresAtUtc,
  }).catch(() => undefined);

  return {
    acknowledged: true,
    status: avail.status,
    lastHeartbeatUtc: avail.lastHeartbeatUtc,
    expiresAtUtc: avail.expiresAtUtc,
    heartbeatTtlSeconds: policy.heartbeatTtlSeconds,
  };
}
