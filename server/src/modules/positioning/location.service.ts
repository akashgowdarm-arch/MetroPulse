import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import { DriverAvailabilityModel } from "../../models/DriverAvailability.model.js";
import {
  DriverCurrentLocationModel,
  type DriverLocationSource,
} from "../../models/DriverCurrentLocation.model.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import {
  haversineDistanceMeters,
  isWithinBengaluruBounds,
  validateCoordinates,
} from "../../services/geospatial.service.js";
import { emitToUser } from "../../sockets/index.js";
import {
  expireStaleDriverStates,
  getOrInitDriverAvailability,
} from "./availability.service.js";
import { evaluateDriverEligibility } from "./eligibility.service.js";
import {
  evaluateRealOperationalGate,
  getOrCreateActivePositioningPolicy,
} from "./policy.service.js";

export interface UpsertDriverLocationInput {
  source: DriverLocationSource;
  lat?: number;
  lng?: number;
  accuracyMeters?: number | null;
  manualStationCode?: string | null;
  capturedAtUtc?: string | Date;
  clientSequence?: number;
}

const MAX_REALISTIC_SPEED_MPS = 45; // ~162 km/h urban cap to flag spoofing/GPS jumps
const MAX_ACCEPTED_GPS_ACCURACY_METERS = 1500;
const UNCERTAIN_ACCURACY_THRESHOLD_METERS = 250;

export async function upsertDriverLocation(
  userId: string | mongoose.Types.ObjectId,
  input: UpsertDriverLocationInput,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  await expireStaleDriverStates(nowUtc);
  const policy = await getOrCreateActivePositioningPolicy();
  const gate = await evaluateRealOperationalGate(policy);
  const eligibility = await evaluateDriverEligibility(userId, gate.effectiveMode);

  if (!eligibility.eligible || !eligibility.driverProfile) {
    throw new AppError(
      `Location updates require active verified driver eligibility: ${eligibility.blockingReasons.join(" ")}`,
      403,
      "DRIVER_NOT_ELIGIBLE"
    );
  }

  const avail = await DriverAvailabilityModel.findOne({
    driverProfileId: eligibility.driverProfile._id,
  });
  if (!avail || !avail.locationConsentGranted) {
    throw new AppError(
      "Explicit location consent is required before submitting coordinates.",
      403,
      "LOCATION_CONSENT_REQUIRED"
    );
  }

  if (avail.status === "offline") {
    throw new AppError(
      "Switch availability online before updating location.",
      400,
      "DRIVER_OFFLINE"
    );
  }

  const capturedAt = input.capturedAtUtc ? new Date(input.capturedAtUtc) : nowUtc;
  if (Number.isNaN(capturedAt.getTime())) {
    throw new AppError("Invalid capturedAtUtc timestamp.", 400, "INVALID_TIMESTAMP");
  }
  if (capturedAt.getTime() > nowUtc.getTime() + 60_000) {
    throw new AppError(
      "Location capturedAtUtc cannot be more than 60 seconds in the future.",
      400,
      "FUTURE_LOCATION_TIMESTAMP"
    );
  }
  const locationTtlMs = policy.locationTtlSeconds * 1000;
  if (nowUtc.getTime() - capturedAt.getTime() > locationTtlMs) {
    throw new AppError(
      `Location sample is already older than TTL (${policy.locationTtlSeconds}s).`,
      400,
      "STALE_LOCATION_TIMESTAMP"
    );
  }

  let lat = input.lat;
  let lng = input.lng;
  let accuracyMeters = input.accuracyMeters ?? null;
  let manualStationCode: string | null = null;

  if (input.source === "manual_fallback") {
    if (input.manualStationCode) {
      const station = await MetroStationModel.findOne({
        stationCode: input.manualStationCode.trim().toUpperCase(),
      });
      if (!station) {
        throw new AppError(
          `Unknown station code '${input.manualStationCode}' for manual location fallback.`,
          400,
          "INVALID_STATION_CODE"
        );
      }
      lng = station.location.coordinates[0];
      lat = station.location.coordinates[1];
      manualStationCode = station.stationCode;
      accuracyMeters = accuracyMeters ?? 250;
    }
  }

  if (lat === undefined || lng === undefined) {
    throw new AppError(
      "Either finite lat/lng or manual_fallback manualStationCode is required.",
      400,
      "MISSING_LOCATION_COORDINATES"
    );
  }

  validateCoordinates(lat, lng);
  if (!isWithinBengaluruBounds(lat, lng)) {
    throw new AppError(
      "Submitted coordinates fall outside the Bengaluru metro service region.",
      400,
      "OUT_OF_CORRIDOR_BOUNDS"
    );
  }

  if (
    input.source === "gps" &&
    accuracyMeters !== null &&
    accuracyMeters > MAX_ACCEPTED_GPS_ACCURACY_METERS
  ) {
    throw new AppError(
      `GPS accuracy (${Math.round(accuracyMeters)}m) exceeds maximum accepted threshold (${MAX_ACCEPTED_GPS_ACCURACY_METERS}m). Use manual station fallback instead.`,
      422,
      "POOR_LOCATION_ACCURACY"
    );
  }

  const existing = await DriverCurrentLocationModel.findOne({
    driverProfileId: eligibility.driverProfile._id,
  });

  if (
    input.clientSequence !== undefined &&
    existing?.lastClientSequence !== null &&
    existing?.lastClientSequence !== undefined &&
    input.clientSequence <= existing.lastClientSequence
  ) {
    throw new AppError(
      "Out-of-order or replayed location update rejected.",
      409,
      "STALE_LOCATION_SEQUENCE"
    );
  }

  let isUncertain = false;
  let qualityReason: string | null = null;
  let speedEstimateMps: number | null = null;

  if (
    input.source === "gps" &&
    accuracyMeters !== null &&
    accuracyMeters > UNCERTAIN_ACCURACY_THRESHOLD_METERS
  ) {
    isUncertain = true;
    qualityReason = `Coarse GPS accuracy (${Math.round(accuracyMeters)}m > ${UNCERTAIN_ACCURACY_THRESHOLD_METERS}m).`;
  }

  if (existing && input.source !== "manual_fallback" && !existing.isUncertain) {
    const dtSeconds = Math.max(
      5,
      (capturedAt.getTime() - existing.capturedAtUtc.getTime()) / 1000
    );
    if (dtSeconds <= 300) {
      const distMeters = haversineDistanceMeters(
        existing.location.coordinates[1],
        existing.location.coordinates[0],
        lat,
        lng
      );
      // Require meaningful spatial displacement (>500m) plus >162 km/h sustained speed before flagging jump.
      const effectiveDist = Math.max(0, distMeters - 100);
      speedEstimateMps = Number((effectiveDist / dtSeconds).toFixed(2));
      if (distMeters > 500 && speedEstimateMps > MAX_REALISTIC_SPEED_MPS) {
        isUncertain = true;
        qualityReason = `Implausible implied travel speed (${Math.round(
          speedEstimateMps * 3.6
        )} km/h); marked uncertain.`;
      }
    }
  }

  const expiresAtUtc = new Date(capturedAt.getTime() + locationTtlMs);
  await DriverCurrentLocationModel.findOneAndUpdate(
    { driverProfileId: eligibility.driverProfile._id },
    {
      $set: {
        driverProfileId: eligibility.driverProfile._id,
        userId: eligibility.driverProfile.userId,
        dataMode: gate.effectiveMode,
        location: { type: "Point", coordinates: [lng, lat] },
        accuracyMeters,
        source: input.source,
        manualStationCode,
        capturedAtUtc: capturedAt,
        receivedAtUtc: nowUtc,
        expiresAtUtc,
        speedEstimateMps,
        isUncertain,
        qualityReason,
        lastClientSequence: input.clientSequence ?? existing?.lastClientSequence ?? null,
      },
    },
    { upsert: true, new: true, runValidators: true }
  );

  // Also refresh availability heartbeat on valid location submission
  avail.lastHeartbeatUtc = nowUtc;
  avail.expiresAtUtc = new Date(nowUtc.getTime() + policy.heartbeatTtlSeconds * 1000);
  avail.version += 1;
  await avail.save();

  // Never store exact coordinates in AuditLogs!
  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "driver",
    actionType: "DRIVER_LOCATION_UPDATED",
    targetResource: "DriverCurrentLocations",
    targetId: String(eligibility.driverProfile._id),
    safeMetadata: {
      source: input.source,
      manualStationCode,
      isUncertain,
      dataMode: gate.effectiveMode,
    },
    correlationId,
    result: "success",
  });

  emitToUser(String(userId), "availability:updated", {
    locationFresh: true,
    isUncertain,
    source: input.source,
    atUtc: nowUtc.toISOString(),
  });

  return getOrInitDriverAvailability(userId, nowUtc);
}

export async function deleteDriverLocation(
  userId: string | mongoose.Types.ObjectId,
  revokeConsent: boolean,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  const deleted = await DriverCurrentLocationModel.deleteMany({ userId });

  if (revokeConsent) {
    await DriverAvailabilityModel.updateOne(
      { userId },
      {
        $set: {
          locationConsentGranted: false,
          locationConsentUpdatedAtUtc: nowUtc,
        },
        $inc: { version: 1 },
      }
    );
  }

  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "driver",
    actionType: "DRIVER_LOCATION_DELETED",
    targetResource: "DriverCurrentLocations",
    targetId: String(userId),
    safeMetadata: {
      deletedCount: deleted.deletedCount,
      revokeConsent,
    },
    correlationId,
    result: "success",
  });

  emitToUser(String(userId), "availability:updated", {
    locationFresh: false,
    consentRevoked: revokeConsent,
    atUtc: nowUtc.toISOString(),
  });

  return getOrInitDriverAvailability(userId, nowUtc);
}
