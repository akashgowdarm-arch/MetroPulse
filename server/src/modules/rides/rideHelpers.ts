import crypto from "node:crypto";
import mongoose from "mongoose";
import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import { DriverAvailabilityModel } from "../../models/DriverAvailability.model.js";
import { DriverOfferModel } from "../../models/DriverOffer.model.js";
import { NotificationModel } from "../../models/Notification.model.js";
import { PoolingCapacityHoldModel } from "../../models/PoolingCapacityHold.model.js";
import { PoolingCapacityPoolModel } from "../../models/PoolingCapacityPool.model.js";
import { PoolingIntentModel } from "../../models/PoolingIntent.model.js";
import { PoolingProposalModel } from "../../models/PoolingProposal.model.js";
import { PickupConfirmationModel } from "../../models/PickupConfirmation.model.js";
import { RideModel, type IRide, type RideStatus } from "../../models/Ride.model.js";
import { RideEventModel, type RideEventType } from "../../models/RideEvent.model.js";
import { RideIdempotencyRecordModel } from "../../models/RideIdempotencyRecord.model.js";
import { type IRideParticipant } from "../../models/RideParticipant.model.js";
import { RideRequestModel, type IRideRequest } from "../../models/RideRequest.model.js";
import { ChatThreadModel } from "../../models/ChatThread.model.js";
import { AppError } from "../../middleware/errorHandler.js";
import { emitToUser } from "../../sockets/index.js";
import { syncCommuteOccurrencesForRideRequest } from "../commutes/commuteSync.service.js";

export const ALLOWED_RIDE_TRANSITIONS: Record<RideStatus, RideStatus[]> = {
  assigned: ["driver_en_route", "driver_arrived", "boarding", "cancelled", "interrupted"],
  driver_en_route: ["driver_arrived", "boarding", "cancelled", "interrupted"],
  driver_arrived: ["boarding", "cancelled", "interrupted"],
  boarding: ["in_progress", "cancelled", "interrupted"],
  in_progress: ["completed", "interrupted"],
  completed: [],
  cancelled: [],
  interrupted: [],
};

export function hashRidePayload(payload: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(payload ?? {}))
    .digest("hex");
}

export async function checkRideIdempotency(params: {
  actorUserId: string | mongoose.Types.ObjectId;
  operation: string;
  idempotencyKey?: string;
  payload: unknown;
}): Promise<{ hit: true; statusCode: number; body: Record<string, unknown> } | { hit: false; fingerprint: string }> {
  const fingerprint = hashRidePayload(params.payload);
  if (!params.idempotencyKey) {
    return { hit: false, fingerprint };
  }
  const existing = await RideIdempotencyRecordModel.findOne({
    actorUserId: params.actorUserId,
    operation: params.operation,
    idempotencyKey: params.idempotencyKey,
    expiresAtUtc: { $gt: new Date() },
  }).lean();

  if (!existing) {
    return { hit: false, fingerprint };
  }
  if (existing.requestHash !== fingerprint) {
    throw new AppError(
      "Idempotency key was already used with a different request payload.",
      409,
      "IDEMPOTENCY_PAYLOAD_MISMATCH"
    );
  }
  return {
    hit: true,
    statusCode: existing.statusCode,
    body: existing.responseBody,
  };
}

export async function saveRideIdempotency(params: {
  actorUserId: string | mongoose.Types.ObjectId;
  operation: string;
  idempotencyKey?: string;
  fingerprint: string;
  statusCode: number;
  body: Record<string, unknown>;
}): Promise<void> {
  if (!params.idempotencyKey) return;
  await RideIdempotencyRecordModel.updateOne(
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
        requestHash: params.fingerprint,
        statusCode: params.statusCode,
        responseBody: JSON.parse(JSON.stringify(params.body)),
        expiresAtUtc: new Date(Date.now() + 24 * 60 * 60_000),
      },
    },
    { upsert: true }
  );
}

export async function appendRideEvent(params: {
  eventKey?: string;
  rideId?: mongoose.Types.ObjectId | null;
  rideRequestId?: mongoose.Types.ObjectId | null;
  partyUserId?: mongoose.Types.ObjectId | null;
  dataMode: PositioningDataMode;
  aggregateVersion: number;
  eventType: RideEventType;
  actorUserId?: string | mongoose.Types.ObjectId | null;
  actorRole: string;
  stationCode: string;
  zoneCode: string;
  reasonCode?: string | null;
  safeSummary: string;
  provenance?: string;
  metricsSnapshot?: {
    partiesCount?: number;
    seatsReserved?: number;
    seatOccupancyRatio?: number;
    estimatedWaitSeconds?: number | null;
    pickupLeadSeconds?: number | null;
    routeDistanceMeters?: number | null;
  } | null;
  nowUtc?: Date;
}) {
  const occurredAtUtc = params.nowUtc ?? new Date();
  if (params.eventKey) {
    const existing = await RideEventModel.findOne({ eventKey: params.eventKey }).lean();
    if (existing) return existing;
  }

  let sequence = 1;
  if (params.rideId) {
    const latest = await RideEventModel.findOne({ rideId: params.rideId })
      .sort({ sequence: -1 })
      .select("sequence")
      .lean();
    sequence = (latest?.sequence ?? 0) + 1;
  } else if (params.rideRequestId) {
    const latest = await RideEventModel.findOne({ rideRequestId: params.rideRequestId })
      .sort({ sequence: -1 })
      .select("sequence")
      .lean();
    sequence = (latest?.sequence ?? 0) + 1;
  }

  return RideEventModel.create({
    eventKey: params.eventKey ?? null,
    rideId: params.rideId ?? null,
    rideRequestId: params.rideRequestId ?? null,
    partyUserId: params.partyUserId ?? null,
    dataMode: params.dataMode,
    sequence,
    aggregateVersion: params.aggregateVersion,
    eventType: params.eventType,
    actorUserId: params.actorUserId ?? null,
    actorRole: params.actorRole,
    stationCode: params.stationCode,
    zoneCode: params.zoneCode,
    reasonCode: params.reasonCode ?? null,
    safeSummary: params.safeSummary,
    provenance: params.provenance ?? params.dataMode,
    metricsSnapshot: params.metricsSnapshot ?? null,
    occurredAtUtc,
  });
}

export async function createScopedNotification(params: {
  userId: string | mongoose.Types.ObjectId;
  dataMode: PositioningDataMode;
  category: "ride" | "offer" | "safety" | "system" | "commute" | "disruption";
  eventKey?: string | null;
  title: string;
  body: string;
  deepLink?: string | null;
  rideId?: mongoose.Types.ObjectId | null;
  rideRequestId?: mongoose.Types.ObjectId | null;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  if (params.eventKey) {
    const existing = await NotificationModel.findOne({
      userId: params.userId,
      eventKey: params.eventKey,
    });
    if (existing) return existing;
  }
  let notif;
  try {
    notif = await NotificationModel.create({
      userId: params.userId,
      dataMode: params.dataMode,
      isSimulated: params.dataMode !== "REAL",
      category: params.category,
      eventKey: params.eventKey ?? null,
      title: params.title,
      body: params.body,
      deepLink: params.deepLink ?? null,
      rideId: params.rideId ?? null,
      rideRequestId: params.rideRequestId ?? null,
      readAtUtc: null,
      expiresAtUtc: new Date(nowUtc.getTime() + 60 * 24 * 60 * 60_000),
    });
  } catch (err: unknown) {
    if ((err as { code?: number })?.code === 11000 && params.eventKey) {
      const existing = await NotificationModel.findOne({
        userId: params.userId,
        eventKey: params.eventKey,
      });
      if (existing) return existing;
    }
    throw err;
  }

  emitToUser(String(params.userId), "notification.created", {
    eventId: crypto.randomUUID(),
    notificationId: String(notif._id),
    category: notif.category,
    dataMode: notif.dataMode,
    serverTimestampUtc: nowUtc.toISOString(),
  });
  return notif;
}

export function emitRideScopedUpdate(params: {
  recipientUserIds: Array<string | mongoose.Types.ObjectId>;
  eventName:
    | "ride.request.updated"
    | "ride.offer.updated"
    | "ride.assignment.updated"
    | "ride.status.updated"
    | "ride.participant.updated"
    | "ride.message.created";
  rideId?: string | mongoose.Types.ObjectId | null;
  rideRequestId?: string | mongoose.Types.ObjectId | null;
  status: string;
  aggregateVersion: number;
  dataMode: PositioningDataMode;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const deduped = new Set(params.recipientUserIds.map(String));
  for (const uid of deduped) {
    emitToUser(uid, params.eventName, {
      eventId: crypto.randomUUID(),
      rideId: params.rideId ? String(params.rideId) : null,
      rideRequestId: params.rideRequestId ? String(params.rideRequestId) : null,
      status: params.status,
      aggregateVersion: params.aggregateVersion,
      dataMode: params.dataMode,
      serverTimestampUtc: nowUtc.toISOString(),
    });
  }
}

export function sanitizeRideRequestForParticipant(
  reqDoc: IRideRequest | Record<string, unknown>,
  viewerUserId: string
) {
  const r = "toObject" in reqDoc && typeof reqDoc.toObject === "function" ? reqDoc.toObject() : reqDoc;
  const participants = (r.participants as IRideRequest["participants"]) || [];
  const selfParty = participants.find((p) => String(p.passengerUserId) === viewerUserId) ?? null;
  const coParties = participants
    .filter((p) => String(p.passengerUserId) !== viewerUserId)
    .map((p, idx) => ({
      coRiderLabel: `Co-rider ${String.fromCharCode(65 + idx)}`,
      partySize: p.partySize,
      coarseDestinationLabel: p.coarseDestinationLabel,
      dispatchConsentGranted: p.dispatchConsentGranted,
    }));

  return {
    id: String(r._id),
    requestCode: r.requestCode,
    dataMode: r.dataMode,
    requestType: r.requestType,
    sourceProposalId: r.sourceProposalId ? String(r.sourceProposalId) : null,
    corridorId: r.corridorId,
    pickupStationCode: r.pickupStationCode,
    pickupZoneCode: r.pickupZoneCode,
    pickupZoneReviewStatus: r.pickupZoneReviewStatus,
    isSimulatedZoneFallback: r.isSimulatedZoneFallback,
    requiredSeats: r.requiredSeats,
    vehicleCategory: r.vehicleCategory,
    status: r.status,
    active: r.active,
    version: r.version,
    requestedDepartureUtc: r.requestedDepartureUtc,
    expiresAtUtc: r.expiresAtUtc,
    assignedRideId: r.assignedRideId ? String(r.assignedRideId) : null,
    closedReason: r.closedReason ?? null,
    fareSnapshot: r.fareSnapshot,
    selfParty: selfParty
      ? {
          partySize: selfParty.partySize,
          coarseDestinationLabel: selfParty.coarseDestinationLabel,
          soloEstimatedPaise: selfParty.soloEstimatedPaise,
          acceptedSharePaise: selfParty.acceptedSharePaise,
          dispatchConsentGranted: selfParty.dispatchConsentGranted,
          dispatchConsentedAtUtc: selfParty.dispatchConsentedAtUtc ?? null,
        }
      : null,
    coPartiesSummary: coParties,
    consentedPartiesCount: participants.filter((p) => p.dispatchConsentGranted).length,
    totalPartiesCount: participants.length,
    disclaimer:
      r.dataMode === "SIMULATED"
        ? "Simulated ride coordination only — no actual commercial vehicle dispatch or payment due."
        : "Operational estimate subject to pickup verification.",
  };
}

export async function sanitizeRideForActor(params: {
  ride: IRide | Record<string, unknown>;
  participants: Array<IRideParticipant | Record<string, unknown>>;
  viewerUserId: string;
  viewerRole: string;
}) {
  const r =
    "toObject" in params.ride && typeof params.ride.toObject === "function"
      ? params.ride.toObject()
      : params.ride;

  const isAssignedDriver =
    params.viewerRole === "driver" && String(r.driverUserId) === params.viewerUserId;
  const isAdmin = params.viewerRole === "admin";

  const selfParticipant =
    params.participants.find((p) => String(p.passengerUserId) === params.viewerUserId) ?? null;

  const activeConfirmation =
    selfParticipant && !isAssignedDriver && !isAdmin
      ? await PickupConfirmationModel.findOne({
          rideId: r._id,
          rideParticipantId: String(selfParticipant._id),
        })
          .select("consumedAtUtc expiresAtUtc attemptCount maxAttempts lockoutUntilUtc issuedAtUtc")
          .lean()
      : null;

  const sanitizedParticipants = params.participants.map((p, idx) => {
    const isSelf = String(p.passengerUserId) === params.viewerUserId;
    return {
      id: String(p._id),
      isSelf,
      passengerLabel: isSelf
        ? "You"
        : isAssignedDriver
          ? `Passenger Party ${String.fromCharCode(65 + idx)}`
          : isAdmin
            ? `Party ${String.fromCharCode(65 + idx)}`
            : `Co-rider ${String.fromCharCode(65 + idx)}`,
      partySize: p.partySize,
      coarseDestinationLabel: p.coarseDestinationLabel,
      dropoffStopIndex: p.dropoffStopIndex,
      estimatedFarePaise: r.routingProvenance !== "station_pickup_only" && (isSelf || isAdmin || isAssignedDriver) ? p.estimatedFarePaise : null,
      status: p.status,
      boardedAtUtc: p.boardedAtUtc ?? null,
      droppedOffAtUtc: p.droppedOffAtUtc ?? null,
      terminalReason: p.terminalReason ?? null,
    };
  });

  const stops = ((r.itineraryStops as IRide["itineraryStops"]) || []).map((s) => ({
    stopIndex: s.stopIndex,
    action: s.action,
    displayLabel: s.displayLabel,
    distanceFromPrevMeters: s.distanceFromPrevMeters,
    onboardSeatsAfter: s.onboardSeatsAfter,
    status: s.status,
    reachedAtUtc: s.reachedAtUtc ?? null,
  }));

  return {
    id: String(r._id),
    rideCode: r.rideCode,
    rideRequestId: String(r.rideRequestId),
    dataMode: r.dataMode,
    rideType: r.rideType,
    corridorId: r.corridorId,
    pickupStationCode: r.pickupStationCode,
    pickupZoneCode: r.pickupZoneCode,
    pickupZoneReviewStatus: r.pickupZoneReviewStatus,
    isSimulatedZoneFallback: r.isSimulatedZoneFallback,
    driverDisplayName: r.driverDisplayName,
    vehicleCategory: r.vehicleCategory,
    vehicleRegistrationDisplay: r.vehicleRegistrationDisplay,
    vehicleSeatingCapacity: r.vehicleSeatingCapacity,
    requiredSeats: r.requiredSeats,
    status: r.status,
    active: r.active,
    aggregateVersion: r.aggregateVersion,
    itineraryStops: stops,
    totalEstimatedFarePaise: isAdmin || isAssignedDriver ? r.totalEstimatedFarePaise : null,
    currency: r.currency,
    farePolicyVersionTag: r.farePolicyVersionTag,
    isFictionalSimulationTariff: r.isFictionalSimulationTariff,
    routingProviderId: r.routingProviderId,
    routingProvenance: r.routingProvenance,
    routingDisclaimer: r.routingDisclaimer,
    totalDistanceMeters: r.totalDistanceMeters,
    totalDurationMinutes: r.totalDurationMinutes,
    latestDriverLocation:
      r.active && r.latestDriverLocation ? r.latestDriverLocation : null,
    assignedAtUtc: r.assignedAtUtc,
    enRouteAtUtc: r.enRouteAtUtc ?? null,
    arrivedAtUtc: r.arrivedAtUtc ?? null,
    boardingStartedAtUtc: r.boardingStartedAtUtc ?? null,
    startedAtUtc: r.startedAtUtc ?? null,
    completedAtUtc: r.completedAtUtc ?? null,
    cancelledAtUtc: r.cancelledAtUtc ?? null,
    interruptedAtUtc: r.interruptedAtUtc ?? null,
    terminalReasonCode: r.terminalReasonCode ?? null,
    terminalReasonNote: r.terminalReasonNote ?? null,
    pickupConfirmationMeta: activeConfirmation
      ? {
          issued: true,
          consumed: Boolean(activeConfirmation.consumedAtUtc),
          expiresAtUtc: activeConfirmation.expiresAtUtc,
          attemptCount: activeConfirmation.attemptCount,
          maxAttempts: activeConfirmation.maxAttempts,
          lockedOut:
            Boolean(activeConfirmation.lockoutUntilUtc) &&
            new Date(activeConfirmation.lockoutUntilUtc!).getTime() > Date.now(),
        }
      : selfParticipant
        ? {
            issued: false,
            consumed: false,
            expiresAtUtc: null,
            attemptCount: 0,
            maxAttempts: 5,
            lockedOut: false,
          }
        : null,
    participants: sanitizedParticipants,
    disclaimer:
      r.dataMode === "SIMULATED"
        ? "Simulated ride coordination only — no live vehicle dispatched and no payment due."
        : "Operational simulated/pilot record — estimates are not payable invoices.",
  };
}

export async function releaseAssociatedPoolHold(params: {
  sourcePoolHoldId?: mongoose.Types.ObjectId | null;
  sourceProposalId?: mongoose.Types.ObjectId | null;
  reason: string;
  closeProposalAs?: "cancelled" | "expired" | null;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  if (params.sourcePoolHoldId) {
    const released = await PoolingCapacityHoldModel.findOneAndUpdate(
      { _id: params.sourcePoolHoldId, active: true },
      {
        $set: {
          status: params.closeProposalAs === "expired" ? "expired" : "released",
          active: false,
          releasedAtUtc: nowUtc,
          releaseReason: params.reason,
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (released) {
      await PoolingCapacityPoolModel.findOneAndUpdate(
        {
          poolKey: released.poolKey,
          dataMode: released.dataMode,
          activeReservedSeats: { $gte: released.seatsReserved },
        },
        {
          $inc: { activeReservedSeats: -released.seatsReserved, version: 1 },
          $set: { updatedAtUtc: nowUtc },
        }
      );
      if (params.closeProposalAs) {
        await PoolingIntentModel.updateMany(
          { _id: { $in: released.intentIds }, state: "committed" },
          {
            $set: {
              state: params.closeProposalAs,
              active: false,
              cancelledAtUtc: params.closeProposalAs === "cancelled" ? nowUtc : null,
              cancelReason: params.reason,
            },
            $inc: { intentVersion: 1 },
          }
        );
      }
    }
  }
  if (params.sourceProposalId && params.closeProposalAs) {
    await PoolingProposalModel.updateOne(
      { _id: params.sourceProposalId, active: true },
      {
        $set: {
          state: params.closeProposalAs,
          active: false,
          closedReason: params.reason,
        },
      }
    );
  }
}

export async function reconcileExpiredRidesAndOffers(
  nowUtc: Date = new Date()
): Promise<{
  expiredOffers: number;
  expiredRequests: number;
  closedChatThreads: number;
}> {
  const staleOffers = await DriverOfferModel.find({
    active: true,
    expiresAtUtc: { $lte: nowUtc },
  }).limit(25);

  let expiredOffers = 0;
  for (const off of staleOffers) {
    const flipped = await DriverOfferModel.findOneAndUpdate(
      { _id: off._id, active: true, status: "pending" },
      {
        $set: {
          status: "expired",
          active: false,
          respondedAtUtc: nowUtc,
          declineReason: "Offer response timeout elapsed.",
        },
      },
      { new: true }
    );
    if (flipped) {
      expiredOffers += 1;
      await RideRequestModel.updateOne(
        {
          _id: flipped.rideRequestId,
          active: true,
          status: "offer_pending",
        },
        {
          $set: { status: "searching" },
          $addToSet: { rejectedDriverProfileIds: flipped.driverProfileId },
          $inc: { version: 1, offerRoundsCompleted: 1 },
        }
      );
      await appendRideEvent({
        eventKey: `offer-exp-${flipped._id}`,
        rideRequestId: flipped.rideRequestId,
        dataMode: flipped.dataMode,
        aggregateVersion: 1,
        eventType: "offer.expired",
        actorRole: "system",
        stationCode: flipped.pickupStationCode,
        zoneCode: flipped.pickupZoneCode,
        reasonCode: "OFFER_TIMEOUT",
        safeSummary: `Driver offer ${flipped.offerCode} expired cleanly.`,
        nowUtc,
      });
    }
  }

  const staleRequests = await RideRequestModel.find({
    active: true,
    expiresAtUtc: { $lte: nowUtc },
    status: { $in: ["awaiting_dispatch_consent", "searching", "offer_pending"] },
  }).limit(25);

  let expiredRequests = 0;
  for (const reqDoc of staleRequests) {
    const flipped = await RideRequestModel.findOneAndUpdate(
      { _id: reqDoc._id, active: true },
      {
        $set: {
          status: "expired",
          active: false,
          closedReason: "Ride coordination request window expired.",
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (flipped) {
      expiredRequests += 1;
      await DriverOfferModel.updateMany(
        { rideRequestId: flipped._id, active: true },
        {
          $set: {
            status: "expired",
            active: false,
            respondedAtUtc: nowUtc,
            declineReason: "Parent ride request expired.",
          },
        }
      );
      await releaseAssociatedPoolHold({
        sourcePoolHoldId: flipped.sourcePoolHoldId,
        sourceProposalId: flipped.sourceProposalId,
        reason: "Phase 8 ride request expired prior to driver assignment.",
        closeProposalAs: "expired",
        nowUtc,
      });
      await syncCommuteOccurrencesForRideRequest({
        rideRequestId: flipped._id as mongoose.Types.ObjectId,
        outcome: "expired",
        reason: "Downstream ride request expired prior to driver assignment.",
        nowUtc,
      });
      await appendRideEvent({
        eventKey: `req-exp-${flipped._id}`,
        rideRequestId: flipped._id,
        dataMode: flipped.dataMode,
        aggregateVersion: flipped.version,
        eventType: "request.expired",
        actorRole: "system",
        stationCode: flipped.pickupStationCode,
        zoneCode: flipped.pickupZoneCode,
        reasonCode: "REQUEST_TTL_EXPIRED",
        safeSummary: `Ride request ${flipped.requestCode} expired before assignment.`,
        nowUtc,
      });
      emitRideScopedUpdate({
        recipientUserIds: flipped.participants.map((p) => p.passengerUserId),
        eventName: "ride.request.updated",
        rideRequestId: flipped._id,
        status: "expired",
        aggregateVersion: flipped.version,
        dataMode: flipped.dataMode,
        nowUtc,
      });
    }
  }

  // Close stale open chat threads belonging to terminated rides after retention grace
  const openThreads = await ChatThreadModel.find({ status: "open" }).limit(25);
  let closedChatThreads = 0;
  for (const th of openThreads) {
    const ride = await RideModel.findById(th.rideId)
      .select("active completedAtUtc cancelledAtUtc interruptedAtUtc")
      .lean();
    if (!ride || !ride.active) {
      const closedAt = ride?.completedAtUtc ?? ride?.cancelledAtUtc ?? ride?.interruptedAtUtc ?? nowUtc;
      if (nowUtc.getTime() - new Date(closedAt).getTime() >= 1800_000) {
        await ChatThreadModel.updateOne(
          { _id: th._id, status: "open" },
          { $set: { status: "closed", closedAtUtc: nowUtc } }
        );
        closedChatThreads += 1;
      }
    }
  }

  // Keep driver availability clean if offline/expired
  await DriverAvailabilityModel.updateMany(
    {
      status: { $in: ["available", "repositioning", "temporarily_unavailable"] },
      expiresAtUtc: { $lte: nowUtc },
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
    }
  );

  return { expiredOffers, expiredRequests, closedChatThreads };
}
