import crypto from "node:crypto";
import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { RideModel } from "../../models/Ride.model.js";
import { RideParticipantModel } from "../../models/RideParticipant.model.js";
import {
  SafetyAssistanceEventModel,
  type SafetyAssistanceCategory,
} from "../../models/SafetyAssistanceEvent.model.js";
import { SafetyDeliveryModel } from "../../models/SafetyDelivery.model.js";
import { TrustedContactModel } from "../../models/TrustedContact.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { emitToUser } from "../../sockets/index.js";
import {
  evaluateExternalSafetyGate,
  SAFETY_RETENTION_MATRIX,
  VERIFIED_BENGALURU_EMERGENCY_GUIDANCE,
} from "./safetyPolicy.service.js";
import { checkSafetyIdempotency, saveSafetyIdempotency } from "./safetyTokens.service.js";

function sanitizeAssistanceEvent(
  ev: Record<string, unknown>,
  deliveries: Array<Record<string, unknown>>
) {
  return {
    id: String(ev._id),
    eventCode: ev.eventCode,
    dataMode: ev.dataMode,
    isSimulated: Boolean(ev.isSimulated),
    actorRole: ev.actorRole,
    rideId: ev.rideId ? String(ev.rideId) : null,
    category: ev.category,
    channelOutcome: ev.channelOutcome,
    status: ev.status,
    locationConsentGranted: Boolean(ev.locationConsentGranted),
    coarseStationCode: ev.coarseStationCode ?? null,
    notePlainText: ev.notePlainText ?? null,
    resolvedAtUtc: ev.resolvedAtUtc ?? null,
    resolutionNote: ev.resolutionNote ?? null,
    deliveries: deliveries.map((d) => ({
      id: String(d._id),
      channel: d.channel,
      destinationMasked: d.destinationMasked,
      purpose: d.purpose,
      status: d.status,
      attemptCount: Number(d.attemptCount ?? 0),
      expiresAtUtc: d.expiresAtUtc,
      errorCode: d.errorCode ?? null,
      honestDeliveryNotice:
        d.status === "simulated"
          ? "Simulated local drill preview only — no SMS or email was transmitted."
          : d.status === "unavailable"
            ? "External emergency/SMS provider is unconfigured and disabled."
            : `Delivery state: ${String(d.status)}.`,
    })),
    createdAt: ev.createdAt,
  };
}

export async function getPublicSafetyCapabilities() {
  const gate = await evaluateExternalSafetyGate();
  return {
    emergencyGuidance: VERIFIED_BENGALURU_EMERGENCY_GUIDANCE,
    retentionMatrix: SAFETY_RETENTION_MATRIX,
    externalDeliveryAllowed: gate.externalDeliveryAllowed,
    publicShareAllowed: gate.publicShareAllowed,
    privateAttachmentUploadSupported: gate.privateAttachmentUploadSupported,
    privateAttachmentBlocker: gate.privateAttachmentBlocker,
    effectiveMode: gate.effectiveMode,
    policyVersion: gate.policyVersion,
    deliveryBlockers: gate.deliveryBlockers,
    shareBlockers: gate.shareBlockers,
    honestyNotice:
      "MetroPulse is NOT an emergency response provider. Use 112 / 100 / 108 / 1091 / 1800-425-12345 directly from your phone dialer in urgent situations. Automated SMS, live responder dispatch, and public share hosting are disabled in this build.",
  };
}

export async function triggerSafetyAssistance(params: {
  actorUserId: string;
  actorRole: "passenger" | "driver";
  rideId?: string | null;
  category: SafetyAssistanceCategory;
  locationConsentGranted: boolean;
  coarseStationCode?: string | null;
  note?: string | null;
  trustedContactIds?: string[];
  idempotencyKey?: string;
  correlationId?: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const idem = await checkSafetyIdempotency({
    actorUserId: params.actorUserId,
    operation: "trigger_safety_assistance",
    idempotencyKey: params.idempotencyKey,
    payload: {
      rideId: params.rideId ?? null,
      category: params.category,
      locationConsentGranted: params.locationConsentGranted,
      coarseStationCode: params.coarseStationCode ?? null,
      trustedContactIds: params.trustedContactIds ?? [],
    },
  });
  if (idem.hit) {
    return {
      replayed: true,
      statusCode: idem.statusCode,
      ...idem.body,
    };
  }

  const gate = await evaluateExternalSafetyGate();
  let rideObjectId: mongoose.Types.ObjectId | null = null;
  let participantObjectId: mongoose.Types.ObjectId | null = null;
  let resolvedStationCode = params.locationConsentGranted && params.coarseStationCode
    ? params.coarseStationCode.trim().toUpperCase().slice(0, 24)
    : null;

  if (params.rideId) {
    if (!mongoose.Types.ObjectId.isValid(params.rideId)) {
      throw new AppError("Invalid ride ID.", 400, "INVALID_ID");
    }
    const ride = await RideModel.findById(params.rideId).lean();
    if (!ride || ride.dataMode !== "SIMULATED") {
      throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");
    }
    if (params.actorRole === "driver") {
      if (String(ride.driverUserId) !== String(params.actorUserId)) {
        throw new AppError("Access denied for this ride.", 403, "FORBIDDEN");
      }
    } else {
      const part = await RideParticipantModel.findOne({
        rideId: ride._id,
        passengerUserId: params.actorUserId,
      })
        .select("_id")
        .lean();
      if (!part) {
        throw new AppError("Access denied for this ride.", 403, "FORBIDDEN");
      }
      participantObjectId = part._id;
    }
    rideObjectId = ride._id;
    if (params.locationConsentGranted && !resolvedStationCode) {
      resolvedStationCode = ride.pickupStationCode;
    }
  }

  const eventCode = `AST-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
  const cleanNote = params.note ? sanitizePlainText(params.note).slice(0, 280) : null;
  const channelOutcome =
    gate.externalDeliveryAllowed ? "external_disabled" : "local_drill_recorded";

  const event = await SafetyAssistanceEventModel.create({
    eventCode,
    dataMode: "SIMULATED",
    isSimulated: true,
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    rideId: rideObjectId,
    participantId: participantObjectId,
    category: params.category,
    channelOutcome,
    status: "recorded",
    locationConsentGranted: Boolean(params.locationConsentGranted),
    coarseStationCode: params.locationConsentGranted ? resolvedStationCode : null,
    notePlainText: cleanNote,
    idempotencyKey: params.idempotencyKey ?? null,
    retentionExpiresAtUtc: new Date(nowUtc.getTime() + 90 * 86_400_000),
    version: 1,
  });

  const contactsQuery: Record<string, unknown> = {
    ownerUserId: params.actorUserId,
    active: true,
    ownerConsentToShare: true,
  };
  if (params.trustedContactIds && params.trustedContactIds.length > 0) {
    const validIds = params.trustedContactIds.filter((id) =>
      mongoose.Types.ObjectId.isValid(id)
    );
    contactsQuery._id = { $in: validIds };
  }
  const consentedContacts = params.trustedContactIds?.length ? await TrustedContactModel.find(contactsQuery).limit(5).lean() : [];

  const createdDeliveries: Array<Record<string, unknown>> = [];
  if (consentedContacts.length === 0) {
    const rec = await SafetyDeliveryModel.create({
      deliveryKey: `${eventCode}:static_guidance`,
      assistanceEventId: event._id,
      ownerUserId: params.actorUserId,
      dataMode: "SIMULATED",
      channel: "sms_disabled",
      trustedContactId: null,
      destinationMasked: "No external responder or consented SMS gateway",
      purpose: "assistance_preview",
      status: "unavailable",
      attemptCount: 0,
      consentGrantedAtUtc: nowUtc,
      expiresAtUtc: new Date(nowUtc.getTime() + 24 * 60 * 60_000),
      errorCode: "EXTERNAL_DELIVERY_DISABLED",
    });
    createdDeliveries.push(rec.toObject() as unknown as Record<string, unknown>);
  } else {
    for (const contact of consentedContacts) {
      const rec = await SafetyDeliveryModel.create({
        deliveryKey: `${eventCode}:contact:${String(contact._id)}`,
        assistanceEventId: event._id,
        ownerUserId: params.actorUserId,
        dataMode: "SIMULATED",
        channel:
          gate.effectiveMode === "SIMULATED"
            ? "in_app_drill"
            : contact.channelType === "phone"
              ? "sms_disabled"
              : "email_disabled",
        trustedContactId: contact._id,
        destinationMasked: `${contact.nickname} (${contact.contactMasked})`,
        purpose: "assistance_preview",
        status: gate.effectiveMode === "SIMULATED" ? "simulated" : "unavailable",
        attemptCount: 1,
        consentGrantedAtUtc: contact.ownerConsentedAtUtc ?? nowUtc,
        expiresAtUtc: new Date(nowUtc.getTime() + 24 * 60 * 60_000),
        errorCode:
          gate.effectiveMode === "SIMULATED" ? null : "EXTERNAL_DELIVERY_DISABLED",
      });
      createdDeliveries.push(rec.toObject() as unknown as Record<string, unknown>);
    }
  }

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    actionType: "SAFETY_ASSISTANCE_TRIGGERED",
    targetResource: "SafetyAssistanceEvents",
    targetId: String(event._id),
    safeMetadata: {
      eventCode,
      category: params.category,
      channelOutcome,
      deliveryCount: createdDeliveries.length,
    },
    correlationId: params.correlationId,
    result: "success",
  });

  emitToUser(params.actorUserId, "safety.assistance.updated", {
    eventId: String(event._id),
    eventCode,
    status: event.status,
    atUtc: nowUtc.toISOString(),
  });

  const payloadBody = {
    assistanceEvent: sanitizeAssistanceEvent(
      event.toObject() as unknown as Record<string, unknown>,
      createdDeliveries
    ),
    externalDelivered: false,
    recommendedDirectEmergencyCall: "112",
    emergencyGuidance: VERIFIED_BENGALURU_EMERGENCY_GUIDANCE,
    honestStatusMessage:
      "Simulated local assistance event logged. No SMS, email, or emergency service dispatch was sent externally; dial 112 directly if you need real help.",
  };

  await saveSafetyIdempotency({
    actorUserId: params.actorUserId,
    operation: "trigger_safety_assistance",
    idempotencyKey: params.idempotencyKey,
    requestHash: idem.requestHash,
    statusCode: 201,
    body: payloadBody,
  });

  return {
    replayed: false,
    statusCode: 201,
    ...payloadBody,
  };
}

export async function listMyAssistanceEvents(actorUserId: string) {
  const events = await SafetyAssistanceEventModel.find({ actorUserId })
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();
  const eventIds = events.map((e) => e._id);
  const deliveries =
    eventIds.length > 0
      ? await SafetyDeliveryModel.find({ assistanceEventId: { $in: eventIds } }).lean()
      : [];
  const byEvent = new Map<string, Array<Record<string, unknown>>>();
  for (const d of deliveries) {
    const key = String(d.assistanceEventId);
    const list = byEvent.get(key) ?? [];
    list.push(d as unknown as Record<string, unknown>);
    byEvent.set(key, list);
  }
  return events.map((e) =>
    sanitizeAssistanceEvent(
      e as unknown as Record<string, unknown>,
      byEvent.get(String(e._id)) ?? []
    )
  );
}

export async function resolveSafetyAssistanceEvent(params: {
  actorUserId: string;
  actorRole: string;
  eventId: string;
  resolutionNote?: string;
  correlationId?: string;
  nowUtc?: Date;
}) {
  if (!mongoose.Types.ObjectId.isValid(params.eventId)) {
    throw new AppError("Invalid assistance event ID.", 400, "INVALID_ID");
  }
  const nowUtc = params.nowUtc ?? new Date();
  const existing = await SafetyAssistanceEventModel.findById(params.eventId).lean();
  if (!existing) {
    throw new AppError("Safety assistance event not found.", 404, "ASSISTANCE_NOT_FOUND");
  }
  if (
    params.actorRole !== "admin" &&
    String(existing.actorUserId) !== String(params.actorUserId)
  ) {
    throw new AppError("Access denied.", 403, "FORBIDDEN");
  }

  const cleanNote = params.resolutionNote
    ? sanitizePlainText(params.resolutionNote).slice(0, 240)
    : "Marked resolved by reporter.";

  const updated = await SafetyAssistanceEventModel.findOneAndUpdate(
    { _id: existing._id, version: existing.version },
    {
      $set: {
        status: "resolved",
        resolvedAtUtc: nowUtc,
        resolutionNote: cleanNote,
      },
      $inc: { version: 1 },
    },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError("Version conflict resolving event.", 409, "CONFLICT");
  }

  await recordAuditLog({
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    actionType: "SAFETY_ASSISTANCE_RESOLVED",
    targetResource: "SafetyAssistanceEvents",
    targetId: String(existing._id),
    correlationId: params.correlationId,
    result: "success",
  });

  emitToUser(String(existing.actorUserId), "safety.assistance.updated", {
    eventId: String(existing._id),
    status: "resolved",
    atUtc: nowUtc.toISOString(),
  });

  const deliveries = await SafetyDeliveryModel.find({
    assistanceEventId: existing._id,
  }).lean();
  return sanitizeAssistanceEvent(
    updated as unknown as Record<string, unknown>,
    deliveries as unknown as Array<Record<string, unknown>>
  );
}
