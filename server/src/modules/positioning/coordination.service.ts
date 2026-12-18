import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import { DriverAvailabilityModel } from "../../models/DriverAvailability.model.js";
import { DriverCurrentLocationModel } from "../../models/DriverCurrentLocation.model.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { RideModel } from "../../models/Ride.model.js";
import { PositioningCommitmentModel } from "../../models/PositioningCommitment.model.js";
import {
  PositioningPolicyVersionModel,
  type IPositioningPolicyWeights,
} from "../../models/PositioningPolicyVersion.model.js";
import { PositioningRecommendationModel } from "../../models/PositioningRecommendation.model.js";
import { StationDemandObservationModel } from "../../models/StationDemandObservation.model.js";
import { StationSupplySnapshotModel } from "../../models/StationSupplySnapshot.model.js";
import { VehicleModel } from "../../models/Vehicle.model.js";
import { ZoneAllocationCounterModel } from "../../models/ZoneAllocationCounter.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { haversineDistanceMeters } from "../../services/geospatial.service.js";
import { emitToOperator, emitToRole, emitToUser } from "../../sockets/index.js";
import {
  expireStaleDriverStates,
  getOrInitDriverAvailability,
} from "./availability.service.js";
import { evaluateDriverEligibility } from "./eligibility.service.js";
import {
  evaluateRealOperationalGate,
  getOrCreateActivePositioningPolicy,
} from "./policy.service.js";
import {
  isZoneEligibleForMode,
  scoreCandidateZones,
} from "./positioningScoring.service.js";
import {
  computeCorridorSupplySnapshots,
  type PositioningHorizon,
} from "./supplySnapshot.service.js";
import { getActiveDisruptionBlockingSets } from "../disruptions/disruptionPropagation.service.js";

async function reconcileExpiredZoneCommitments(
  zoneId: mongoose.Types.ObjectId,
  dataMode: "SIMULATED" | "REAL",
  nowUtc: Date
): Promise<void> {
  const expiredForZone = await PositioningCommitmentModel.find({
    zoneId,
    dataMode,
    active: true,
    expiresAtUtc: { $lte: nowUtc },
  });
  for (const comm of expiredForZone) {
    const flipped = await PositioningCommitmentModel.findOneAndUpdate(
      { _id: comm._id, active: true },
      { $set: { status: "expired", active: false }, $inc: { version: 1 } },
      { new: true }
    );
    if (flipped) {
      await ZoneAllocationCounterModel.findOneAndUpdate(
        { zoneId: flipped.zoneId, dataMode: flipped.dataMode, activeCount: { $gt: 0 } },
        { $inc: { activeCount: -1, version: 1 }, $set: { updatedAtUtc: nowUtc } }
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
}

export async function getDriverPositioningStatus(
  userId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
) {
  const base = await getOrInitDriverAvailability(userId, nowUtc);
  const driverProfileId = base.eligibility.driverProfileId;

  const [latestRecommendation, latestCooldownComm] = driverProfileId
    ? await Promise.all([
        PositioningRecommendationModel.findOne({
          driverProfileId,
          status: { $in: ["offered", "accepted"] },
          expiresAtUtc: { $gt: nowUtc },
        })
          .sort({ createdAt: -1 })
          .lean(),
        PositioningCommitmentModel.findOne({
          driverProfileId,
          cooldownUntilUtc: { $gt: nowUtc },
        })
          .sort({ cooldownUntilUtc: -1 })
          .lean(),
      ])
    : [null, null];

  return {
    ...base,
    cooldownUntilUtc: latestCooldownComm ? latestCooldownComm.cooldownUntilUtc : null,
    latestRecommendation,
  };
}

export async function generateDriverRecommendations(
  userId: string | mongoose.Types.ObjectId,
  options: { horizonMinutes?: PositioningHorizon; corridorId?: string } = {},
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  await expireStaleDriverStates(nowUtc);
  const policy = await getOrCreateActivePositioningPolicy();
  const gate = await evaluateRealOperationalGate(policy);
  const dataMode = gate.effectiveMode;

  if (gate.mlMode === "REAL" && !gate.realOperationalEnabled) {
    throw new AppError(
      `Real operational positioning is locked: ${gate.blockingReasons.join(" ")}`,
      409,
      "REAL_POSITIONING_LOCKED"
    );
  }

  const eligibility = await evaluateDriverEligibility(userId, dataMode);
  if (!eligibility.eligible || !eligibility.driverProfile || !eligibility.activeVehicle) {
    throw new AppError(
      `Driver is not eligible for positioning recommendations: ${eligibility.blockingReasons.join(" ")}`,
      403,
      "DRIVER_NOT_ELIGIBLE"
    );
  }

  const avail = await DriverAvailabilityModel.findOne({
    driverProfileId: eligibility.driverProfile._id,
  });
  if (!avail || avail.status === "offline" || avail.status === "temporarily_unavailable") {
    throw new AppError(
      "Go online (status='available') before requesting positioning recommendations.",
      400,
      "DRIVER_NOT_AVAILABLE"
    );
  }
  if (!avail.expiresAtUtc || avail.expiresAtUtc.getTime() <= nowUtc.getTime()) {
    throw new AppError(
      "Availability heartbeat has expired; refresh availability first.",
      400,
      "AVAILABILITY_EXPIRED"
    );
  }

  const activeComm = await PositioningCommitmentModel.findOne({
    driverProfileId: eligibility.driverProfile._id,
    active: true,
    expiresAtUtc: { $gt: nowUtc },
  });
  if (activeComm) {
    throw new AppError(
      `You already have an active commitment to ${activeComm.zoneCode} (${activeComm.stationCode}). Complete arrival or cancel it first.`,
      409,
      "ACTIVE_COMMITMENT_EXISTS"
    );
  }

  const activeRide = await RideModel.exists({
    driverProfileId: eligibility.driverProfile._id,
    active: true,
  });
  if (activeRide) {
    throw new AppError(
      "Cannot generate positioning recommendations while assigned to an active Phase 8 ride.",
      409,
      "DRIVER_ON_ACTIVE_RIDE"
    );
  }

  const activeCooldown = await PositioningCommitmentModel.findOne({
    driverProfileId: eligibility.driverProfile._id,
    cooldownUntilUtc: { $gt: nowUtc },
  }).sort({ cooldownUntilUtc: -1 });
  if (activeCooldown) {
    const remainingSec = Math.ceil(
      (activeCooldown.cooldownUntilUtc.getTime() - nowUtc.getTime()) / 1000
    );
    throw new AppError(
      `Anti-churn cooldown is active for another ${remainingSec}s to prevent unnecessary deadheading.`,
      429,
      "COOLDOWN_ACTIVE"
    );
  }

  const locDoc = avail.locationConsentGranted
    ? await DriverCurrentLocationModel.findOne({
        driverProfileId: eligibility.driverProfile._id,
        expiresAtUtc: { $gt: nowUtc },
      })
    : null;

  if (!locDoc) {
    throw new AppError(
      "A fresh consented location or manual station fallback is required before generating positioning recommendations.",
      400,
      "LOCATION_REQUIRED"
    );
  }
  if (locDoc.isUncertain) {
    throw new AppError(
      `Current location is flagged uncertain (${locDoc.qualityReason ?? "low accuracy"}). Submit an accurate GPS fix or manual station fallback.`,
      422,
      "LOCATION_UNCERTAIN"
    );
  }

  const horizonMinutes: PositioningHorizon = options.horizonMinutes ?? 15;
  const corridorSupply = await computeCorridorSupplySnapshots({
    corridorId: options.corridorId ?? "purple-indiranagar-whitefield",
    horizonMinutes,
    nowUtc,
    persistSnapshots: true,
  });

  const [zones, zoneCounters, disruptionSets] = await Promise.all([
    PickupZoneModel.find({ reviewStatus: { $ne: "rejected" } }).lean(),
    ZoneAllocationCounterModel.find({ dataMode }).lean(),
    getActiveDisruptionBlockingSets({
      dataMode,
      corridorId: options.corridorId ?? "purple-indiranagar-whitefield",
      atUtc: nowUtc,
    }),
  ]);

  const activeZoneCommitments = new Map<string, number>();
  for (const s of corridorSupply.stations) {
    for (const [zCode, cnt] of Object.entries(s.zoneSummary.activeCommitmentsByZone)) {
      activeZoneCommitments.set(zCode, cnt);
    }
  }
  for (const c of zoneCounters) {
    const existing = activeZoneCommitments.get(c.zoneCode) ?? 0;
    activeZoneCommitments.set(c.zoneCode, Math.max(existing, c.activeCount));
  }

  const [driverLng, driverLat] = locDoc.location.coordinates;
  const scoring = scoreCandidateZones({
    dataMode,
    horizonMinutes,
    driverLat,
    driverLng,
    vehicleCategory: eligibility.activeVehicle.vehicleCategory,
    preferredStationCodes: avail.preferredStationCodes,
    preferredZoneCodes: avail.preferredZoneCodes,
    maxDeadheadMeters: Math.min(avail.maxDeadheadMeters, policy.maxDeadheadMeters),
    simulatedZoneDefaultCapacity: policy.simulatedZoneDefaultCapacity,
    weights: policy.weights,
    stationsSupply: corridorSupply.stations,
    zones,
    activeZoneCommitments,
    closedStationCodes: disruptionSets.closedStationCodes,
    restrictedZoneCodes: disruptionSets.restrictedZoneCodes,
  });

  await PositioningRecommendationModel.updateMany(
    {
      driverProfileId: eligibility.driverProfile._id,
      status: "offered",
    },
    { $set: { status: "superseded" } }
  );

  const expiresAtUtc = new Date(nowUtc.getTime() + policy.recommendationTtlSeconds * 1000);
  const rec = await PositioningRecommendationModel.create({
    driverProfileId: eligibility.driverProfile._id,
    userId: eligibility.driverProfile.userId,
    dataMode,
    originUtc: new Date(corridorSupply.windowStartUtc),
    horizonMinutes,
    policyVersion: policy.versionTag,
    status: "offered",
    stayPutRecommended: scoring.stayPutRecommended,
    stayPutReason: scoring.stayPutReason,
    candidates: scoring.candidates,
    waitEstimate: scoring.waitEstimate,
    inputSnapshotHash: scoring.inputSnapshotHash,
    expiresAtUtc,
  });

  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "driver",
    actionType: "POSITIONING_RECOMMENDATION_GENERATED",
    targetResource: "PositioningRecommendations",
    targetId: String(rec._id),
    safeMetadata: {
      dataMode,
      horizonMinutes,
      candidateCount: scoring.candidates.length,
      stayPutRecommended: scoring.stayPutRecommended,
      policyVersion: policy.versionTag,
    },
    correlationId,
    result: "success",
  });

  emitToUser(String(userId), "positioning:updated", {
    recommendationId: String(rec._id),
    status: "offered",
    candidateCount: scoring.candidates.length,
    atUtc: nowUtc.toISOString(),
  });

  return {
    recommendation: rec,
    excludedReasons: scoring.excludedReasons,
    forecastStatus: corridorSupply.forecastStatus,
    forecastUnavailableReason: corridorSupply.forecastUnavailableReason,
  };
}

export async function acceptRecommendation(
  userId: string | mongoose.Types.ObjectId,
  recommendationId: string,
  input: { stationCode?: string; zoneCode?: string; idempotencyKey?: string },
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  await expireStaleDriverStates(nowUtc);

  if (!mongoose.Types.ObjectId.isValid(recommendationId)) {
    throw new AppError("Invalid recommendation ID.", 400, "INVALID_RECOMMENDATION_ID");
  }

  const policy = await getOrCreateActivePositioningPolicy();
  const gate = await evaluateRealOperationalGate(policy);
  const eligibility = await evaluateDriverEligibility(userId, gate.effectiveMode);
  if (!eligibility.eligible || !eligibility.driverProfile || !eligibility.activeVehicle) {
    throw new AppError(
      `Driver is not eligible to accept positioning recommendations: ${eligibility.blockingReasons.join(" ")}`,
      403,
      "DRIVER_NOT_ELIGIBLE"
    );
  }

  // Idempotent replay support
  if (input.idempotencyKey) {
    const existingByKey = await PositioningCommitmentModel.findOne({
      driverProfileId: eligibility.driverProfile._id,
      idempotencyKey: input.idempotencyKey,
    });
    if (existingByKey) {
      const rec = await PositioningRecommendationModel.findById(
        existingByKey.recommendationId
      );
      return { commitment: existingByKey, recommendation: rec, idempotentReplay: true };
    }
  }

  const avail = await DriverAvailabilityModel.findOne({
    driverProfileId: eligibility.driverProfile._id,
  });
  if (!avail || avail.status === "offline" || avail.status === "temporarily_unavailable") {
    throw new AppError(
      "Driver must be online to accept a recommendation.",
      400,
      "DRIVER_OFFLINE"
    );
  }

  const activeCooldown = await PositioningCommitmentModel.findOne({
    driverProfileId: eligibility.driverProfile._id,
    cooldownUntilUtc: { $gt: nowUtc },
  }).sort({ cooldownUntilUtc: -1 });
  if (activeCooldown) {
    const remainingSec = Math.ceil(
      (activeCooldown.cooldownUntilUtc.getTime() - nowUtc.getTime()) / 1000
    );
    throw new AppError(
      `Cooldown active (${remainingSec}s remaining) before committing to another pickup zone.`,
      429,
      "COOLDOWN_ACTIVE"
    );
  }

  const rec = await PositioningRecommendationModel.findOne({
    _id: recommendationId,
    driverProfileId: eligibility.driverProfile._id,
  });
  if (!rec) {
    throw new AppError("Recommendation not found.", 404, "RECOMMENDATION_NOT_FOUND");
  }
  if (rec.status !== "offered") {
    throw new AppError(
      `Recommendation cannot be accepted in status '${rec.status}'.`,
      409,
      "RECOMMENDATION_NOT_OFFERED"
    );
  }
  if (rec.expiresAtUtc.getTime() <= nowUtc.getTime()) {
    rec.status = "expired";
    await rec.save();
    throw new AppError(
      "Recommendation has expired; generate a fresh recommendation.",
      409,
      "RECOMMENDATION_EXPIRED"
    );
  }

  if (rec.candidates.length === 0) {
    throw new AppError(
      "No actionable pickup zone candidates exist in this recommendation.",
      400,
      "NO_CANDIDATE_ZONES"
    );
  }

  const targetCandidate =
    (input.zoneCode
      ? rec.candidates.find(
          (c) =>
            c.zoneCode === input.zoneCode!.toUpperCase() &&
            (!input.stationCode || c.stationCode === input.stationCode.toUpperCase())
        )
      : input.stationCode
        ? rec.candidates.find((c) => c.stationCode === input.stationCode!.toUpperCase())
        : rec.candidates[0]) ?? null;

  if (!targetCandidate) {
    throw new AppError(
      "Requested stationCode/zoneCode is not among the ranked candidates for this recommendation.",
      400,
      "CANDIDATE_MISMATCH"
    );
  }

  // Re-verify live PickupZone state in case admin deactivated/rejected it after recommendation generation.
  const liveZone = await PickupZoneModel.findById(targetCandidate.zoneId).lean();
  if (!liveZone) {
    throw new AppError("Target pickup zone no longer exists.", 404, "ZONE_NOT_FOUND");
  }
  const zoneCheck = isZoneEligibleForMode(
    liveZone,
    rec.dataMode,
    policy.simulatedZoneDefaultCapacity
  );
  if (!zoneCheck.eligible) {
    throw new AppError(
      "Target pickup zone was deactivated or became ineligible.",
      409,
      "ZONE_INELIGIBLE"
    );
  }

  // Ensure counter exists and purge any stale zone commitments before atomic lease check.
  await reconcileExpiredZoneCommitments(liveZone._id, rec.dataMode, nowUtc);
  await ZoneAllocationCounterModel.updateOne(
    { zoneId: liveZone._id, dataMode: rec.dataMode },
    {
      $setOnInsert: {
        zoneId: liveZone._id,
        zoneCode: liveZone.zoneCode,
        dataMode: rec.dataMode,
        activeCount: 0,
        version: 0,
        updatedAtUtc: nowUtc,
      },
    },
    { upsert: true }
  );

  // Atomic compare-and-set lease reservation preventing zone herding under concurrency.
  const reservedCounter = await ZoneAllocationCounterModel.findOneAndUpdate(
    {
      zoneId: liveZone._id,
      dataMode: rec.dataMode,
      activeCount: { $lt: zoneCheck.effectiveCapacity },
    },
    {
      $inc: { activeCount: 1, version: 1 },
      $set: { updatedAtUtc: nowUtc },
    },
    { new: true }
  );

  if (!reservedCounter) {
    throw new AppError(
      `Pickup zone ${liveZone.zoneCode} has reached its active vehicle headroom limit (${zoneCheck.effectiveCapacity}). Refresh recommendations for alternatives.`,
      409,
      "ZONE_AT_CAPACITY"
    );
  }

  const commitmentExpiresAtUtc = new Date(
    nowUtc.getTime() + policy.commitmentTtlSeconds * 1000
  );
  const cooldownUntilUtc = new Date(nowUtc.getTime() + policy.cooldownSeconds * 1000);
  const seats = Math.max(
    1,
    Math.min(
      avail.declaredAvailableSeats || eligibility.activeVehicle.seatingCapacity,
      eligibility.activeVehicle.seatingCapacity
    )
  );

  let commitment;
  try {
    commitment = await PositioningCommitmentModel.create({
      driverProfileId: eligibility.driverProfile._id,
      userId: eligibility.driverProfile.userId,
      recommendationId: rec._id,
      stationId: targetCandidate.stationId,
      stationCode: targetCandidate.stationCode,
      zoneId: liveZone._id,
      zoneCode: liveZone.zoneCode,
      horizonMinutes: rec.horizonMinutes,
      dataMode: rec.dataMode,
      status: "active",
      active: true,
      allocatedSeats: seats,
      idempotencyKey: input.idempotencyKey ?? null,
      acceptedAtUtc: nowUtc,
      expiresAtUtc: commitmentExpiresAtUtc,
      cooldownUntilUtc,
      version: 1,
    });
  } catch (err) {
    // Compensating rollback so ZoneAllocationCounter never leaks a slot on conflict/error.
    await ZoneAllocationCounterModel.findOneAndUpdate(
      { zoneId: liveZone._id, dataMode: rec.dataMode, activeCount: { $gt: 0 } },
      { $inc: { activeCount: -1, version: 1 }, $set: { updatedAtUtc: nowUtc } }
    );
    if ((err as { code?: number } | null)?.code === 11000) {
      throw new AppError(
        "Driver already has an active commitment or duplicate idempotency key.",
        409,
        "ACTIVE_COMMITMENT_EXISTS"
      );
    }
    throw err;
  }

  rec.status = "accepted";
  rec.selectedStationCode = targetCandidate.stationCode;
  rec.selectedZoneCode = liveZone.zoneCode;
  rec.respondedAtUtc = nowUtc;
  await rec.save();

  avail.status = "repositioning";
  avail.declaredAvailableSeats = seats;
  avail.lastHeartbeatUtc = nowUtc;
  avail.expiresAtUtc = new Date(nowUtc.getTime() + policy.heartbeatTtlSeconds * 1000);
  avail.version += 1;
  await avail.save();

  eligibility.driverProfile.availabilityStatus = "en_route";
  await eligibility.driverProfile.save();

  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "driver",
    actionType: "POSITIONING_RECOMMENDATION_ACCEPTED",
    targetResource: "PositioningCommitments",
    targetId: String(commitment._id),
    safeMetadata: {
      stationCode: commitment.stationCode,
      zoneCode: commitment.zoneCode,
      allocatedSeats: commitment.allocatedSeats,
      dataMode: commitment.dataMode,
      zoneActiveCount: reservedCounter.activeCount,
      effectiveCapacity: zoneCheck.effectiveCapacity,
    },
    correlationId,
    result: "success",
  });

  emitToUser(String(userId), "positioning:updated", {
    status: "accepted",
    commitmentId: String(commitment._id),
    stationCode: commitment.stationCode,
    zoneCode: commitment.zoneCode,
    atUtc: nowUtc.toISOString(),
  });
  emitToRole("admin", "supply:updated", {
    stationCode: commitment.stationCode,
    dataMode: commitment.dataMode,
    atUtc: nowUtc.toISOString(),
  });
  const opId = eligibility.activeVehicle.operatorId ?? eligibility.driverProfile.operatorId;
  if (opId) {
    emitToOperator(String(opId), "supply:updated", {
      operatorId: String(opId),
      stationCode: commitment.stationCode,
      dataMode: commitment.dataMode,
      atUtc: nowUtc.toISOString(),
    });
  }

  return { commitment, recommendation: rec, idempotentReplay: false };
}

export async function declineRecommendation(
  userId: string | mongoose.Types.ObjectId,
  recommendationId: string,
  reason?: string,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(recommendationId)) {
    throw new AppError("Invalid recommendation ID.", 400, "INVALID_RECOMMENDATION_ID");
  }
  const driverProfile = await DriverProfileModel.findOne({ userId });
  if (!driverProfile) {
    throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
  }
  const rec = await PositioningRecommendationModel.findOneAndUpdate(
    {
      _id: recommendationId,
      driverProfileId: driverProfile._id,
      status: "offered",
    },
    {
      $set: {
        status: "declined",
        respondedAtUtc: nowUtc,
        declineReason: reason?.trim() || "Driver declined recommendation.",
      },
    },
    { new: true }
  );
  if (!rec) {
    throw new AppError(
      "Pending offered recommendation not found or already resolved.",
      404,
      "RECOMMENDATION_NOT_FOUND"
    );
  }

  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "driver",
    actionType: "POSITIONING_RECOMMENDATION_DECLINED",
    targetResource: "PositioningRecommendations",
    targetId: String(rec._id),
    safeMetadata: { reason: rec.declineReason },
    correlationId,
    result: "success",
  });

  emitToUser(String(userId), "positioning:updated", {
    recommendationId: String(rec._id),
    status: "declined",
    atUtc: nowUtc.toISOString(),
  });

  return rec;
}

export async function cancelRecommendationOrCommitment(
  userId: string | mongoose.Types.ObjectId,
  idOrRecommendationId: string,
  reason?: string,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(idOrRecommendationId)) {
    throw new AppError("Invalid identifier.", 400, "INVALID_ID");
  }
  const driverProfile = await DriverProfileModel.findOne({ userId });
  if (!driverProfile) {
    throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
  }

  const commitment = await PositioningCommitmentModel.findOneAndUpdate(
    {
      driverProfileId: driverProfile._id,
      active: true,
      $or: [{ _id: idOrRecommendationId }, { recommendationId: idOrRecommendationId }],
    },
    {
      $set: {
        status: "cancelled",
        active: false,
        cancelledAtUtc: nowUtc,
        cancelReason: reason?.trim() || "Driver cancelled repositioning commitment.",
      },
      $inc: { version: 1 },
    },
    { new: true }
  );

  if (commitment) {
    const disruptionBlocks = await getActiveDisruptionBlockingSets({
      dataMode: commitment.dataMode,
      atUtc: nowUtc,
    });
    if (
      disruptionBlocks.closedStationCodes.has(commitment.stationCode.toUpperCase()) ||
      disruptionBlocks.restrictedZoneCodes.has(commitment.zoneCode.toUpperCase())
    ) {
      await PositioningCommitmentModel.updateOne(
        { _id: commitment._id },
        { $set: { cooldownUntilUtc: nowUtc } }
      );
    }
    await ZoneAllocationCounterModel.findOneAndUpdate(
      { zoneId: commitment.zoneId, dataMode: commitment.dataMode, activeCount: { $gt: 0 } },
      { $inc: { activeCount: -1, version: 1 }, $set: { updatedAtUtc: nowUtc } }
    );
    await PositioningRecommendationModel.updateOne(
      { _id: commitment.recommendationId },
      { $set: { status: "cancelled", respondedAtUtc: nowUtc } }
    );
    await DriverAvailabilityModel.updateOne(
      { driverProfileId: driverProfile._id, status: "repositioning" },
      { $set: { status: "available" }, $inc: { version: 1 } }
    );
    driverProfile.availabilityStatus = "available";
    await driverProfile.save();

    await recordAuditLog({
      actorUserId: String(userId),
      actorRole: "driver",
      actionType: "POSITIONING_COMMITMENT_CANCELLED",
      targetResource: "PositioningCommitments",
      targetId: String(commitment._id),
      safeMetadata: {
        stationCode: commitment.stationCode,
        zoneCode: commitment.zoneCode,
      },
      correlationId,
      result: "success",
    });

    emitToUser(String(userId), "positioning:updated", {
      commitmentId: String(commitment._id),
      status: "cancelled",
      atUtc: nowUtc.toISOString(),
    });
    emitToRole("admin", "supply:updated", {
      stationCode: commitment.stationCode,
      dataMode: commitment.dataMode,
      atUtc: nowUtc.toISOString(),
    });

    return { cancelledCommitment: commitment, cancelledRecommendation: null };
  }

  const rec = await PositioningRecommendationModel.findOneAndUpdate(
    {
      _id: idOrRecommendationId,
      driverProfileId: driverProfile._id,
      status: "offered",
    },
    { $set: { status: "cancelled", respondedAtUtc: nowUtc } },
    { new: true }
  );
  if (!rec) {
    throw new AppError(
      "Active commitment or offered recommendation not found.",
      404,
      "POSITIONING_TARGET_NOT_FOUND"
    );
  }
  return { cancelledCommitment: null, cancelledRecommendation: rec };
}

export async function reportCommitmentArrival(
  userId: string | mongoose.Types.ObjectId,
  commitmentId: string,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(commitmentId)) {
    throw new AppError("Invalid commitment ID.", 400, "INVALID_ID");
  }
  const driverProfile = await DriverProfileModel.findOne({ userId });
  if (!driverProfile) {
    throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
  }

  const existing = await PositioningCommitmentModel.findOne({
    _id: commitmentId,
    driverProfileId: driverProfile._id,
    active: true,
  });
  if (!existing) {
    throw new AppError("Active commitment not found.", 404, "COMMITMENT_NOT_FOUND");
  }

  const [zone, loc] = await Promise.all([
    PickupZoneModel.findById(existing.zoneId).lean(),
    DriverCurrentLocationModel.findOne({
      driverProfileId: driverProfile._id,
      expiresAtUtc: { $gt: nowUtc },
    }).lean(),
  ]);

  let arrivalVerifiedNearZone: boolean | null = null;
  if (zone && loc) {
    const dist = haversineDistanceMeters(
      loc.location.coordinates[1],
      loc.location.coordinates[0],
      zone.location.coordinates[1],
      zone.location.coordinates[0]
    );
    arrivalVerifiedNearZone = dist <= 350;
  }

  const updated = await PositioningCommitmentModel.findOneAndUpdate(
    { _id: existing._id, active: true },
    {
      $set: {
        status: "arrived",
        active: false,
        arrivalReportedAtUtc: nowUtc,
        arrivalVerifiedNearZone,
      },
      $inc: { version: 1 },
    },
    { new: true }
  );
  if (!updated) {
    throw new AppError("Commitment state changed concurrently.", 409, "CONFLICT");
  }

  await ZoneAllocationCounterModel.findOneAndUpdate(
    { zoneId: updated.zoneId, dataMode: updated.dataMode, activeCount: { $gt: 0 } },
    { $inc: { activeCount: -1, version: 1 }, $set: { updatedAtUtc: nowUtc } }
  );

  await DriverAvailabilityModel.updateOne(
    { driverProfileId: driverProfile._id, status: "repositioning" },
    { $set: { status: "available" }, $inc: { version: 1 } }
  );
  driverProfile.availabilityStatus = "available";
  await driverProfile.save();

  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "driver",
    actionType: "POSITIONING_ARRIVAL_REPORTED",
    targetResource: "PositioningCommitments",
    targetId: String(updated._id),
    safeMetadata: {
      stationCode: updated.stationCode,
      zoneCode: updated.zoneCode,
      arrivalVerifiedNearZone,
    },
    correlationId,
    result: "success",
  });

  emitToUser(String(userId), "positioning:updated", {
    commitmentId: String(updated._id),
    status: "arrived",
    atUtc: nowUtc.toISOString(),
  });
  emitToRole("admin", "supply:updated", {
    stationCode: updated.stationCode,
    dataMode: updated.dataMode,
    atUtc: nowUtc.toISOString(),
  });

  return updated;
}

export async function getDriverPositioningHistory(
  userId: string | mongoose.Types.ObjectId,
  limit = 20
) {
  const safeLimit = Math.min(Math.max(limit, 1), 50);
  const [recommendations, commitments] = await Promise.all([
    PositioningRecommendationModel.find({ userId })
      .sort({ createdAt: -1 })
      .limit(safeLimit)
      .lean(),
    PositioningCommitmentModel.find({ userId })
      .sort({ createdAt: -1 })
      .limit(safeLimit)
      .lean(),
  ]);
  return { recommendations, commitments };
}

export async function getOperatorPositioningOverview(
  operatorId: string,
  horizonMinutes: PositioningHorizon = 15,
  nowUtc: Date = new Date()
) {
  await expireStaleDriverStates(nowUtc);
  const policy = await getOrCreateActivePositioningPolicy();
  const gate = await evaluateRealOperationalGate(policy);
  const dataMode = gate.effectiveMode;

  const operator = await MobilityOperatorModel.findById(operatorId).lean();
  if (!operator) {
    throw new AppError("Operator organization not found.", 404, "OPERATOR_NOT_FOUND");
  }

  const [orgVehicles, orgDrivers] = await Promise.all([
    VehicleModel.find({ operatorId }).select("_id registrationNumber vehicleCategory seatingCapacity verificationStatus operationalStatus assignedDriverId").lean(),
    DriverProfileModel.find({ operatorId }).select("_id verificationStatus").lean(),
  ]);

  const vehicleIds = orgVehicles.map((v) => v._id);
  const driverProfileIds = orgDrivers.map((d) => d._id);
  const matchOr: Array<Record<string, unknown>> = [];
  if (vehicleIds.length > 0) matchOr.push({ activeVehicleId: { $in: vehicleIds } });
  if (driverProfileIds.length > 0) matchOr.push({ driverProfileId: { $in: driverProfileIds } });

  const [activeAvailabilities, activeCommitments, corridorSupply] = await Promise.all([
    matchOr.length > 0
      ? DriverAvailabilityModel.find({
          dataMode,
          status: { $in: ["available", "repositioning", "temporarily_unavailable"] },
          expiresAtUtc: { $gt: nowUtc },
          $or: matchOr,
        })
          .select("status declaredAvailableSeats expiresAtUtc")
          .lean()
      : [],
    driverProfileIds.length > 0
      ? PositioningCommitmentModel.find({
          dataMode,
          driverProfileId: { $in: driverProfileIds },
          active: true,
          expiresAtUtc: { $gt: nowUtc },
        })
          .select("stationCode zoneCode horizonMinutes allocatedSeats expiresAtUtc")
          .lean()
      : [],
    computeCorridorSupplySnapshots({
      horizonMinutes,
      nowUtc,
      persistSnapshots: false,
    }),
  ]);

  const byState = {
    available: activeAvailabilities.filter((a) => a.status === "available").length,
    repositioning: activeAvailabilities.filter((a) => a.status === "repositioning").length,
    temporarilyUnavailable: activeAvailabilities.filter(
      (a) => a.status === "temporarily_unavailable"
    ).length,
  };
  const totalDeclaredSeats = activeAvailabilities.reduce(
    (acc, a) => acc + (a.declaredAvailableSeats || 0),
    0
  );

  // Aggregate commitments by station only — zero individual driver IDs or coordinates!
  const orgIncomingByStation: Record<string, { vehicles: number; seats: number }> = {};
  for (const c of activeCommitments) {
    if (!orgIncomingByStation[c.stationCode]) {
      orgIncomingByStation[c.stationCode] = { vehicles: 0, seats: 0 };
    }
    orgIncomingByStation[c.stationCode].vehicles += 1;
    orgIncomingByStation[c.stationCode].seats += c.allocatedSeats;
  }

  return {
    operator: {
      id: String(operator._id),
      organizationName: operator.organizationName,
      verificationStatus: operator.verificationStatus,
      operationalStatus: operator.operationalStatus,
    },
    dataMode,
    realOperationalEnabled: gate.realOperationalEnabled,
    fleetSummary: {
      registeredVehiclesCount: orgVehicles.length,
      approvedActiveVehiclesCount: orgVehicles.filter(
        (v) => v.verificationStatus === "approved" && v.operationalStatus === "active"
      ).length,
      affiliatedDriversCount: orgDrivers.length,
      approvedDriversCount: orgDrivers.filter((d) => d.verificationStatus === "approved").length,
      liveOnlineCounts: byState,
      totalDeclaredSeatsOnline: totalDeclaredSeats,
    },
    orgIncomingByStation,
    corridorSupply,
    privacyNotice:
      "Displays aggregated organization fleet readiness and corridor demand-supply totals only; exact individual driver GPS coordinates are omitted.",
  };
}

export async function getAdminPositioningDiagnostics(nowUtc: Date = new Date()) {
  await expireStaleDriverStates(nowUtc);
  const policy = await getOrCreateActivePositioningPolicy();
  const gate = await evaluateRealOperationalGate(policy);

  const [
    zoneStats,
    activeAvailCounts,
    freshLocationCounts,
    activeCommitmentsCount,
    recentSnapshots,
    realObsCount,
    simObsCount,
    approvedDriversCount,
    approvedActiveVehiclesCount,
    corridorStations,
  ] = await Promise.all([
    PickupZoneModel.aggregate([
      {
        $group: {
          _id: {
            reviewStatus: "$reviewStatus",
            operationalStatus: "$operationalStatus",
            hasCapacity: { $gt: ["$capacity", 0] },
          },
          count: { $sum: 1 },
        },
      },
    ]),
    DriverAvailabilityModel.aggregate([
      { $group: { _id: { dataMode: "$dataMode", status: "$status" }, count: { $sum: 1 } } },
    ]),
    DriverCurrentLocationModel.countDocuments({ expiresAtUtc: { $gt: nowUtc } }),
    PositioningCommitmentModel.countDocuments({
      active: true,
      expiresAtUtc: { $gt: nowUtc },
    }),
    StationSupplySnapshotModel.find({}).sort({ computedAtUtc: -1 }).limit(16).lean(),
    StationDemandObservationModel.countDocuments({ dataMode: { $in: ["LIVE", "HISTORICAL"] } }),
    StationDemandObservationModel.countDocuments({ dataMode: "SIMULATED" }),
    DriverProfileModel.countDocuments({ verificationStatus: "approved" }),
    VehicleModel.countDocuments({
      verificationStatus: "approved",
      operationalStatus: "active",
    }),
    MetroStationModel.countDocuments({ operationalStatus: { $in: ["operational", "partial"] } }),
  ]);

  return {
    gate,
    policy,
    counts: {
      corridorStations,
      approvedDriversCount,
      approvedActiveVehiclesCount,
      freshLocationCounts,
      activeCommitmentsCount,
      realObsCount,
      simObsCount,
    },
    zoneStats,
    activeAvailCounts,
    recentSnapshotsCount: recentSnapshots.length,
  };
}

export async function updateAdminPositioningPolicy(
  adminUserId: string | mongoose.Types.ObjectId,
  updates: {
    allowRealOperationalPositioning?: boolean;
    validatedForRealOperations?: boolean;
    assumedRequestsServedPerVehicle15m?: number | null;
    cooldownSeconds?: number;
    maxDeadheadMeters?: number;
    heartbeatTtlSeconds?: number;
    locationTtlSeconds?: number;
    recommendationTtlSeconds?: number;
    commitmentTtlSeconds?: number;
    simulatedZoneDefaultCapacity?: number;
    maxZoneShareRatio?: number;
    weights?: Partial<IPositioningPolicyWeights>;
    reason: string;
  },
  correlationId?: string
) {
  const current = await getOrCreateActivePositioningPolicy();

  if (updates.allowRealOperationalPositioning === true) {
    // Verify hard prerequisites before even allowing the DB flag to turn on!
    const precheckGate = await evaluateRealOperationalGate(current);
    const nonPolicyBlockers = precheckGate.blockingReasons.filter(
      (r) => !r.includes("allowRealOperationalPositioning")
    );
    if (nonPolicyBlockers.length > 0 && !updates.validatedForRealOperations) {
      throw new AppError(
        `Cannot enable real operational positioning until external prerequisites are resolved: ${nonPolicyBlockers.join(
          " "
        )}`,
        409,
        "REAL_PREREQUISITES_UNMET"
      );
    }
  }

  const nextWeights: IPositioningPolicyWeights = {
    demandGap: updates.weights?.demandGap ?? current.weights.demandGap,
    zoneQuality: updates.weights?.zoneQuality ?? current.weights.zoneQuality,
    capacityHeadroom:
      updates.weights?.capacityHeadroom ?? current.weights.capacityHeadroom,
    travelPenalty: updates.weights?.travelPenalty ?? current.weights.travelPenalty,
    stayPutBias: updates.weights?.stayPutBias ?? current.weights.stayPutBias,
  };

  const nextVersionNumber = await PositioningPolicyVersionModel.countDocuments();
  const nextVersionTag = `pos-policy-v1.${nextVersionNumber}`;

  await PositioningPolicyVersionModel.updateMany(
    { status: "active" },
    { $set: { status: "archived" } }
  );

  const created = await PositioningPolicyVersionModel.create({
    versionTag: nextVersionTag,
    status: "active",
    allowRealOperationalPositioning:
      updates.allowRealOperationalPositioning ?? current.allowRealOperationalPositioning,
    weights: nextWeights,
    heartbeatTtlSeconds: updates.heartbeatTtlSeconds ?? current.heartbeatTtlSeconds,
    locationTtlSeconds: updates.locationTtlSeconds ?? current.locationTtlSeconds,
    recommendationTtlSeconds:
      updates.recommendationTtlSeconds ?? current.recommendationTtlSeconds,
    commitmentTtlSeconds: updates.commitmentTtlSeconds ?? current.commitmentTtlSeconds,
    cooldownSeconds: updates.cooldownSeconds ?? current.cooldownSeconds,
    maxDeadheadMeters: updates.maxDeadheadMeters ?? current.maxDeadheadMeters,
    stationCaptureRadiusMeters: current.stationCaptureRadiusMeters,
    assumedRequestsServedPerVehicle15m:
      updates.assumedRequestsServedPerVehicle15m !== undefined
        ? updates.assumedRequestsServedPerVehicle15m
        : current.assumedRequestsServedPerVehicle15m,
    validatedForRealOperations:
      updates.validatedForRealOperations ?? current.validatedForRealOperations,
    simulatedZoneDefaultCapacity:
      updates.simulatedZoneDefaultCapacity ?? current.simulatedZoneDefaultCapacity,
    maxZoneShareRatio: updates.maxZoneShareRatio ?? current.maxZoneShareRatio,
    updatedByAdminId: adminUserId,
    updateReason: updates.reason,
  });

  await recordAuditLog({
    actorUserId: String(adminUserId),
    actorRole: "admin",
    actionType: "POSITIONING_POLICY_UPDATED",
    targetResource: "PositioningPolicyVersions",
    targetId: String(created._id),
    safeMetadata: {
      versionTag: created.versionTag,
      allowRealOperationalPositioning: created.allowRealOperationalPositioning,
      validatedForRealOperations: created.validatedForRealOperations,
      reason: updates.reason,
    },
    correlationId,
    result: "success",
  });

  emitToRole("admin", "positioning:updated", {
    policyVersion: created.versionTag,
    atUtc: new Date().toISOString(),
  });

  return {
    policy: created,
    gate: await evaluateRealOperationalGate(created),
  };
}

export async function getPhase7PositioningContract() {
  const policy = await getOrCreateActivePositioningPolicy();
  const gate = await evaluateRealOperationalGate(policy);
  return {
    contractVersion: "1.0.0",
    phaseProduced: 6,
    phaseConsumedBy: 7,
    purpose:
      "Exposes driver availability, verified vehicle seating headroom, station supply snapshots, and demand-supply comparison gaps cleanly to Phase 7 passenger station/ride intelligence without leaking private driver GPS coordinates.",
    dataMode: gate.effectiveMode,
    realOperationalEnabled: gate.realOperationalEnabled,
    publicSafeStationFields: [
      "stationCode",
      "horizonMinutes",
      "dataMode",
      "presentVehicles",
      "presentSeats",
      "incomingCommittedVehicles",
      "incomingCommittedSeats",
      "coverageStatus",
      "comparableDemandRequests",
      "estimatedRequestServingCapacity",
      "demandGapRequests",
      "unit",
    ],
    prohibitedPassengerFields: [
      "driverCurrentLocation.coordinates",
      "driverProfileId",
      "registrationNumber",
      "activeCommitments.driverIds",
      "individualRecommendationCandidates",
    ],
    policyVersion: policy.versionTag,
    notes: [
      "Passenger clients only receive station-level aggregate counts and coverage status; never exact vehicle locations.",
      "Seats and ride-request counts remain separate units linked only via explicit policy-governed estimated request-serving capacity.",
    ],
  };
}
