import crypto from "node:crypto";
import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { RideModel } from "../../models/Ride.model.js";
import { RideParticipantModel } from "../../models/RideParticipant.model.js";
import { TrustedContactModel } from "../../models/TrustedContact.model.js";
import {
  TripShareGrantModel,
  type TripShareScope,
} from "../../models/TripShareGrant.model.js";
import { UserModel } from "../../models/User.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { emitToUser } from "../../sockets/index.js";
import {
  getOrCreateSafetyPolicy,

} from "./safetyPolicy.service.js";
import {
  checkSafetyIdempotency,
  constantTimeHexEquals,
  digestShareToken,
  generateOpaqueShareToken,
  saveSafetyIdempotency,
} from "./safetyTokens.service.js";

const TERMINAL_RIDE_STATUSES = new Set(["completed", "cancelled", "interrupted"]);

function maskVehiclePlate(raw: string): string {
  const clean = raw.replace(/\s+/g, "").toUpperCase();
  if (clean.length <= 4) return "****";
  return `${clean.slice(0, 4)}****${clean.slice(-2)}`;
}

function sanitizeShareGrant(grant: Record<string, unknown>) {
  return {
    id: String(grant._id),
    shareCode: grant.shareCode,
    dataMode: grant.dataMode,
    rideId: String(grant.rideId),
    ownerRole: grant.ownerRole,
    trustedContactId: grant.trustedContactId ? String(grant.trustedContactId) : null,
    trustedContactNickname: grant.trustedContactNickname ?? null,
    scopes: Array.isArray(grant.scopes) ? grant.scopes : ["status_only"],
    status: grant.status,
    active: Boolean(grant.active),
    consentGrantedAtUtc: grant.consentGrantedAtUtc,
    expiresAtUtc: grant.expiresAtUtc,
    terminalGraceEndsAtUtc: grant.terminalGraceEndsAtUtc ?? null,
    revokedAtUtc: grant.revokedAtUtc ?? null,
    revokeReason: grant.revokeReason ?? null,
    terminatedAtUtc: grant.terminatedAtUtc ?? null,
    terminatedReason: grant.terminatedReason ?? null,
    lastViewedAtUtc: grant.lastViewedAtUtc ?? null,
    viewCount: Number(grant.viewCount ?? 0),
    version: Number(grant.version ?? 1),
    createdAt: grant.createdAt,
  };
}

function buildLoopbackShareUrl(rawToken: string): string {
  const origin = new URL(env.CLIENT_URL);
  if (env.NODE_ENV === "production" || !["localhost","127.0.0.1","[::1]"].includes(origin.hostname) ||
      !["https:","http:"].includes(origin.protocol)) throw new AppError("Local preview unavailable.",403,"SHARING_DISABLED");
  const base = origin.origin;
  return `${base}/safety/share#t=${rawToken}`;
}

export async function createTripShareGrant(params: {
  actorUserId: string;
  actorRole: "passenger" | "driver";
  rideId: string;
  trustedContactId?: string | null;
  scopes?: TripShareScope[];
  ttlMinutes?: number;
  consentGranted: boolean;
  idempotencyKey?: string;
  correlationId?: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  if (!params.consentGranted) {
    throw new AppError(
      "Explicit trip share consent is required before generating a share link.",
      400,
      "SHARE_CONSENT_REQUIRED"
    );
  }
  if (!mongoose.Types.ObjectId.isValid(params.rideId)) {
    throw new AppError("Invalid ride ID.", 400, "INVALID_ID");
  }

  const idem = await checkSafetyIdempotency({
    actorUserId: params.actorUserId,
    operation: `create_trip_share:${params.rideId}`,
    idempotencyKey: params.idempotencyKey,
    payload: {
      rideId: params.rideId,
      trustedContactId: params.trustedContactId ?? null,
      scopes: params.scopes ?? [],
      ttlMinutes: params.ttlMinutes ?? null,
    },
  });
  if (idem.hit) {
    return {
      replayed: true,
      statusCode: idem.statusCode,
      ...idem.body,
    };
  }

  const policy = await getOrCreateSafetyPolicy();
  const effectiveTtlMinutes = params.ttlMinutes ?? Math.min(60, policy.maxShareTtlMinutes);
  if (
    !Number.isInteger(effectiveTtlMinutes) ||
    effectiveTtlMinutes < 5 ||
    effectiveTtlMinutes > policy.maxShareTtlMinutes
  ) {
    throw new AppError(
      `Share TTL must be between 5 and ${policy.maxShareTtlMinutes} minutes.`,
      400,
      "INVALID_SHARE_TTL"
    );
  }

  const ride = await RideModel.findById(params.rideId).lean();
  if (!ride) {
    throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");
  }
  if (ride.dataMode !== "SIMULATED" || !ride.active || TERMINAL_RIDE_STATUSES.has(ride.status)) {
    throw new AppError(
      "Cannot create a trip share after a ride has ended or been cancelled.",
      409,
      "RIDE_TERMINAL_CANNOT_SHARE"
    );
  }

  let participantId: mongoose.Types.ObjectId | null = null;
  if (params.actorRole === "driver") {
    if (String(ride.driverUserId) !== String(params.actorUserId) ||
        !await DriverProfileModel.exists({_id:ride.driverProfileId,userId:params.actorUserId,verificationStatus:"approved",activeVehicleId:ride.vehicleId})) {
      throw new AppError("Only the assigned driver can share this ride.", 403, "FORBIDDEN");
    }
  } else {
    const participant = await RideParticipantModel.findOne({
      rideId: ride._id,
      passengerUserId: params.actorUserId,
    }).lean();
    if (!participant) {
      throw new AppError("You are not a participant in this ride.", 403, "NOT_RIDE_PARTICIPANT");
    }
    if (!participant.active || ["cancelled", "no_show", "dropped_off"].includes(participant.status)) {
      throw new AppError(
        "Your participation in this ride is no longer active.",
        409,
        "PARTICIPANT_INACTIVE"
      );
    }
    participantId = participant._id;
  }

  let trustedContactObjId: mongoose.Types.ObjectId | null = null;
  let trustedContactNickname: string | null = null;
  if (params.trustedContactId) {
    if (!mongoose.Types.ObjectId.isValid(params.trustedContactId)) {
      throw new AppError("Invalid trusted contact ID.", 400, "INVALID_ID");
    }
    const contact = await TrustedContactModel.findOne({
      _id: params.trustedContactId,
      ownerUserId: params.actorUserId,
      active: true,
    }).lean();
    if (!contact) {
      throw new AppError("Trusted contact not found.", 404, "TRUSTED_CONTACT_NOT_FOUND");
    }
    if (!contact.ownerConsentToShare) {
      throw new AppError(
        "Enable sharing consent on this trusted contact before linking a share grant.",
        409,
        "CONTACT_CONSENT_DISABLED"
      );
    }
    trustedContactObjId = contact._id;
    trustedContactNickname = contact.nickname;
  }

  const normalizedScopes: TripShareScope[] = Array.from(
    new Set<TripShareScope>([
      "status_only",
      ...(params.scopes ?? []),
    ])
  );

  const rawToken = generateOpaqueShareToken();
  const shareUrl = buildLoopbackShareUrl(rawToken);
  const tokenDigest = digestShareToken(rawToken);
  const expiresAtUtc = new Date(nowUtc.getTime() + effectiveTtlMinutes * 60_000);
  const shareCode = `TSH-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;

  const created = await TripShareGrantModel.create({
    shareCode,
    dataMode: ride.dataMode,
    rideId: ride._id,
    ownerUserId: params.actorUserId,
    ownerRole: params.actorRole,
    participantId,
    trustedContactId: trustedContactObjId,
    trustedContactNickname,
    tokenDigest,
    tokenKeyVersion: "v1",
    scopes: normalizedScopes,
    status: "active",
    active: true,
    consentGrantedAtUtc: nowUtc,
    expiresAtUtc,
    terminalGraceEndsAtUtc: null,
    retentionExpiresAtUtc: new Date(nowUtc.getTime() + 30 * 86_400_000),
    version: 1,
  });

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    actionType: "TRIP_SHARE_CREATED",
    targetResource: "TripShareGrants",
    targetId: String(created._id),
    safeMetadata: {
      shareCode,
      rideId: String(ride._id),
      dataMode: ride.dataMode,
      scopes: normalizedScopes,
      ttlMinutes: effectiveTtlMinutes,
    },
    correlationId: params.correlationId,
    result: "success",
  });

  emitToUser(params.actorUserId, "safety.share.updated", {
    shareId: String(created._id),
    rideId: String(ride._id),
    status: created.status,
    atUtc: nowUtc.toISOString(),
  });

  const grantDto = sanitizeShareGrant(created.toObject() as unknown as Record<string, unknown>);
  // Raw share token is returned ONCE and NEVER persisted in SafetyIdempotencyRecords.
  await saveSafetyIdempotency({
    actorUserId: params.actorUserId,
    operation: `create_trip_share:${params.rideId}`,
    idempotencyKey: params.idempotencyKey,
    requestHash: idem.requestHash,
    statusCode: 201,
    body: {
      grant: grantDto,
      tokenAlreadyIssued: true,
      rawToken: null,
      shareUrl: null,
      publicShareAllowed: false,
      loopbackOnly: true,
    },
  });

  return {
    replayed: false,
    statusCode: 201,
    grant: grantDto,
    rawToken,
    tokenAlreadyIssued: false,
    shareUrl,
    publicShareAllowed: false,
    loopbackOnly: true,
    disclosureNotice:
      "Local loopback preview link only. Public internet hosting and automated SMS delivery are disabled.",
  };
}

export async function listMySharesForRide(params: {
  actorUserId: string;
  actorRole: "passenger" | "driver";
  rideId: string;
  nowUtc?: Date;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.rideId)) {
    throw new AppError("Invalid ride ID.", 400, "INVALID_ID");
  }
  const ride = await RideModel.findById(params.rideId).select("_id driverUserId driverProfileId vehicleId").lean();
  if (!ride) {
    throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");
  }
  if (params.actorRole === "driver") {
    if (String(ride.driverUserId) !== String(params.actorUserId) ||
        !await DriverProfileModel.exists({_id:ride.driverProfileId,userId:params.actorUserId,verificationStatus:"approved",activeVehicleId:ride.vehicleId})) {
      throw new AppError("Access denied.", 403, "FORBIDDEN");
    }
  } else {
    const isPart = await RideParticipantModel.exists({
      rideId: ride._id,
      passengerUserId: params.actorUserId,
    });
    if (!isPart) {
      throw new AppError("Access denied.", 403, "FORBIDDEN");
    }
  }

  const nowUtc = params.nowUtc ?? new Date();
  await TripShareGrantModel.updateMany(
    {
      rideId: ride._id,
      ownerUserId: params.actorUserId,
      status: "active",
      expiresAtUtc: { $lte: nowUtc },
    },
    {
      $set: { status: "expired", active: false },
      $inc: { version: 1 },
    }
  );

  const grants = await TripShareGrantModel.find({
    rideId: ride._id,
    ownerUserId: params.actorUserId,
  })
    .sort({ createdAt: -1 })
    .lean();

  return grants.map((g) => sanitizeShareGrant(g as unknown as Record<string, unknown>));
}

export async function revokeTripShareGrant(params: {
  actorUserId: string;
  actorRole: string;
  grantId: string;
  reason?: string;
  correlationId?: string;
  nowUtc?: Date;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.grantId)) {
    throw new AppError("Invalid trip share ID.", 400, "INVALID_ID");
  }
  const nowUtc = params.nowUtc ?? new Date();
  const existing = await TripShareGrantModel.findById(params.grantId).lean();
  if (!existing) {
    throw new AppError("Trip share grant not found.", 404, "SHARE_NOT_FOUND");
  }
  if (
    params.actorRole !== "admin" &&
    String(existing.ownerUserId) !== String(params.actorUserId)
  ) {
    throw new AppError("Only the share owner or admin may revoke this grant.", 403, "FORBIDDEN");
  }

  if (!existing.active || existing.status !== "active") {
    return sanitizeShareGrant(existing as unknown as Record<string, unknown>);
  }

  const cleanReason = params.reason
    ? sanitizePlainText(params.reason).slice(0, 180)
    : "Revoked by share owner.";

  const updated = await TripShareGrantModel.findOneAndUpdate(
    { _id: existing._id, status: "active", version: existing.version },
    {
      $set: {
        status: "revoked",
        active: false,
        revokedAtUtc: nowUtc,
        revokeReason: cleanReason,
      },
      $inc: { version: 1 },
    },
    { new: true }
  ).lean();

  const finalDoc =
    updated ?? (await TripShareGrantModel.findById(existing._id).lean()) ?? existing;

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    actionType: "TRIP_SHARE_REVOKED",
    targetResource: "TripShareGrants",
    targetId: String(existing._id),
    safeMetadata: { shareCode: existing.shareCode, reasonProvided: Boolean(cleanReason) },
    correlationId: params.correlationId,
    result: "success",
  });

  emitToUser(String(existing.ownerUserId), "safety.share.updated", {
    shareId: String(existing._id),
    rideId: String(existing.rideId),
    status: "revoked",
    atUtc: nowUtc.toISOString(),
  });

  return sanitizeShareGrant(finalDoc as unknown as Record<string, unknown>);
}

export async function terminateSharesForRide(params: {
  rideId: string | mongoose.Types.ObjectId;
  reason: string;
  applyTerminalGrace: boolean;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const activeGrants = await TripShareGrantModel.find({
    rideId: params.rideId,
    active: true,
    status: "active",
  })
    .select("_id ownerUserId expiresAtUtc")
    .lean();

  if (activeGrants.length === 0) {
    return { updatedCount: 0, terminatedImmediately: !params.applyTerminalGrace };
  }

  const policy = await getOrCreateSafetyPolicy();
  const immediate = !params.applyTerminalGrace || policy.terminalGraceMinutes <= 0;

  if (immediate) {
    await TripShareGrantModel.updateMany(
      { rideId: params.rideId, active: true, status: "active" },
      {
        $set: {
          status: "terminated",
          active: false,
          terminatedAtUtc: nowUtc,
          terminatedReason: params.reason,
        },
        $inc: { version: 1 },
      }
    );
  } else {
    const graceEnd = new Date(nowUtc.getTime() + policy.terminalGraceMinutes * 60_000);
    for (const g of activeGrants) {
      const cappedGrace =
        g.expiresAtUtc.getTime() < graceEnd.getTime() ? g.expiresAtUtc : graceEnd;
      await TripShareGrantModel.updateOne(
        { _id: g._id, active: true, status: "active" },
        {
          $set: {
            terminalGraceEndsAtUtc: cappedGrace,
            terminatedReason: params.reason,
          },
          $inc: { version: 1 },
        }
      );
    }
  }

  const ownerIds = new Set(activeGrants.map((g) => String(g.ownerUserId)));
  for (const uid of ownerIds) {
    emitToUser(uid, "safety.share.updated", {
      rideId: String(params.rideId),
      status: immediate ? "terminated" : "grace_window",
      atUtc: nowUtc.toISOString(),
    });
  }

  return { updatedCount: activeGrants.length, terminatedImmediately: immediate };
}

export async function revokeAllSafetyGrantsForSuspendedUser(params: {
  userId: string | mongoose.Types.ObjectId;
  reason: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const res = await TripShareGrantModel.updateMany(
    { ownerUserId: params.userId, active: true, status: "active" },
    {
      $set: {
        status: "revoked",
        active: false,
        revokedAtUtc: nowUtc,
        revokeReason: params.reason,
      },
      $inc: { version: 1 },
    }
  );
  if (res.modifiedCount > 0) {
    emitToUser(String(params.userId), "safety.share.updated", {
      status: "revoked",
      reason: "account_suspended",
      atUtc: nowUtc.toISOString(),
    });
  }
  return { revokedCount: res.modifiedCount };
}

function throwShareUnavailable(): never {
  throw new AppError(
    "This trip share link is unavailable, expired, or has been revoked.",
    410,
    "SHARE_UNAVAILABLE"
  );
}

export async function exchangeShareToken(params: {
  rawToken: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  if(env.NODE_ENV==="production") throwShareUnavailable();
  const cleanToken = typeof params.rawToken === "string" ? params.rawToken.trim() : "";
  if (cleanToken.length < 24 || cleanToken.length > 256) {
    throwShareUnavailable();
  }

  const digest = digestShareToken(cleanToken);
  const grant = await TripShareGrantModel.findOne({ tokenDigest: digest }).lean();
  if (!grant || !constantTimeHexEquals(grant.tokenDigest, digest)) {
    throwShareUnavailable();
  }

  if (!grant.active || grant.status !== "active") {
    throwShareUnavailable();
  }
  if (grant.expiresAtUtc.getTime() <= nowUtc.getTime()) {
    await TripShareGrantModel.updateOne(
      { _id: grant._id, status: "active" },
      { $set: { status: "expired", active: false }, $inc: { version: 1 } }
    );
    throwShareUnavailable();
  }
  if (grant.terminalGraceEndsAtUtc && grant.terminalGraceEndsAtUtc.getTime() <= nowUtc.getTime()) {
    await TripShareGrantModel.updateOne(
      { _id: grant._id, status: "active" },
      {
        $set: {
          status: "terminated",
          active: false,
          terminatedAtUtc: nowUtc,
          terminatedReason: grant.terminatedReason ?? "Terminal grace window elapsed.",
        },
        $inc: { version: 1 },
      }
    );
    throwShareUnavailable();
  }

  const owner = await UserModel.findById(grant.ownerUserId).select("status role").lean();
  if (!owner || owner.role !== grant.ownerRole || owner.status !== "active") {
    await revokeAllSafetyGrantsForSuspendedUser({
      userId: grant.ownerUserId,
      reason: "Owner account inactive or suspended.",
      nowUtc,
    });
    throwShareUnavailable();
  }

  if (grant.trustedContactId) {
    const contact = await TrustedContactModel.findOne({_id: grant.trustedContactId, ownerUserId: grant.ownerUserId})
      .select("active ownerConsentToShare")
      .lean();
    if (!contact || !contact.active || !contact.ownerConsentToShare) {
      await TripShareGrantModel.updateOne(
        { _id: grant._id, status: "active" },
        {
          $set: {
            status: "revoked",
            active: false,
            revokedAtUtc: nowUtc,
            revokeReason: "Linked trusted contact deactivated or consent withdrawn.",
          },
          $inc: { version: 1 },
        }
      );
      throwShareUnavailable();
    }
  }

  const ride = await RideModel.findById(grant.rideId).lean();
  if (!ride || !ride.active || TERMINAL_RIDE_STATUSES.has(ride.status)) {
    await terminateSharesForRide({
      rideId: grant.rideId,
      reason: ride ? `Ride ${ride.status}` : "Ride unavailable",
      applyTerminalGrace: false,
      nowUtc,
    });
    throwShareUnavailable();
  }

  if (ride.dataMode !== "SIMULATED" || ride.dataMode !== grant.dataMode) throwShareUnavailable();
  let status: string = ride.status;
  if (grant.ownerRole === "passenger") {
    const participant = await RideParticipantModel.findOne({
      _id: grant.participantId, rideId: ride._id, passengerUserId: grant.ownerUserId,
      active: true, status: { $nin: ["cancelled", "no_show", "dropped_off"] }
    }).select("status").lean();
    if (!participant) throwShareUnavailable();
    status = participant.status;
  } else if (grant.ownerRole !== "driver" || String(ride.driverUserId) !== String(grant.ownerUserId) ||
    !await DriverProfileModel.exists({_id:ride.driverProfileId,userId:grant.ownerUserId,verificationStatus:"approved",activeVehicleId:ride.vehicleId})) {
    throwShareUnavailable();
  }
  const checkedAt = params.nowUtc ?? new Date();
  const read = await TripShareGrantModel.updateOne(
    { _id: grant._id, version: grant.version, active: true, status: "active",
      expiresAtUtc: { $gt: checkedAt } },
    { $inc: { viewCount: 1 }, $set: { lastViewedAtUtc: checkedAt } }
  );
  if (read.matchedCount !== 1) throwShareUnavailable();
  const scopes = new Set<TripShareScope>(grant.scopes);
  return {
    dataMode: ride.dataMode,
    isSimulated: true,
    expiresAtUtc: grant.expiresAtUtc,
    rideSummary: {
      status,
      updatedAtUtc: ride.updatedAt,
      pickupStationCode: scopes.has("pickup_station_label") ? ride.pickupStationCode : null,
    },
    maskedVehicle: scopes.has("masked_vehicle")
      ? { category: ride.vehicleCategory, maskedRegistration: maskVehiclePlate(ride.vehicleRegistrationDisplay) }
      : null,
    disclaimer: "Simulated local preview. No live tracking or emergency dispatch.",
  };
}
