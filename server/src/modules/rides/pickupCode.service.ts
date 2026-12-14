import crypto from "node:crypto";
import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import { PickupConfirmationModel } from "../../models/PickupConfirmation.model.js";

export function generateNumericPickupCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function computePickupCodeDigest(
  rideId: string | mongoose.Types.ObjectId,
  rideParticipantId: string | mongoose.Types.ObjectId,
  rawCode: string
): string {
  return crypto
    .createHmac("sha256", env.RIDE_PICKUP_HMAC_SECRET)
    .update(`${String(rideId)}:${String(rideParticipantId)}:${rawCode.trim()}`)
    .digest("hex");
}

export function timingSafeHexEquals(expectedHex: string, candidateHex: string): boolean {
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const candidateBuf = Buffer.from(candidateHex, "hex");
  if (expectedBuf.length === 0 || expectedBuf.length !== candidateBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

export async function issueOwnerPickupCode(params: {
  rideId: string | mongoose.Types.ObjectId;
  rideParticipantId: string | mongoose.Types.ObjectId;
  passengerUserId: string | mongoose.Types.ObjectId;
  dataMode: PositioningDataMode;
  ttlSeconds: number;
  maxAttempts: number;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const existing = await PickupConfirmationModel.findOne({
    rideId: params.rideId,
    rideParticipantId: params.rideParticipantId,
  });

  if (existing?.consumedAtUtc) {
    throw new AppError(
      "Boarding pickup code has already been consumed for this ride leg.",
      409,
      "PICKUP_CODE_ALREADY_CONSUMED"
    );
  }

  if (existing?.lockoutUntilUtc && existing.lockoutUntilUtc.getTime() > nowUtc.getTime()) {
    throw new AppError(
      "Pickup code verification is temporarily locked due to repeated invalid attempts.",
      429,
      "PICKUP_CODE_LOCKED_OUT"
    );
  }

  const rawCode = generateNumericPickupCode();
  const codeDigest = computePickupCodeDigest(params.rideId, params.rideParticipantId, rawCode);
  const expiresAtUtc = new Date(nowUtc.getTime() + params.ttlSeconds * 1000);
  const retentionUntilUtc = new Date(expiresAtUtc.getTime() + 7 * 24 * 60 * 60_000);

  if (!existing) {
    await PickupConfirmationModel.create({
      rideId: params.rideId,
      rideParticipantId: params.rideParticipantId,
      passengerUserId: params.passengerUserId,
      dataMode: params.dataMode,
      stage: "boarding",
      codeDigest,
      attemptCount: 0,
      maxAttempts: params.maxAttempts,
      lockoutUntilUtc: null,
      consumedAtUtc: null,
      expiresAtUtc,
      issuedAtUtc: nowUtc,
      retentionUntilUtc,
    });
  } else {
    existing.codeDigest = codeDigest;
    existing.attemptCount = 0;
    existing.maxAttempts = params.maxAttempts;
    existing.expiresAtUtc = expiresAtUtc;
    existing.issuedAtUtc = nowUtc;
    existing.retentionUntilUtc = retentionUntilUtc;
    await existing.save();
  }

  return {
    pickupCode: rawCode,
    stage: "boarding" as const,
    expiresAtUtc,
    maxAttempts: params.maxAttempts,
    disclosure:
      "Share this one-time boarding code verbally with your assigned driver at pickup only.",
  };
}

export async function verifyAndConsumePickupCode(params: {
  rideId: string | mongoose.Types.ObjectId;
  rideParticipantId: string | mongoose.Types.ObjectId;
  candidateCode: string;
  verifierActorId: string | mongoose.Types.ObjectId;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const confirmation = await PickupConfirmationModel.findOne({
    rideId: params.rideId,
    rideParticipantId: params.rideParticipantId,
  });

  if (!confirmation) {
    throw new AppError(
      "Passenger has not issued an active pickup boarding code yet.",
      409,
      "PICKUP_CODE_NOT_ISSUED"
    );
  }

  if (confirmation.consumedAtUtc) {
    throw new AppError(
      "Pickup boarding code has already been used.",
      409,
      "PICKUP_CODE_REPLAYED"
    );
  }

  if (confirmation.expiresAtUtc.getTime() <= nowUtc.getTime()) {
    throw new AppError(
      "Pickup boarding code has expired. Ask the passenger to generate a fresh code.",
      410,
      "PICKUP_CODE_EXPIRED"
    );
  }

  if (
    confirmation.lockoutUntilUtc &&
    confirmation.lockoutUntilUtc.getTime() > nowUtc.getTime()
  ) {
    throw new AppError(
      "Too many invalid pickup code attempts. Wait before retrying or escalate for support review.",
      429,
      "PICKUP_CODE_LOCKED_OUT"
    );
  }

  const candidateDigest = computePickupCodeDigest(
    params.rideId,
    params.rideParticipantId,
    params.candidateCode
  );
  const matches = timingSafeHexEquals(confirmation.codeDigest, candidateDigest);

  if (!matches) {
    const updated = await PickupConfirmationModel.findOneAndUpdate(
      { _id: confirmation._id, consumedAtUtc: null },
      { $inc: { attemptCount: 1 } },
      { new: true }
    );
    const attempts = updated?.attemptCount ?? confirmation.attemptCount + 1;
    if (attempts >= confirmation.maxAttempts) {
      await PickupConfirmationModel.updateOne(
        { _id: confirmation._id },
        { $set: { lockoutUntilUtc: new Date(nowUtc.getTime() + 120_000) } }
      );
    }
    throw new AppError(
      `Invalid pickup boarding code (${Math.max(0, confirmation.maxAttempts - attempts)} attempts remaining).`,
      400,
      "INVALID_PICKUP_CODE"
    );
  }

  const consumed = await PickupConfirmationModel.findOneAndUpdate(
    {
      _id: confirmation._id,
      consumedAtUtc: null,
      expiresAtUtc: { $gt: nowUtc },
    },
    {
      $set: {
        consumedAtUtc: nowUtc,
        verifiedByActorId: params.verifierActorId,
        verifiedMethod: "passenger_code",
      },
    },
    { new: true }
  );

  if (!consumed) {
    throw new AppError(
      "Pickup boarding code could not be consumed concurrently.",
      409,
      "PICKUP_CODE_CONFLICT"
    );
  }

  return consumed;
}
