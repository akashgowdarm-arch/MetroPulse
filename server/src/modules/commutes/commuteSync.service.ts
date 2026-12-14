import crypto from "node:crypto";
import mongoose from "mongoose";
import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import { CommuteIdempotencyRecordModel } from "../../models/CommuteIdempotencyRecord.model.js";
import { CommuteOccurrenceModel } from "../../models/CommuteOccurrence.model.js";
import { ScheduledCommuteModel } from "../../models/ScheduledCommute.model.js";
import { AppError } from "../../middleware/errorHandler.js";
import { emitToUser } from "../../sockets/index.js";

export function emitCommuteScopedUpdate(params: {
  userIds: Array<string | mongoose.Types.ObjectId>;
  eventName:
    | "commute.occurrence.updated"
    | "commute.match.available"
    | "commute.review.expired"
    | "commute.handoff.updated";
  commuteId?: string | mongoose.Types.ObjectId | null;
  occurrenceId?: string | mongoose.Types.ObjectId | null;
  status: string;
  version: number;
  dataMode: PositioningDataMode;
  nowUtc?: Date;
}) {
  const atUtc = (params.nowUtc ?? new Date()).toISOString();
  const seen = new Set<string>();
  for (const uid of params.userIds) {
    const id = String(uid);
    if (seen.has(id)) continue;
    seen.add(id);
    emitToUser(id, params.eventName, {
      eventId: crypto.randomUUID(),
      commuteId: params.commuteId ? String(params.commuteId) : null,
      occurrenceId: params.occurrenceId ? String(params.occurrenceId) : null,
      status: params.status,
      version: params.version,
      dataMode: params.dataMode,
      isSimulated: params.dataMode !== "REAL",
      serverTimestampUtc: atUtc,
    });
  }
}

export async function checkCommuteIdempotency(params: {
  actorUserId: string | mongoose.Types.ObjectId;
  operation: string;
  idempotencyKey?: string;
  payload: unknown;
}) {
  if (!params.idempotencyKey) return { hit: false as const, fingerprint: "" };
  const fingerprint = crypto
    .createHash("sha256")
    .update(JSON.stringify(params.payload ?? {}))
    .digest("hex");
  const existing = await CommuteIdempotencyRecordModel.findOne({
    actorUserId: params.actorUserId,
    operation: params.operation,
    idempotencyKey: params.idempotencyKey,
  }).lean();
  if (!existing) return { hit: false as const, fingerprint };
  if (existing.payloadFingerprint !== fingerprint) {
    throw new AppError(
      "Idempotency-Key already used with a different payload.",
      409,
      "IDEMPOTENCY_KEY_PAYLOAD_MISMATCH"
    );
  }
  return {
    hit: true as const,
    fingerprint,
    statusCode: existing.responseStatusCode,
    body: existing.responseBody,
  };
}

export async function saveCommuteIdempotency(params: {
  actorUserId: string | mongoose.Types.ObjectId;
  operation: string;
  idempotencyKey?: string;
  fingerprint: string;
  statusCode: number;
  body: Record<string, unknown>;
}) {
  if (!params.idempotencyKey) return;
  await CommuteIdempotencyRecordModel.updateOne(
    {
      actorUserId: params.actorUserId,
      operation: params.operation,
      idempotencyKey: params.idempotencyKey,
    },
    {
      $setOnInsert: {
        actorUserId: params.actorUserId,
        operation: params.operation,
        idempotencyKey: params.idempotencyKey,
        payloadFingerprint: params.fingerprint,
        responseStatusCode: params.statusCode,
        responseBody: JSON.parse(JSON.stringify(params.body)),
        expiresAtUtc: new Date(Date.now() + 24 * 60 * 60_000),
      },
    },
    { upsert: true }
  );
}

/**
 * Synchronizes CommuteOccurrence status strictly from authoritative Phase 8 Ride / RideRequest events.
 * Fulfilled status is derived ONLY from completed ride/participant state — never elapsed wall time.
 */
export async function syncCommuteOccurrencesForRideRequest(params: {
  rideRequestId: mongoose.Types.ObjectId;
  rideId?: mongoose.Types.ObjectId | null;
  outcome: "assigned" | "cancelled" | "expired" | "no_driver" | "completed" | "interrupted";
  reason?: string | null;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const linked = await CommuteOccurrenceModel.find({
    rideRequestId: params.rideRequestId,
  });
  if (linked.length === 0) return 0;

  let updated = 0;
  for (const occ of linked) {
    if (params.outcome === "assigned" && params.rideId) {
      const res = await CommuteOccurrenceModel.findOneAndUpdate(
        { _id: occ._id, status: { $in: ["consented", "handoff_pending", "handed_off"] } },
        {
          $set: {
            rideId: params.rideId,
            status: "handed_off",
            active: true,
          },
          $inc: { version: 1 },
        },
        { new: true }
      );
      if (res) {
        updated += 1;
        emitCommuteScopedUpdate({
          userIds: [res.passengerUserId],
          eventName: "commute.handoff.updated",
          commuteId: res.scheduledCommuteId,
          occurrenceId: res._id,
          status: res.status,
          version: res.version,
          dataMode: res.dataMode,
          nowUtc,
        });
      }
      continue;
    }

    if (params.outcome === "completed") {
      const res = await CommuteOccurrenceModel.findOneAndUpdate(
        { _id: occ._id, status: { $in: ["handed_off", "handoff_pending"] } },
        {
          $set: {
            status: "fulfilled",
            active: false,
            rideId: params.rideId ?? occ.rideId,
            closedReason: params.reason ?? "Corresponding simulated ride completed cleanly.",
          },
          $inc: { version: 1 },
        },
        { new: true }
      );
      if (res) {
        updated += 1;
        emitCommuteScopedUpdate({
          userIds: [res.passengerUserId],
          eventName: "commute.handoff.updated",
          commuteId: res.scheduledCommuteId,
          occurrenceId: res._id,
          status: res.status,
          version: res.version,
          dataMode: res.dataMode,
          nowUtc,
        });
      }
      continue;
    }

    const nextTerminal =
      params.outcome === "expired"
        ? "expired"
        : params.outcome === "no_driver"
        ? "blocked"
        : "cancelled";
    const res = await CommuteOccurrenceModel.findOneAndUpdate(
      { _id: occ._id, active: true, status: { $ne: "fulfilled" } },
      {
        $set: {
          status: nextTerminal,
          active: false,
          rideId: params.rideId ?? occ.rideId,
          closedReason:
            params.reason ??
            `Downstream ride request ${params.outcome}. Create a fresh request if still needed.`,
          lastErrorCode: params.outcome === "no_driver" ? "NO_DRIVER_AVAILABLE" : null,
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (res) {
      updated += 1;
      emitCommuteScopedUpdate({
        userIds: [res.passengerUserId],
        eventName: "commute.handoff.updated",
        commuteId: res.scheduledCommuteId,
        occurrenceId: res._id,
        status: res.status,
        version: res.version,
        dataMode: res.dataMode,
        nowUtc,
      });
    }
  }
  return updated;
}

/**
 * Suspends all active commute templates and cancels unconsented/pre-handoff occurrences
 * upon passenger account suspension without leaking peer details.
 */
export async function invalidatePassengerCommutesOnSuspension(
  passengerUserId: string | mongoose.Types.ObjectId,
  reason = "Passenger account suspended by administrator."
) {
  const nowUtc = new Date();
  await ScheduledCommuteModel.updateMany(
    { passengerUserId, status: { $in: ["active", "paused"] } },
    {
      $set: { status: "paused", pausedAtUtc: nowUtc },
      $inc: { templateVersion: 1 },
    }
  );

  const openOccurrences = await CommuteOccurrenceModel.find({
    passengerUserId,
    active: true,
    status: { $in: ["planned", "review_available", "consented", "handoff_pending"] },
  });
  for (const occ of openOccurrences) {
    await CommuteOccurrenceModel.updateOne(
      { _id: occ._id, active: true },
      {
        $set: {
          status: "cancelled",
          active: false,
          closedReason: reason,
          nextActionAtUtc: null,
        },
        $inc: { version: 1 },
      }
    );
    emitCommuteScopedUpdate({
      userIds: [occ.passengerUserId],
      eventName: "commute.occurrence.updated",
      commuteId: occ.scheduledCommuteId,
      occurrenceId: occ._id,
      status: "cancelled",
      version: occ.version + 1,
      dataMode: occ.dataMode,
      nowUtc,
    });
  }
}
