import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import { ChatMessageModel } from "../../models/ChatMessage.model.js";
import { ChatThreadModel } from "../../models/ChatThread.model.js";
import { DriverOfferModel } from "../../models/DriverOffer.model.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { NotificationModel } from "../../models/Notification.model.js";
import { OperatorMembershipModel } from "../../models/OperatorMembership.model.js";
import { RideModel } from "../../models/Ride.model.js";
import { RideParticipantModel } from "../../models/RideParticipant.model.js";
import { RideRequestModel } from "../../models/RideRequest.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { AuditLogModel } from "../../models/AuditLog.model.js";
import {
  appendRideEvent,
  emitRideScopedUpdate,
  reconcileExpiredRidesAndOffers,
  releaseAssociatedPoolHold,
} from "./rideHelpers.js";
import {
  evaluateRealRideGate,
  getOrCreateActiveRidePolicy,
} from "./ridePolicy.service.js";

function escapeUnsafeText(text: string): string {
  return text.replace(/<[^>]*>/g, "").trim();
}

export async function listRideChatMessages(params: {
  rideId: string;
  viewerUserId: string;
  viewerRole: string;
  passengerPartyUserId?: string;
  beforeUtc?: string;
  limit?: number;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.rideId)) {
    throw new AppError("Invalid ride identifier.", 400, "INVALID_ID");
  }
  const ride = await RideModel.findById(params.rideId).lean();
  if (!ride) {
    throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");
  }

  let targetPassengerId: string | null = null;
  if (params.viewerRole === "passenger") {
    targetPassengerId = params.viewerUserId;
  } else if (params.viewerRole === "driver") {
    if (String(ride.driverUserId) !== params.viewerUserId) {
      throw new AppError("Forbidden.", 403, "FORBIDDEN_RIDE_CHAT");
    }
    if (params.passengerPartyUserId) {
      targetPassengerId = params.passengerPartyUserId;
    } else {
      const firstThread = await ChatThreadModel.findOne({ rideId: ride._id })
        .sort({ createdAt: 1 })
        .lean();
      targetPassengerId = firstThread ? String(firstThread.passengerUserId) : null;
    }
  } else {
    throw new AppError(
      "Administrators and operators do not browse private ride chat feeds.",
      403,
      "FORBIDDEN_RIDE_CHAT"
    );
  }

  if (!targetPassengerId) {
    return { thread: null, messages: [] };
  }

  const thread = await ChatThreadModel.findOne({
    rideId: ride._id,
    passengerUserId: targetPassengerId,
  }).lean();

  if (!thread) {
    throw new AppError(
      "Chat thread is unavailable for this ride participant.",
      403,
      "FORBIDDEN_RIDE_CHAT"
    );
  }

  const allThreadsForRide =
    params.viewerRole === "driver"
      ? await ChatThreadModel.find({ rideId: ride._id })
          .select("passengerUserId status")
          .lean()
      : [];

  const msgFilter: Record<string, unknown> = { threadId: thread._id };
  if (params.beforeUtc) {
    msgFilter.sentAtUtc = { $lt: new Date(params.beforeUtc) };
  }

  const messages = await ChatMessageModel.find(msgFilter)
    .sort({ sentAtUtc: -1 })
    .limit(Math.min(Math.max(params.limit ?? 30, 1), 50))
    .lean();

  return {
    thread: {
      id: String(thread._id),
      rideId: String(thread.rideId),
      passengerUserId: String(thread.passengerUserId),
      status: thread.status,
      closedAtUtc: thread.closedAtUtc ?? null,
    },
    availablePartyThreads: allThreadsForRide.map((t, idx) => ({
      passengerUserId: String(t.passengerUserId),
      label: `Passenger Party ${String.fromCharCode(65 + idx)}`,
      status: t.status,
    })),
    messages: messages.reverse().map((m) => ({
      id: String(m._id),
      senderRole: m.senderRole,
      senderIsSelf: String(m.senderUserId) === params.viewerUserId,
      messageType: m.messageType,
      body: m.body,
      sentAtUtc: m.sentAtUtc,
    })),
  };
}

export async function sendRideChatMessage(params: {
  rideId: string;
  senderUserId: string;
  senderRole: "passenger" | "driver";
  body: string;
  messageType?: "text" | "preset";
  passengerPartyUserId?: string;
  clientMessageId?: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  if (!mongoose.Types.ObjectId.isValid(params.rideId)) {
    throw new AppError("Invalid ride identifier.", 400, "INVALID_ID");
  }
  const ride = await RideModel.findById(params.rideId);
  if (!ride) {
    throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");
  }

  const policy = await getOrCreateActiveRidePolicy();
  const closedAt = ride.completedAtUtc ?? ride.cancelledAtUtc ?? ride.interruptedAtUtc;
  if (
    !ride.active &&
    closedAt &&
    nowUtc.getTime() - closedAt.getTime() > policy.chatGraceSeconds * 1000
  ) {
    throw new AppError(
      "Chat window has closed after ride termination.",
      409,
      "CHAT_WINDOW_CLOSED"
    );
  }

  const cleanedBody = escapeUnsafeText(params.body);
  if (!cleanedBody || cleanedBody.length > 500) {
    throw new AppError(
      "Message text must be between 1 and 500 plain-text characters.",
      400,
      "INVALID_CHAT_MESSAGE"
    );
  }

  let targetPassengerId: string;
  let recipientUserId: string;

  if (params.senderRole === "passenger") {
    targetPassengerId = params.senderUserId;
    recipientUserId = String(ride.driverUserId);
  } else {
    if (String(ride.driverUserId) !== params.senderUserId) {
      throw new AppError("Forbidden.", 403, "FORBIDDEN_RIDE_CHAT");
    }
    if (!params.passengerPartyUserId) {
      const onlyThread = await ChatThreadModel.findOne({ rideId: ride._id }).lean();
      if (!onlyThread) {
        throw new AppError("Target party thread not found.", 404, "CHAT_THREAD_NOT_FOUND");
      }
      targetPassengerId = String(onlyThread.passengerUserId);
    } else {
      targetPassengerId = params.passengerPartyUserId;
    }
    recipientUserId = targetPassengerId;
  }

  const thread = await ChatThreadModel.findOne({
    rideId: ride._id,
    passengerUserId: targetPassengerId,
  });
  if (!thread) {
    throw new AppError("You do not belong to this private ride thread.", 403, "FORBIDDEN_RIDE_CHAT");
  }
  if (thread.status === "closed") {
    throw new AppError("Chat thread is closed.", 409, "CHAT_WINDOW_CLOSED");
  }

  if (params.clientMessageId) {
    const existing = await ChatMessageModel.findOne({
      threadId: thread._id,
      senderUserId: params.senderUserId,
      clientMessageId: params.clientMessageId,
    }).lean();
    if (existing) {
      return {
        message: {
          id: String(existing._id),
          senderRole: existing.senderRole,
          senderIsSelf: true,
          messageType: existing.messageType,
          body: existing.body,
          sentAtUtc: existing.sentAtUtc,
        },
        idempotentReplay: true,
      };
    }
  }

  const message = await ChatMessageModel.create({
    threadId: thread._id,
    rideId: ride._id,
    senderUserId: params.senderUserId,
    senderRole: params.senderRole,
    dataMode: ride.dataMode,
    messageType: params.messageType ?? "text",
    body: cleanedBody,
    clientMessageId: params.clientMessageId ?? null,
    sentAtUtc: nowUtc,
    retentionUntilUtc: new Date(nowUtc.getTime() + 90 * 24 * 60 * 60_000),
  });

  emitRideScopedUpdate({
    recipientUserIds: [params.senderUserId, recipientUserId],
    eventName: "ride.message.created",
    rideId: ride._id,
    rideRequestId: ride.rideRequestId,
    status: ride.status,
    aggregateVersion: ride.aggregateVersion,
    dataMode: ride.dataMode,
    nowUtc,
  });

  return {
    message: {
      id: String(message._id),
      senderRole: message.senderRole,
      senderIsSelf: true,
      messageType: message.messageType,
      body: message.body,
      sentAtUtc: message.sentAtUtc,
    },
    idempotentReplay: false,
  };
}

export async function listMyNotifications(userId: string, unreadOnly = false) {
  const filter: Record<string, unknown> = { userId };
  if (unreadOnly) filter.readAtUtc = null;
  const [items, unreadCount] = await Promise.all([
    NotificationModel.find(filter).sort({ createdAt: -1 }).limit(30).lean(),
    NotificationModel.countDocuments({ userId, readAtUtc: null }),
  ]);
  return {
    unreadCount,
    notifications: items.map((n) => ({
      id: String(n._id),
      category: n.category,
      dataMode: n.dataMode,
      isSimulated: n.isSimulated,
      title: n.title,
      body: n.body,
      deepLink: n.deepLink ?? null,
      rideId: n.rideId ? String(n.rideId) : null,
      readAtUtc: n.readAtUtc ?? null,
      createdAt: n.createdAt,
    })),
  };
}

export async function markNotificationRead(userId: string, notificationId: string) {
  if (!mongoose.Types.ObjectId.isValid(notificationId)) {
    throw new AppError("Invalid notification ID.", 400, "INVALID_ID");
  }
  const updated = await NotificationModel.findOneAndUpdate(
    { _id: notificationId, userId },
    { $set: { readAtUtc: new Date() } },
    { new: true }
  ).lean();
  if (!updated) {
    throw new AppError("Notification not found.", 404, "NOTIFICATION_NOT_FOUND");
  }
  return updated;
}

export async function markAllNotificationsRead(userId: string) {
  await NotificationModel.updateMany(
    { userId, readAtUtc: null },
    { $set: { readAtUtc: new Date() } }
  );
  return { ok: true };
}

export async function getOperatorRidesOverview(operatorId: string) {
  const gate = await evaluateRealRideGate();
  const dataMode = gate.effectiveMode;

  const orgDrivers = await DriverProfileModel.find({
    operatorId,
    verificationStatus: "approved",
  })
    .select("_id")
    .lean();
  const driverIds = orgDrivers.map((d) => d._id);

  const [statusAgg, recentRides, activeOffersCount] = await Promise.all([
    RideModel.aggregate([
      { $match: { dataMode, operatorId: new mongoose.Types.ObjectId(operatorId) } },
      { $group: { _id: "$status", count: { $sum: 1 }, totalSeats: { $sum: "$requiredSeats" } } },
    ]),
    RideModel.find({
      dataMode,
      operatorId: new mongoose.Types.ObjectId(operatorId),
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .select("rideCode rideType pickupStationCode pickupZoneCode requiredSeats status assignedAtUtc completedAtUtc terminalReasonCode")
      .lean(),
    DriverOfferModel.countDocuments({
      dataMode,
      active: true,
      driverProfileId: { $in: driverIds },
    }),
  ]);

  return {
    operatorId,
    dataMode,
    realOperationalEnabled: gate.realOperationalEnabled,
    eligibleOrgDriversCount: driverIds.length,
    activeOffersCount,
    ridesByStatus: statusAgg.map((s) => ({
      status: String(s._id),
      count: Number(s.count),
      totalSeats: Number(s.totalSeats),
    })),
    recentOrgRidesSummary: recentRides.map((r) => ({
      rideCode: r.rideCode,
      rideType: r.rideType,
      pickupStationCode: r.pickupStationCode,
      pickupZoneCode: r.pickupZoneCode,
      requiredSeats: r.requiredSeats,
      status: r.status,
      assignedAtUtc: r.assignedAtUtc,
      completedAtUtc: r.completedAtUtc ?? null,
      terminalReasonCode: r.terminalReasonCode ?? null,
    })),
    privacyNotice:
      "Organization-scoped aggregate metrics only. Independent drivers outside this operator, private passenger coordinates, and chat contents are omitted.",
    earningsNotice:
      "No operator billing, commission settlement, or actual fare payouts operate in Phase 8.",
  };
}

export async function getAdminRidesDiagnostics() {
  const reconciled = await reconcileExpiredRidesAndOffers();
  const policy = await getOrCreateActiveRidePolicy();
  const gate = await evaluateRealRideGate(policy);

  const [requestCounts, rideCounts, activeOffers, activeRequests, recentRides, recentAudits] =
    await Promise.all([
      RideRequestModel.aggregate([
        { $group: { _id: { dataMode: "$dataMode", status: "$status" }, count: { $sum: 1 } } },
      ]),
      RideModel.aggregate([
        { $group: { _id: { dataMode: "$dataMode", status: "$status" }, count: { $sum: 1 } } },
      ]),
      DriverOfferModel.find({ active: true })
        .sort({ createdAt: -1 })
        .limit(10)
        .select("offerCode rideRequestId pickupStationCode pickupZoneCode status expiresAtUtc roundNumber")
        .lean(),
      RideRequestModel.find({ active: true })
        .sort({ createdAt: -1 })
        .limit(15)
        .select("requestCode requestType pickupStationCode pickupZoneCode requiredSeats status dataMode expiresAtUtc offerRoundsCompleted")
        .lean(),
      RideModel.find()
        .sort({ createdAt: -1 })
        .limit(15)
        .select("rideCode rideType dataMode pickupStationCode pickupZoneCode requiredSeats status aggregateVersion assignedAtUtc completedAtUtc terminalReasonCode")
        .lean(),
      AuditLogModel.find({
        targetResource: { $in: ["Rides", "RideRequests", "RidePolicyVersions", "DriverOffers"] },
      })
        .sort({ timestampUtc: -1 })
        .limit(15)
        .lean(),
    ]);

  return {
    gate,
    policy,
    reconciled,
    requestCounts,
    rideCounts,
    activeOffers: activeOffers.map((o) => ({
      id: String(o._id),
      offerCode: o.offerCode,
      pickupStationCode: o.pickupStationCode,
      pickupZoneCode: o.pickupZoneCode,
      roundNumber: o.roundNumber,
      expiresAtUtc: o.expiresAtUtc,
    })),
    activeRequests: activeRequests.map((rq) => ({
      id: String(rq._id),
      requestCode: rq.requestCode,
      requestType: rq.requestType,
      dataMode: rq.dataMode,
      pickupStationCode: rq.pickupStationCode,
      pickupZoneCode: rq.pickupZoneCode,
      requiredSeats: rq.requiredSeats,
      status: rq.status,
      expiresAtUtc: rq.expiresAtUtc,
    })),
    recentRides: recentRides.map((rd) => ({
      id: String(rd._id),
      rideCode: rd.rideCode,
      rideType: rd.rideType,
      dataMode: rd.dataMode,
      pickupStationCode: rd.pickupStationCode,
      pickupZoneCode: rd.pickupZoneCode,
      requiredSeats: rd.requiredSeats,
      status: rd.status,
      aggregateVersion: rd.aggregateVersion,
      assignedAtUtc: rd.assignedAtUtc,
      completedAtUtc: rd.completedAtUtc ?? null,
      terminalReasonCode: rd.terminalReasonCode ?? null,
    })),
    recentAudits,
  };
}

export async function adminCancelUnboardedRequest(params: {
  requestId: string;
  adminUserId: string;
  reason: string;
  correlationId?: string;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.requestId)) {
    throw new AppError("Invalid request ID.", 400, "INVALID_ID");
  }
  const nowUtc = new Date();
  const reqDoc = await RideRequestModel.findById(params.requestId);
  if (!reqDoc || !reqDoc.active || reqDoc.status === "assigned") {
    throw new AppError(
      "Only unassigned active requests may be cancelled here.",
      409,
      "REQUEST_NOT_CANCELLABLE"
    );
  }
  reqDoc.status = "cancelled";
  reqDoc.active = false;
  reqDoc.version += 1;
  reqDoc.closedReason = `Admin cancelled: ${params.reason}`;
  await reqDoc.save();

  await DriverOfferModel.updateMany(
    { rideRequestId: reqDoc._id, active: true },
    { $set: { status: "cancelled", active: false, respondedAtUtc: nowUtc } }
  );
  await releaseAssociatedPoolHold({
    sourcePoolHoldId: reqDoc.sourcePoolHoldId,
    sourceProposalId: reqDoc.sourceProposalId,
    reason: `Admin cancelled unboarded request: ${params.reason}`,
    closeProposalAs: "cancelled",
    nowUtc,
  });
  await appendRideEvent({
    rideRequestId: reqDoc._id,
    dataMode: reqDoc.dataMode,
    aggregateVersion: reqDoc.version,
    eventType: "request.cancelled",
    actorUserId: params.adminUserId,
    actorRole: "admin",
    stationCode: reqDoc.pickupStationCode,
    zoneCode: reqDoc.pickupZoneCode,
    reasonCode: "ADMIN_CANCELLED",
    safeSummary: `Administrator cancelled unboarded request ${reqDoc.requestCode}.`,
    nowUtc,
  });
  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: "ADMIN_RIDE_REQUEST_CANCELLED",
    targetResource: "RideRequests",
    targetId: String(reqDoc._id),
    safeMetadata: { reason: params.reason },
    correlationId: params.correlationId,
    result: "success",
  });
  emitRideScopedUpdate({
    recipientUserIds: reqDoc.participants.map((p) => p.passengerUserId),
    eventName: "ride.request.updated",
    rideRequestId: reqDoc._id,
    status: "cancelled",
    aggregateVersion: reqDoc.version,
    dataMode: reqDoc.dataMode,
    nowUtc,
  });
  return reqDoc;
}

export async function adminExpireStaleOffer(params: {
  offerId: string;
  adminUserId: string;
  reason: string;
  correlationId?: string;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.offerId)) {
    throw new AppError("Invalid offer ID.", 400, "INVALID_ID");
  }
  const nowUtc = new Date();
  const offer = await DriverOfferModel.findOneAndUpdate(
    { _id: params.offerId, active: true, status: "pending" },
    {
      $set: {
        status: "expired",
        active: false,
        respondedAtUtc: nowUtc,
        declineReason: `Admin expired: ${params.reason}`,
      },
    },
    { new: true }
  );
  if (!offer) {
    throw new AppError("Active pending offer not found.", 404, "OFFER_NOT_FOUND");
  }
  await RideRequestModel.updateOne(
    { _id: offer.rideRequestId, active: true, status: "offer_pending" },
    { $set: { status: "searching" }, $addToSet: { rejectedDriverProfileIds: offer.driverProfileId }, $inc: { version: 1 } }
  );
  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: "ADMIN_DRIVER_OFFER_EXPIRED",
    targetResource: "DriverOffers",
    targetId: String(offer._id),
    safeMetadata: { reason: params.reason },
    correlationId: params.correlationId,
    result: "success",
  });
  return offer;
}

export async function adminFlagRideForSupport(params: {
  rideId: string;
  adminUserId: string;
  reason: string;
  markInterrupted?: boolean;
  correlationId?: string;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.rideId)) {
    throw new AppError("Invalid ride ID.", 400, "INVALID_ID");
  }
  const nowUtc = new Date();
  const ride = await RideModel.findById(params.rideId);
  if (!ride) {
    throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");
  }
  ride.supportFlaggedAtUtc = nowUtc;
  ride.supportNotes = params.reason;
  if (params.markInterrupted && ride.active) {
    ride.status = "interrupted";
    ride.active = false;
    ride.interruptedAtUtc = nowUtc;
    ride.terminalReasonCode = "ADMIN_SUPPORT_INTERRUPTED";
    ride.terminalReasonNote = params.reason;
    ride.aggregateVersion += 1;
    await RideParticipantModel.updateMany(
      { rideId: ride._id, active: true },
      { $set: { active: false, terminalReason: `Admin interrupted: ${params.reason}` } }
    );
    await ChatThreadModel.updateMany(
      { rideId: ride._id, status: "open" },
      { $set: { status: "closed", closedAtUtc: nowUtc } }
    );
  }
  await ride.save();

  await appendRideEvent({
    rideId: ride._id,
    rideRequestId: ride.rideRequestId,
    dataMode: ride.dataMode,
    aggregateVersion: ride.aggregateVersion,
    eventType: params.markInterrupted ? "ride.interrupted" : "ride.admin_flagged",
    actorUserId: params.adminUserId,
    actorRole: "admin",
    stationCode: ride.pickupStationCode,
    zoneCode: ride.pickupZoneCode,
    reasonCode: params.markInterrupted ? "ADMIN_SUPPORT_INTERRUPTED" : "SUPPORT_FLAG",
    safeSummary: `Administrator ${params.markInterrupted ? "interrupted" : "flagged"} ride ${ride.rideCode}.`,
    nowUtc,
  });

  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: params.markInterrupted ? "ADMIN_RIDE_INTERRUPTED" : "ADMIN_RIDE_SUPPORT_FLAG",
    targetResource: "Rides",
    targetId: String(ride._id),
    safeMetadata: { reason: params.reason },
    correlationId: params.correlationId,
    result: "success",
  });

  const parts = await RideParticipantModel.find({ rideId: ride._id }).select("passengerUserId").lean();
  emitRideScopedUpdate({
    recipientUserIds: [ride.driverUserId, ...parts.map((p) => p.passengerUserId)],
    eventName: "ride.status.updated",
    rideId: ride._id,
    rideRequestId: ride.rideRequestId,
    status: ride.status,
    aggregateVersion: ride.aggregateVersion,
    dataMode: ride.dataMode,
    nowUtc,
  });

  return ride;
}

export async function getRideDataStatus() {
  const policy = await getOrCreateActiveRidePolicy();
  const gate = await evaluateRealRideGate(policy);
  return {
    dataMode: gate.effectiveMode,
    realOperationalEnabled: gate.realOperationalEnabled,
    policyVersion: policy.versionTag,
    blockingReasons: gate.blockingReasons,
    routingProviderMode: env.ROUTING_PROVIDER_MODE,
    serverTimestampUtc: new Date().toISOString(),
  };
}

export async function getPhase9HandoffContract() {
  const policy = await getOrCreateActiveRidePolicy();
  const gate = await evaluateRealRideGate(policy);
  return {
    contractVersion: "1.0.0",
    phaseProduced: 8,
    phaseConsumedBy: 9,
    purpose:
      "Versioned handoff contract for Phase 9 recurring commute wave generation into Phase 8 ride requests and pooling proposals.",
    dataMode: gate.effectiveMode,
    realOperationalEnabled: gate.realOperationalEnabled,
    scheduleGenerationRequirements: {
      deduplicationKeyPattern: "{scheduledCommuteId}:{serviceDateIst}:{direction}",
      idempotencyRequired: true,
      consentRule:
        "Recurring commuters must opt in per scheduled wave or explicitly pre-authorize window execution; never bypass quote review or capacity verification.",
      windowAlignmentMinutes: 15,
      targetDemandUnit: "distinct_new_ride_requests",
    },
    allowedEntryStates: ["awaiting_dispatch_consent", "searching"],
    prohibitedSyntheticLeakage: [
      "ScheduledCommutes SIMULATED wave generations MUST remain tagged dataMode='SIMULATED' and must NEVER feed REAL StationDemandObservations.",
      "Scheduled matches must never bypass Phase 6 Driver eligibility or Phase 8 PickupConfirmation boarding verification.",
    ],
    policyVersion: policy.versionTag,
  };
}

export async function checkOperatorExistsAndMember(operatorId: string, userId: string): Promise<boolean> {
  const [org, mem] = await Promise.all([
    MobilityOperatorModel.findOne({ _id: operatorId, ownerUserId: userId }).select("_id").lean(),
    OperatorMembershipModel.findOne({ operatorId, userId, status: "active" }).select("_id").lean(),
  ]);
  return Boolean(org || mem);
}
