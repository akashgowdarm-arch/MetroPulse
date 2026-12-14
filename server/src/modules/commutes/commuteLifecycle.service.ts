import crypto from "node:crypto";
import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../middleware/errorHandler.js";
import { CommuteExceptionModel } from "../../models/CommuteException.model.js";
import { CommuteJobLeaseModel } from "../../models/CommuteJobLease.model.js";
import {
  CommuteOccurrenceModel,
  type ICommuteOccurrence,
} from "../../models/CommuteOccurrence.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { PoolingIntentModel } from "../../models/PoolingIntent.model.js";
import { PoolingProposalModel } from "../../models/PoolingProposal.model.js";
import { RideRequestModel } from "../../models/RideRequest.model.js";
import { ScheduledCommuteModel } from "../../models/ScheduledCommute.model.js";
import { UserModel } from "../../models/User.model.js";
import { isWithinBengaluruBounds, validateCoordinates } from "../../services/geospatial.service.js";
import { computeSoloFareEstimatePaise } from "../pooling/fareEngine.service.js";
import {
  acceptPoolingProposal,
  cancelPoolingIntent,
  createPoolingIntent,
  findAndProposeMatchesForIntent,
  getProposalByIdForParticipant,
} from "../pooling/poolingCoordination.service.js";
import { getOrCreateActiveFarePolicy } from "../pooling/poolingPolicy.service.js";
import { getActiveRoutingProvider } from "../pooling/routing.service.js";
import { createScopedNotification } from "../rides/rideHelpers.js";
import {
  confirmRideRequestDispatch,
  convertPoolingProposalToRideRequest,
  createIndividualRideRequest,
} from "../rides/rideRequests.service.js";
import {
  evaluateRealCommuteGate,
  getOrCreateActiveCommutePolicy,
} from "./commutePolicy.service.js";
import { sanitizeOccurrenceForPassenger, materializeOccurrencesForTemplate } from "./commutes.service.js";
import { emitCommuteScopedUpdate } from "./commuteSync.service.js";
import { parseLocalTimeHHMM, zonedWallClockToUtc } from "./commuteTime.js";
import { getActiveDisruptionBlockingSets } from "../disruptions/disruptionPropagation.service.js";

function computeQuoteHash(payload: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex")
    .slice(0, 24);
}

export async function listPassengerUpcomingOccurrences(params: {
  passengerUserId: string | mongoose.Types.ObjectId;
  scheduledCommuteId?: string;
  includeClosed?: boolean;
  limit?: number;
}) {
  const filter: Record<string, unknown> = { passengerUserId: params.passengerUserId };
  if (params.scheduledCommuteId) {
    if (!mongoose.Types.ObjectId.isValid(params.scheduledCommuteId)) {
      throw new AppError("Invalid commute ID.", 400, "INVALID_ID");
    }
    filter.scheduledCommuteId = params.scheduledCommuteId;
  }
  if (!params.includeClosed) {
    filter.status = { $ne: "cancelled" };
  }
  const docs = await CommuteOccurrenceModel.find(filter)
    .sort({ desiredDepartureUtc: 1 })
    .limit(Math.min(params.limit ?? 45, 60))
    .lean();
  return docs.map(sanitizeOccurrenceForPassenger);
}

export async function getOccurrenceByIdForPassenger(
  passengerUserId: string | mongoose.Types.ObjectId,
  occurrenceId: string
) {
  if (!mongoose.Types.ObjectId.isValid(occurrenceId)) {
    throw new AppError("Invalid occurrence ID.", 400, "INVALID_ID");
  }
  const occ = await CommuteOccurrenceModel.findById(occurrenceId).lean();
  if (!occ) throw new AppError("Commute occurrence not found.", 404, "OCCURRENCE_NOT_FOUND");
  if (String(occ.passengerUserId) !== String(passengerUserId)) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_OCCURRENCE");
  }
  return sanitizeOccurrenceForPassenger(occ);
}

export async function skipOccurrence(
  passengerUserId: string | mongoose.Types.ObjectId,
  occurrenceId: string,
  reason = "Skipped by passenger for this date.",
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(occurrenceId)) {
    throw new AppError("Invalid occurrence ID.", 400, "INVALID_ID");
  }
  const occ = await CommuteOccurrenceModel.findById(occurrenceId);
  if (!occ) throw new AppError("Occurrence not found.", 404, "OCCURRENCE_NOT_FOUND");
  if (String(occ.passengerUserId) !== String(passengerUserId)) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_OCCURRENCE");
  }
  if (["handoff_pending", "handed_off", "fulfilled"].includes(occ.status)) {
    throw new AppError(
      "This occurrence has already been handed off to Phase 8 ride coordination; cancel the active ride/request instead.",
      409,
      "OCCURRENCE_ALREADY_HANDED_OFF"
    );
  }

  await CommuteExceptionModel.updateOne(
    {
      scheduledCommuteId: occ.scheduledCommuteId,
      localDate: occ.localDate,
      legLabel: occ.legLabel,
    },
    {
      $set: {
        passengerUserId: occ.passengerUserId,
        exceptionType: "skip",
        reason,
        actorRole: "passenger",
      },
    },
    { upsert: true }
  );

  if (occ.poolingIntentId) {
    await cancelPoolingIntent(
      occ.passengerUserId,
      String(occ.poolingIntentId),
      "Occurrence skipped by passenger.",
      undefined,
      nowUtc
    ).catch(() => undefined);
  }

  const skipped = await CommuteOccurrenceModel.findOneAndUpdate(
    { _id: occ._id, status: { $nin: ["handoff_pending", "handed_off", "fulfilled"] } },
    {
      $set: {
        status: "skipped",
        active: false,
        perOccurrenceConsentGranted: false,
        consentedAtUtc: null,
        consentedQuoteHash: null,
        closedReason: reason,
        nextActionAtUtc: null,
      },
      $inc: { version: 1 },
    },
    { new: true }
  );
  if (!skipped) throw new AppError("Concurrent modification.", 409, "VERSION_CONFLICT");

  emitCommuteScopedUpdate({
    userIds: [skipped.passengerUserId],
    eventName: "commute.occurrence.updated",
    commuteId: skipped.scheduledCommuteId,
    occurrenceId: skipped._id,
    status: "skipped",
    version: skipped.version,
    dataMode: skipped.dataMode,
    nowUtc,
  });
  return sanitizeOccurrenceForPassenger(skipped);
}

export async function overrideOccurrence(
  passengerUserId: string | mongoose.Types.ObjectId,
  occurrenceId: string,
  expectedVersion: number,
  input: {
    localTimeHHMM?: string;
    departureFlexMinutes?: number;
    destinationLat?: number;
    destinationLng?: number;
    destinationDisplayArea?: string;
    ridePreference?: "solo" | "shared" | "either";
    reason?: string;
  },
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(occurrenceId)) {
    throw new AppError("Invalid occurrence ID.", 400, "INVALID_ID");
  }
  const occ = await CommuteOccurrenceModel.findById(occurrenceId);
  if (!occ) throw new AppError("Occurrence not found.", 404, "OCCURRENCE_NOT_FOUND");
  if (String(occ.passengerUserId) !== String(passengerUserId)) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_OCCURRENCE");
  }
  if (!occ.active || ["handoff_pending", "handed_off", "fulfilled"].includes(occ.status)) {
    throw new AppError(
      "Cannot modify an occurrence that is terminal or already handed off to ride coordination.",
      409,
      "OCCURRENCE_IMMUTABLE"
    );
  }

  const policy = await getOrCreateActiveCommutePolicy(occ.dataMode);
  const effectiveTime = input.localTimeHHMM ?? occ.localTimeHHMM;
  parseLocalTimeHHMM(effectiveTime);

  let effectiveDestPoint = occ.destinationPoint;
  if (typeof input.destinationLat === "number" && typeof input.destinationLng === "number") {
    validateCoordinates(input.destinationLat, input.destinationLng);
    if (!isWithinBengaluruBounds(input.destinationLat, input.destinationLng)) {
      throw new AppError("Destination outside Bengaluru bounds.", 400, "OUT_OF_CORRIDOR_BOUNDS");
    }
    effectiveDestPoint = {
      type: "Point",
      coordinates: [input.destinationLng, input.destinationLat],
    };
  }

  const { utcDate: desiredDepartureUtc, serviceDateIst } = zonedWallClockToUtc(
    occ.localDate,
    effectiveTime,
    occ.timezone
  );
  const currentFlex =
    input.departureFlexMinutes ??
    Math.max(5, Math.round((occ.windowEndUtc.getTime() - occ.windowStartUtc.getTime()) / 120_000));
  const windowStartUtc = new Date(desiredDepartureUtc.getTime() - currentFlex * 60_000);
  const windowEndUtc = new Date(desiredDepartureUtc.getTime() + currentFlex * 60_000);
  const matchWindowOpensUtc = new Date(
    desiredDepartureUtc.getTime() - policy.matchingLeadMinutes * 60_000
  );
  const dispatchWindowOpensUtc = new Date(
    desiredDepartureUtc.getTime() - policy.dispatchLeadMinutes * 60_000
  );
  const expiresAtUtc = new Date(windowEndUtc.getTime() + 15 * 60_000);

  await CommuteExceptionModel.updateOne(
    {
      scheduledCommuteId: occ.scheduledCommuteId,
      localDate: occ.localDate,
      legLabel: occ.legLabel,
    },
    {
      $set: {
        passengerUserId: occ.passengerUserId,
        exceptionType: "override",
        overrideLocalTimeHHMM: effectiveTime,
        overrideDepartureFlexMinutes: currentFlex,
        overrideDestinationPoint: effectiveDestPoint,
        overrideDestinationDisplayArea: input.destinationDisplayArea ?? occ.destinationDisplayArea,
        overrideRidePreference: input.ridePreference ?? occ.ridePreference,
        reason: input.reason ?? "Single-date passenger adjustment",
        actorRole: "passenger",
      },
    },
    { upsert: true }
  );

  if (occ.poolingIntentId) {
    await cancelPoolingIntent(
      occ.passengerUserId,
      String(occ.poolingIntentId),
      "Occurrence date details overridden by passenger.",
      undefined,
      nowUtc
    ).catch(() => undefined);
  }

  const updated = await CommuteOccurrenceModel.findOneAndUpdate(
    { _id: occ._id, version: expectedVersion, active: true },
    {
      $set: {
        localTimeHHMM: effectiveTime,
        serviceDateIst,
        desiredDepartureUtc,
        windowStartUtc,
        windowEndUtc,
        matchWindowOpensUtc,
        dispatchWindowOpensUtc,
        expiresAtUtc,
        destinationPoint: effectiveDestPoint,
        destinationDisplayArea: input.destinationDisplayArea?.trim() || occ.destinationDisplayArea,
        ridePreference: input.ridePreference ?? occ.ridePreference,
        hasDateOverride: true,
        reviewSnapshot: null,
        perOccurrenceConsentGranted: false,
        consentedAtUtc: null,
        consentedQuoteHash: null,
        consentedOption: null,
        poolingIntentId: null,
        poolingProposalId: null,
        poolingQuoteVersion: null,
        status: "planned",
      },
      $inc: { version: 1 },
    },
    { new: true }
  );
  if (!updated) {
    throw new AppError("Occurrence version conflict; reload before modifying.", 409, "VERSION_CONFLICT");
  }

  emitCommuteScopedUpdate({
    userIds: [updated.passengerUserId],
    eventName: "commute.occurrence.updated",
    commuteId: updated.scheduledCommuteId,
    occurrenceId: updated._id,
    status: updated.status,
    version: updated.version,
    dataMode: updated.dataMode,
    nowUtc,
  });

  return sanitizeOccurrenceForPassenger(updated);
}

/**
 * Generates or refreshes the current per-occurrence quote snapshot.
 * Explicitly blocks dispatch on reverse planning-only directions, unavailable routing, or fare cap violations.
 */
export async function reviewCommuteOccurrence(
  passengerUserId: string | mongoose.Types.ObjectId,
  occurrenceId: string,
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(occurrenceId)) {
    throw new AppError("Invalid occurrence ID.", 400, "INVALID_ID");
  }
  const occ = await CommuteOccurrenceModel.findById(occurrenceId);
  if (!occ) throw new AppError("Occurrence not found.", 404, "OCCURRENCE_NOT_FOUND");
  if (String(occ.passengerUserId) !== String(passengerUserId)) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_OCCURRENCE");
  }
  if (!occ.active) {
    throw new AppError(`Occurrence is ${occ.status} and cannot be reviewed.`, 409, "OCCURRENCE_INACTIVE");
  }
  if (occ.expiresAtUtc.getTime() <= nowUtc.getTime()) {
    const exp = await CommuteOccurrenceModel.findOneAndUpdate(
      { _id: occ._id, active: true },
      { $set: { status: "expired", active: false, closedReason: "Window elapsed prior to review." }, $inc: { version: 1 } },
      { new: true }
    );
    throw new AppError(
      "This commute window has elapsed.",
      410,
      "OCCURRENCE_EXPIRED",
      exp ? { version: exp.version } : undefined
    );
  }

  const [policy, farePolicy, zone, user] = await Promise.all([
    getOrCreateActiveCommutePolicy(occ.dataMode),
    getOrCreateActiveFarePolicy(occ.dataMode),
    PickupZoneModel.findById(occ.pickupZoneId).lean(),
    UserModel.findById(occ.passengerUserId).select("status").lean(),
  ]);
  if (!user || user.status !== "active") {
    throw new AppError("Passenger account is suspended.", 403, "ACCOUNT_SUSPENDED");
  }
  if (!zone) throw new AppError("Pickup zone not found.", 404, "ZONE_NOT_FOUND");

  const routingProvider = getActiveRoutingProvider();
  const originWaypoint = {
    lat: zone.location.coordinates[1],
    lng: zone.location.coordinates[0],
    label: `${occ.stationCode} · ${occ.pickupZoneCode}`,
  };
  const destWaypoint = {
    lat: occ.destinationPoint.coordinates[1],
    lng: occ.destinationPoint.coordinates[0],
    label: occ.destinationDisplayArea,
  };
  const soloRoute =
    occ.direction === "station_to_destination"
      ? routingProvider.estimateSoloRoute(originWaypoint, destWaypoint)
      : routingProvider.estimateSoloRoute(destWaypoint, originWaypoint);

  if (!soloRoute.available || !farePolicy) {
    const blocked = await CommuteOccurrenceModel.findOneAndUpdate(
      { _id: occ._id, active: true },
      {
        $set: {
          status: "blocked",
          reviewSnapshot: null,
          lastErrorCode: "ROUTING_OR_FARE_UNAVAILABLE",
          lastErrorNote: soloRoute.unavailableReason ?? "Authorized routing unavailable.",
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    throw new AppError(
      soloRoute.unavailableReason ?? "Authorized routing or fare policy unavailable.",
      503,
      "ROUTING_OR_FARE_UNAVAILABLE",
      blocked ? { occurrence: sanitizeOccurrenceForPassenger(blocked) } : undefined
    );
  }

  const soloFare = computeSoloFareEstimatePaise({
    distanceMeters: soloRoute.distanceMeters,
    durationMinutes: soloRoute.durationMinutes,
    policy: farePolicy,
  });

  let sharedEstimatedPaise: number | null = null;
  if (occ.poolingProposalId) {
    const prop = await PoolingProposalModel.findById(occ.poolingProposalId).lean();
    const myPart = prop?.participants.find((p) => String(p.passengerUserId) === String(passengerUserId));
    if (prop?.active && myPart?.sharedEstimatedPaise != null) {
      sharedEstimatedPaise = myPart.sharedEstimatedPaise;
    }
  }

  let blockedReason: string | null = null;
  if (!occ.dispatchSupported || occ.direction === "destination_to_station") {
    blockedReason =
      "Reverse direction (destination-to-station feeder) is planning-only; upstream station bay dispatch is unavailable.";
  } else {
    const disruptionBlocks = await getActiveDisruptionBlockingSets({
      dataMode: occ.dataMode,
      corridorId: occ.corridorId,
      atUtc: occ.desiredDepartureUtc,
    });
    if (
      disruptionBlocks.closedStationCodes.has(occ.stationCode.toUpperCase()) ||
      disruptionBlocks.restrictedZoneCodes.has(occ.pickupZoneCode.toUpperCase())
    ) {
      blockedReason = `Disruption impacts ${occ.stationCode} (${occ.pickupZoneCode}) at scheduled time; inspect Phase 10 alternatives or skip this occurrence.`;
    } else if (
      occ.maxEstimatedFarePaise !== null &&
      occ.maxEstimatedFarePaise !== undefined &&
      soloFare.totalPaise > occ.maxEstimatedFarePaise &&
      (sharedEstimatedPaise === null || sharedEstimatedPaise > occ.maxEstimatedFarePaise)
    ) {
      blockedReason = `Estimated fare (${soloFare.totalPaise}p) exceeds template max fare cap (${occ.maxEstimatedFarePaise}p).`;
    }
  }

  const validUntilUtc = new Date(
    Math.min(occ.expiresAtUtc.getTime(), nowUtc.getTime() + policy.occurrenceReviewTtlMinutes * 60_000)
  );
  const quoteHash = computeQuoteHash({
    occId: String(occ._id),
    ver: occ.version,
    dist: soloRoute.distanceMeters,
    solo: soloFare.totalPaise,
    shared: sharedEstimatedPaise,
    pol: farePolicy.versionTag,
  });

  const nextStatus = blockedReason
    ? "blocked"
    : occ.status === "consented" && occ.consentedQuoteHash === quoteHash
    ? "consented"
    : "review_available";

  const updated = (await CommuteOccurrenceModel.findByIdAndUpdate(
    occ._id,
    {
      $set: {
        status: nextStatus,
        reviewSnapshot: {
          computedAtUtc: nowUtc,
          validUntilUtc,
          routeDistanceMeters: soloRoute.distanceMeters,
          routeDurationMinutes: soloRoute.durationMinutes,
          soloEstimatedPaise: soloFare.totalPaise,
          sharedEstimatedPaise,
          farePolicyVersionTag: farePolicy.versionTag,
          routingProviderId: soloRoute.routingProviderId,
          provenance: farePolicy.provenance,
          quoteHash,
          blockedReason,
        },
        ...(nextStatus === "review_available" || nextStatus === "blocked"
          ? { perOccurrenceConsentGranted: false, consentedQuoteHash: null, consentedAtUtc: null }
          : {}),
      },
      $inc: { version: 1 },
    },
    { new: true }
  ))!;

  emitCommuteScopedUpdate({
    userIds: [updated.passengerUserId],
    eventName: "commute.occurrence.updated",
    commuteId: updated.scheduledCommuteId,
    occurrenceId: updated._id,
    status: updated.status,
    version: updated.version,
    dataMode: updated.dataMode,
    nowUtc,
  });

  return sanitizeOccurrenceForPassenger(updated);
}

/**
 * Transitions occurrence into Phase 7 PoolingIntent + searches compatible match strictly within matching window.
 */
export async function prepareOccurrencePoolingMatch(
  passengerUserId: string | mongoose.Types.ObjectId,
  occurrenceId: string,
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(occurrenceId)) {
    throw new AppError("Invalid occurrence ID.", 400, "INVALID_ID");
  }
  const occ = await CommuteOccurrenceModel.findById(occurrenceId);
  if (!occ) throw new AppError("Occurrence not found.", 404, "OCCURRENCE_NOT_FOUND");
  if (String(occ.passengerUserId) !== String(passengerUserId)) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_OCCURRENCE");
  }
  if (!occ.dispatchSupported || occ.direction !== "station_to_destination") {
    throw new AppError(
      "Reverse direction commute is planning-only and cannot enter pooling/dispatch.",
      422,
      "REVERSE_DIRECTION_DISPATCH_UNSUPPORTED"
    );
  }
  if (occ.ridePreference === "solo") {
    throw new AppError("Solo preference is configured for this occurrence.", 409, "SOLO_ONLY_PREFERENCE");
  }
  if (nowUtc.getTime() < occ.matchWindowOpensUtc.getTime()) {
    throw new AppError(
      `Pooling intents open only near travel time (at ${occ.matchWindowOpensUtc.toISOString()}).`,
      409,
      "MATCHING_WINDOW_NOT_OPEN"
    );
  }
  if (occ.expiresAtUtc.getTime() <= nowUtc.getTime()) {
    throw new AppError("Occurrence departure window expired.", 410, "OCCURRENCE_EXPIRED");
  }

  let intentId = occ.poolingIntentId ? String(occ.poolingIntentId) : null;
  if (intentId) {
    const existingIntent = await PoolingIntentModel.findById(intentId).lean();
    if (!existingIntent || !existingIntent.active || existingIntent.expiresAtUtc.getTime() <= nowUtc.getTime()) {
      intentId = null;
      await CommuteOccurrenceModel.updateOne(
        { _id: occ._id },
        { $set: { poolingIntentId: null, poolingProposalId: null, poolingQuoteVersion: null } }
      );
    }
  }

  if (!intentId) {
    // Check if unique sparse index already holds an active intent for this occurrence
    const recoverIntent = await PoolingIntentModel.findOne({
      sourceCommuteOccurrenceId: occ._id,
      active: true,
    }).lean();
    if (recoverIntent) {
      intentId = String(recoverIntent._id);
    } else {
      const created = await createPoolingIntent(
        occ.passengerUserId,
        {
          pickupStationCode: occ.stationCode,
          pickupZoneCode: occ.pickupZoneCode,
          destinationLat: occ.destinationPoint.coordinates[1],
          destinationLng: occ.destinationPoint.coordinates[0],
          destinationDisplayArea: occ.destinationDisplayArea,
          partySize: occ.partySize,
          requestedDepartureUtc: occ.desiredDepartureUtc,
          departureFlexMinutes: Math.max(
            5,
            Math.round((occ.windowEndUtc.getTime() - occ.windowStartUtc.getTime()) / 120_000)
          ),
          maxExtraDetourMinutes: occ.maxExtraDetourMinutes,
          maxExtraDetourMeters: occ.maxExtraDetourMeters,
          sharingOptIn: true,
          preferredVehicleCategory: occ.preferredVehicleCategory ?? null,
          accessibilityRequired: occ.accessibilityRequired,
          sourceCommuteOccurrenceId: occ._id,
          idempotencyKey: `commute-intent:${occ.occurrenceKey}:v${occ.version}`,
        },
        undefined,
        nowUtc
      );
      intentId = String((created as { intent: { id: string } }).intent.id);
    }
    await CommuteOccurrenceModel.updateOne(
      { _id: occ._id },
      { $set: { poolingIntentId: new mongoose.Types.ObjectId(intentId) } }
    );
  }

  const matchRes = await findAndProposeMatchesForIntent(
    occ.passengerUserId,
    intentId,
    { idempotencyKey: `commute-match:${intentId}:v${occ.version}` },
    undefined,
    nowUtc
  );

  if (matchRes.matched && matchRes.proposal) {
    const prop = matchRes.proposal as { id: string; quoteVersion: number };
    await CommuteOccurrenceModel.updateOne(
      { _id: occ._id },
      {
        $set: {
          poolingProposalId: new mongoose.Types.ObjectId(prop.id),
          poolingQuoteVersion: prop.quoteVersion,
        },
      }
    );
    emitCommuteScopedUpdate({
      userIds: [occ.passengerUserId],
      eventName: "commute.match.available",
      commuteId: occ.scheduledCommuteId,
      occurrenceId: occ._id,
      status: occ.status,
      version: occ.version,
      dataMode: occ.dataMode,
      nowUtc,
    });
  }

  const refreshedReview = await reviewCommuteOccurrence(passengerUserId, occurrenceId, nowUtc);
  return {
    occurrence: refreshedReview,
    poolingMatch: matchRes,
  };
}

/**
 * Records explicit per-occurrence consent and optionally executes Phase 8 dispatch handoff if
 * inside dispatch window and dispatchSupported=true.
 */
export async function confirmAndHandoffOccurrence(
  passengerUserId: string | mongoose.Types.ObjectId,
  occurrenceId: string,
  input: {
    expectedVersion: number;
    expectedQuoteHash: string;
    choice: "solo" | "shared";
    perOccurrenceConsentGranted: boolean;
    dispatchNow?: boolean;
  },
  nowUtc: Date = new Date()
) {
  if (!input.perOccurrenceConsentGranted) {
    throw new AppError(
      "Explicit per-occurrence confirmation and fare acceptance are required.",
      400,
      "PER_OCCURRENCE_CONSENT_REQUIRED"
    );
  }
  if (!mongoose.Types.ObjectId.isValid(occurrenceId)) {
    throw new AppError("Invalid occurrence ID.", 400, "INVALID_ID");
  }
  const occ = await CommuteOccurrenceModel.findById(occurrenceId);
  if (!occ) throw new AppError("Occurrence not found.", 404, "OCCURRENCE_NOT_FOUND");
  if (String(occ.passengerUserId) !== String(passengerUserId)) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_OCCURRENCE");
  }
  if (!occ.dispatchSupported || occ.direction !== "station_to_destination") {
    throw new AppError(
      "Reverse direction commute is planning-only; cannot confirm ride dispatch.",
      422,
      "REVERSE_DIRECTION_DISPATCH_UNSUPPORTED"
    );
  }

  const tpl = await ScheduledCommuteModel.findById(occ.scheduledCommuteId).lean();
  if (!tpl || tpl.status !== "active") {
    throw new AppError(
      "Parent commute schedule is paused or archived; resume before confirming dispatch.",
      409,
      "TEMPLATE_NOT_ACTIVE"
    );
  }

  const gate = await evaluateRealCommuteGate();
  if (occ.dataMode !== gate.effectiveMode) {
    throw new AppError("Cross-mode handoff prohibited.", 409, "CROSS_MODE_MISMATCH");
  }

  if (!occ.reviewSnapshot || occ.reviewSnapshot.validUntilUtc.getTime() <= nowUtc.getTime()) {
    throw new AppError(
      "Occurrence quote snapshot is missing or expired; refresh review first.",
      409,
      "QUOTE_EXPIRED"
    );
  }
  if (occ.reviewSnapshot.quoteHash !== input.expectedQuoteHash) {
    throw new AppError(
      "Quote changed since your preview; refresh and re-confirm.",
      409,
      "QUOTE_HASH_MISMATCH"
    );
  }
  if (occ.reviewSnapshot.blockedReason) {
    throw new AppError(occ.reviewSnapshot.blockedReason, 409, "OCCURRENCE_BLOCKED");
  }

  // Record explicit per-occurrence consent atomically
  const consented = await CommuteOccurrenceModel.findOneAndUpdate(
    {
      _id: occ._id,
      version: input.expectedVersion,
      active: true,
      status: { $in: ["review_available", "consented"] },
    },
    {
      $set: {
        status: "consented",
        perOccurrenceConsentGranted: true,
        consentedAtUtc: nowUtc,
        consentedQuoteHash: input.expectedQuoteHash,
        consentedOption: input.choice,
      },
      $inc: { version: 1 },
    },
    { new: true }
  );
  if (!consented) {
    throw new AppError(
      "Occurrence state or version changed concurrently; reload and retry.",
      409,
      "VERSION_CONFLICT"
    );
  }

  // If caller is consenting early in the matching window before dispatch opens (and didn't force early failure), stop cleanly in `consented`
  if (!input.dispatchNow && nowUtc.getTime() < consented.dispatchWindowOpensUtc.getTime()) {
    emitCommuteScopedUpdate({
      userIds: [consented.passengerUserId],
      eventName: "commute.occurrence.updated",
      commuteId: consented.scheduledCommuteId,
      occurrenceId: consented._id,
      status: "consented",
      version: consented.version,
      dataMode: consented.dataMode,
      nowUtc,
    });
    return {
      occurrence: sanitizeOccurrenceForPassenger(consented),
      handedOff: false,
      rideRequest: null,
      notice: `Consent recorded. Dispatch opens inside ${consented.dispatchWindowOpensUtc.toISOString()}.`,
    };
  }

  if (nowUtc.getTime() < consented.dispatchWindowOpensUtc.getTime()) {
    throw new AppError(
      `Dispatch window does not open until ${consented.dispatchWindowOpensUtc.toISOString()}.`,
      409,
      "DISPATCH_WINDOW_NOT_OPEN"
    );
  }

  const handoffResult = await handoffOccurrenceToRide(consented._id, nowUtc);
  return {
    occurrence: sanitizeOccurrenceForPassenger(handoffResult.occurrence),
    handedOff: handoffResult.handedOff,
    rideRequest: handoffResult.rideRequest,
    recoveredExisting: handoffResult.recoveredExisting,
  };
}

/**
 * Standalone-MongoDB crash-safe Phase 7 -> Phase 8 handoff for a consented occurrence.
 * Reconciles existing RideRequests linking `participants.sourceCommuteOccurrenceId` before creating
 * new requests so partial worker crashes never duplicate requests or vehicle locks.
 */
export async function handoffOccurrenceToRide(
  occurrenceId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
): Promise<{
  occurrence: ICommuteOccurrence;
  handedOff: boolean;
  recoveredExisting: boolean;
  rideRequest: Record<string, unknown> | null;
}> {
  const occ = await CommuteOccurrenceModel.findById(occurrenceId);
  if (!occ) throw new AppError("Occurrence not found.", 404, "OCCURRENCE_NOT_FOUND");
  if (!occ.perOccurrenceConsentGranted || !occ.consentedQuoteHash) {
    throw new AppError("Per-occurrence passenger consent is required.", 409, "CONSENT_REQUIRED");
  }
  if (!occ.dispatchSupported || occ.direction !== "station_to_destination") {
    throw new AppError("Reverse direction unsupported for dispatch.", 422, "REVERSE_DIRECTION_DISPATCH_UNSUPPORTED");
  }
  if (occ.expiresAtUtc.getTime() <= nowUtc.getTime()) {
    const exp = (await CommuteOccurrenceModel.findByIdAndUpdate(
      occ._id,
      { $set: { status: "expired", active: false, closedReason: "Missed dispatch window." }, $inc: { version: 1 } },
      { new: true }
    ))!;
    return { occurrence: exp, handedOff: false, recoveredExisting: false, rideRequest: null };
  }

  // Recovery step 1: Check whether a RideRequest already exists for this occurrence (crash after downstream create!)
  const existingReq = await RideRequestModel.findOne({
    "participants.sourceCommuteOccurrenceId": occ._id,
  }).lean();
  if (existingReq) {
    const recoveredOcc = (await CommuteOccurrenceModel.findByIdAndUpdate(
      occ._id,
      {
        $set: {
          rideRequestId: existingReq._id,
          rideId: existingReq.assignedRideId ?? occ.rideId,
          status:
            existingReq.status === "cancelled"
              ? "cancelled"
              : existingReq.status === "expired"
              ? "expired"
              : "handed_off",
          active: existingReq.active || existingReq.status === "assigned",
        },
        $inc: { version: 1 },
      },
      { new: true }
    ))!;
    return {
      occurrence: recoveredOcc,
      handedOff: true,
      recoveredExisting: true,
      rideRequest: { id: String(existingReq._id), status: existingReq.status, requestCode: existingReq.requestCode },
    };
  }

  // Acquire handoff_pending lock atomically so concurrent workers/retries cannot run two downstream creations
  const claimed = await CommuteOccurrenceModel.findOneAndUpdate(
    {
      _id: occ._id,
      active: true,
      perOccurrenceConsentGranted: true,
      status: { $in: ["consented", "handoff_pending"] },
      rideRequestId: null,
    },
    { $set: { status: "handoff_pending" }, $inc: { version: 1 } },
    { new: true }
  );
  if (!claimed) {
    const latest = (await CommuteOccurrenceModel.findById(occ._id))!;
    return { occurrence: latest, handedOff: false, recoveredExisting: false, rideRequest: null };
  }

  try {
    let createdRequest: Record<string, unknown> | null = null;
    if (claimed.consentedOption === "shared" && claimed.poolingProposalId) {
      let proposal = await getProposalByIdForParticipant(
        claimed.passengerUserId,
        String(claimed.poolingProposalId),
        nowUtc
      );
      if (proposal.state === "pending_consent" && claimed.poolingQuoteVersion) {
        const acc = await acceptPoolingProposal(
          claimed.passengerUserId,
          String(claimed.poolingProposalId),
          {
            quoteVersion: claimed.poolingQuoteVersion,
            idempotencyKey: `commute-accept-prop:${claimed.handoffIdempotencyKey}`,
          },
          undefined,
          nowUtc
        );
        proposal = (acc as { proposal: typeof proposal }).proposal;
      }

      if (proposal.state === "pending_consent") {
        // Waiting for co-participant consent in Phase 7 before Phase 8 conversion
        const restored = (await CommuteOccurrenceModel.findByIdAndUpdate(
          claimed._id,
          { $set: { status: "consented" }, $inc: { version: 1 } },
          { new: true }
        ))!;
        return {
          occurrence: restored,
          handedOff: false,
          recoveredExisting: false,
          rideRequest: null,
        };
      }

      if (proposal.state !== "ready_for_phase8_handoff") {
        throw new AppError(
          `Shared pooling proposal became ${proposal.state}; review solo option or re-match.`,
          409,
          "POOL_PROPOSAL_NOT_READY"
        );
      }

      const conv = await convertPoolingProposalToRideRequest(
        claimed.passengerUserId,
        {
          proposalId: String(claimed.poolingProposalId),
          quoteVersion: proposal.quoteVersion,
          confirmDispatchNow: true,
          idempotencyKey: claimed.handoffIdempotencyKey,
        },
        nowUtc
      );
      createdRequest = conv.rideRequest as Record<string, unknown>;
    } else {
      // Solo ride handoff through existing Phase 8 individual draft + explicit dispatch confirm
      const draft = await createIndividualRideRequest(
        claimed.passengerUserId,
        {
          pickupStationCode: claimed.stationCode,
          pickupZoneCode: claimed.pickupZoneCode,
          destinationLat: claimed.destinationPoint.coordinates[1],
          destinationLng: claimed.destinationPoint.coordinates[0],
          destinationDisplayArea: claimed.destinationDisplayArea,
          partySize: claimed.partySize,
          requestedDepartureUtc: claimed.desiredDepartureUtc.toISOString(),
          vehicleCategory: claimed.preferredVehicleCategory ?? undefined,
          accessibilityRequired: claimed.accessibilityRequired,
          simulationConsentGranted: true,
          sourceCommuteOccurrenceId: claimed._id,
          idempotencyKey: `${claimed.handoffIdempotencyKey}:draft`,
        },
        nowUtc
      );
      const rreq = (draft as { rideRequest: { id: string } }).rideRequest;
      const conf = await confirmRideRequestDispatch(
        claimed.passengerUserId,
        rreq.id,
        `${claimed.handoffIdempotencyKey}:confirm`,
        nowUtc
      );
      createdRequest = (conf as { rideRequest: Record<string, unknown> }).rideRequest;
    }

    const reqId = createdRequest?.id ? new mongoose.Types.ObjectId(String(createdRequest.id)) : null;
    const reqStatus = String(createdRequest?.status ?? "searching");
    const finalOccStatus =
      reqStatus === "no_driver" ? "blocked" : reqStatus === "cancelled" ? "cancelled" : "handed_off";

    const updated = (await CommuteOccurrenceModel.findByIdAndUpdate(
      claimed._id,
      {
        $set: {
          rideRequestId: reqId,
          status: finalOccStatus,
          active: finalOccStatus === "handed_off",
        },
        $inc: { version: 1 },
      },
      { new: true }
    ))!;

    emitCommuteScopedUpdate({
      userIds: [updated.passengerUserId],
      eventName: "commute.handoff.updated",
      commuteId: updated.scheduledCommuteId,
      occurrenceId: updated._id,
      status: updated.status,
      version: updated.version,
      dataMode: updated.dataMode,
      nowUtc,
    });

    return {
      occurrence: updated,
      handedOff: finalOccStatus === "handed_off",
      recoveredExisting: false,
      rideRequest: createdRequest,
    };
  } catch (err: unknown) {
    const appErr = err as { code?: string; message?: string };
    await CommuteOccurrenceModel.updateOne(
      { _id: claimed._id, status: "handoff_pending" },
      {
        $set: {
          status: "consented",
          lastErrorCode: appErr.code ?? "HANDOFF_FAILED",
          lastErrorNote: (appErr.message ?? "Dispatch handoff error").slice(0, 220),
        },
        $inc: { retryCount: 1, version: 1 },
      }
    );
    throw err;
  }
}

export interface SchedulerTickSummary {
  acquiredLease: boolean;
  materialized: number;
  remindersSent: number;
  reviewsOpened: number;
  expired: number;
  handoffsAttempted: number;
  errors: number;
}

/**
 * Bounded, lease-protected recurring commute scheduler tick with deterministic injectable clock.
 */
export async function runCommuteSchedulerTick(options: {
  nowUtc?: Date;
  maxBatch?: number;
  dryRun?: boolean;
} = {}): Promise<SchedulerTickSummary> {
  const nowUtc = options.nowUtc ?? new Date();
  const policy = await getOrCreateActiveCommutePolicy("SIMULATED");
  const batchSize = Math.min(options.maxBatch ?? policy.workerBatchSize, 50);

  if (options.dryRun) {
    const [dueExpiredCount, dueRemindersCount, dueDispatchCount] = await Promise.all([
      CommuteOccurrenceModel.countDocuments({
        active: true,
        status: { $in: ["planned", "review_available", "consented"] },
        expiresAtUtc: { $lte: nowUtc },
      }),
      CommuteOccurrenceModel.countDocuments({
        active: true,
        remindersEnabled: true,
        reminderSentAtUtc: null,
        status: { $in: ["planned", "review_available", "consented"] },
        desiredDepartureUtc: {
          $lte: new Date(nowUtc.getTime() + policy.reminderLeadMinutes * 60_000),
          $gt: nowUtc,
        },
      }),
      CommuteOccurrenceModel.countDocuments({
        active: true,
        dispatchSupported: true,
        perOccurrenceConsentGranted: true,
        status: "consented",
        dispatchWindowOpensUtc: { $lte: nowUtc },
        expiresAtUtc: { $gt: nowUtc },
      }),
    ]);
    return {
      acquiredLease: false,
      materialized: 0,
      remindersSent: dueRemindersCount,
      reviewsOpened: 0,
      expired: dueExpiredCount,
      handoffsAttempted: dueDispatchCount,
      errors: 0,
    };
  }

  const ownerToken = `worker-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  const leaseExpiresAtUtc = new Date(nowUtc.getTime() + policy.workerLeaseSeconds * 1000);

  await CommuteJobLeaseModel.updateOne(
    { jobKey: "commute_scheduler_tick" },
    {
      $setOnInsert: {
        jobKey: "commute_scheduler_tick",
        ownerToken: "init",
        leaseExpiresAtUtc: new Date(0),
        status: "idle",
        attemptCount: 0,
        version: 1,
      },
    },
    { upsert: true }
  );

  const leaseClaim = await CommuteJobLeaseModel.findOneAndUpdate(
    {
      jobKey: "commute_scheduler_tick",
      $or: [{ status: { $ne: "running" } }, { leaseExpiresAtUtc: { $lte: nowUtc } }],
    },
    {
      $set: {
        ownerToken,
        leaseExpiresAtUtc,
        status: "running",
        lastRunAtUtc: nowUtc,
      },
      $inc: { attemptCount: 1, version: 1 },
    },
    { new: true }
  );

  if (!leaseClaim) {
    return {
      acquiredLease: false,
      materialized: 0,
      remindersSent: 0,
      reviewsOpened: 0,
      expired: 0,
      handoffsAttempted: 0,
      errors: 0,
    };
  }

  const summary: SchedulerTickSummary = {
    acquiredLease: true,
    materialized: 0,
    remindersSent: 0,
    reviewsOpened: 0,
    expired: 0,
    handoffsAttempted: 0,
    errors: 0,
  };

  try {
    // 1. Bounded incremental horizon materialization for active schedules
    const templates = await ScheduledCommuteModel.find({ status: "active" })
      .sort({ updatedAt: 1 })
      .limit(batchSize);
    for (const tpl of templates) {
      const m = await materializeOccurrencesForTemplate({ template: tpl, nowUtc });
      summary.materialized += m.createdCount;
    }

    // 2. Expire past-due un-handed-off occurrences cleanly (never dispatch retroactively)
    const stale = await CommuteOccurrenceModel.find({
      active: true,
      status: { $in: ["planned", "review_available", "consented"] },
      expiresAtUtc: { $lte: nowUtc },
    })
      .sort({ expiresAtUtc: 1 })
      .limit(batchSize);

    for (const occ of stale) {
      const flipped = await CommuteOccurrenceModel.findOneAndUpdate(
        { _id: occ._id, active: true },
        {
          $set: {
            status: "expired",
            active: false,
            closedReason: "Scheduled departure window elapsed without dispatch.",
            nextActionAtUtc: null,
          },
          $inc: { version: 1 },
        },
        { new: true }
      );
      if (flipped) {
        summary.expired += 1;
        emitCommuteScopedUpdate({
          userIds: [flipped.passengerUserId],
          eventName: "commute.review.expired",
          commuteId: flipped.scheduledCommuteId,
          occurrenceId: flipped._id,
          status: "expired",
          version: flipped.version,
          dataMode: flipped.dataMode,
          nowUtc,
        });
      }
    }

    // 3. Deduplicated in-app commute reminders (no coordinates, no boarding codes)
    const dueReminders = await CommuteOccurrenceModel.find({
      active: true,
      remindersEnabled: true,
      reminderSentAtUtc: null,
      status: { $in: ["planned", "review_available", "consented"] },
      expiresAtUtc: { $gt: nowUtc },
    })
      .sort({ desiredDepartureUtc: 1 })
      .limit(batchSize);

    for (const occ of dueReminders) {
      const reminderOpens = new Date(
        occ.desiredDepartureUtc.getTime() - occ.reminderLeadMinutes * 60_000
      );
      if (nowUtc.getTime() < reminderOpens.getTime()) continue;
      const tpl = await ScheduledCommuteModel.findById(occ.scheduledCommuteId).select("status nickname").lean();
      if (!tpl || tpl.status !== "active") continue;

      const updated = await CommuteOccurrenceModel.findOneAndUpdate(
        { _id: occ._id, reminderSentAtUtc: null },
        { $set: { reminderSentAtUtc: nowUtc } },
        { new: true }
      );
      if (updated) {
        await createScopedNotification({
          userId: updated.passengerUserId,
          dataMode: updated.dataMode,
          category: "commute",
          eventKey: updated.reminderEventKey,
          title: `Upcoming Commute Reminder (${updated.stationCode})`,
          body: `Your ${updated.legLabel} schedule '${tpl.nickname}' at ${updated.localTimeHHMM} IST is ready for fare review and explicit confirmation.`,
          deepLink: "/passenger/commutes",
          nowUtc,
        });
        summary.remindersSent += 1;
      }
    }

    // 4. Open review snapshots inside matching window
    const dueReview = await CommuteOccurrenceModel.find({
      active: true,
      status: "planned",
      matchWindowOpensUtc: { $lte: nowUtc },
      expiresAtUtc: { $gt: nowUtc },
    })
      .sort({ desiredDepartureUtc: 1 })
      .limit(batchSize);

    for (const occ of dueReview) {
      try {
        await reviewCommuteOccurrence(occ.passengerUserId, String(occ._id), nowUtc);
        summary.reviewsOpened += 1;
      } catch {
        summary.errors += 1;
      }
    }

    // 5. Execute bounded handoff ONLY for occurrences with explicit per-occurrence consent
    const dueDispatch = await CommuteOccurrenceModel.find({
      active: true,
      dispatchSupported: true,
      perOccurrenceConsentGranted: true,
      status: "consented",
      dispatchWindowOpensUtc: { $lte: nowUtc },
      expiresAtUtc: { $gt: nowUtc },
      retryCount: { $lt: policy.maxWorkerRetries },
    })
      .sort({ desiredDepartureUtc: 1 })
      .limit(batchSize);

    for (const occ of dueDispatch) {
      summary.handoffsAttempted += 1;
      try {
        await handoffOccurrenceToRide(occ._id, nowUtc);
      } catch {
        summary.errors += 1;
      }
    }

    await CommuteJobLeaseModel.updateOne(
      { _id: leaseClaim._id, ownerToken },
      {
        $set: {
          status: "idle",
          lastSuccessAtUtc: nowUtc,
          lastResultSummary: {
            materialized: summary.materialized,
            remindersSent: summary.remindersSent,
            reviewsOpened: summary.reviewsOpened,
            expired: summary.expired,
            handoffsAttempted: summary.handoffsAttempted,
            errors: summary.errors,
          },
          lastErrorCode: summary.errors > 0 ? "PARTIAL_TICK_ERRORS" : null,
        },
        $inc: { version: 1 },
      }
    );
  } catch (err) {
    summary.errors += 1;
    await CommuteJobLeaseModel.updateOne(
      { _id: leaseClaim._id, ownerToken },
      {
        $set: { status: "failed", lastErrorCode: "TICK_EXCEPTION" },
        $inc: { version: 1 },
      }
    ).catch(() => undefined);
    logger.warn({ err: String(err) }, "Commute scheduler tick encountered error");
  }

  return summary;
}

export function startCommuteSchedulerWorker(): () => void {
  if (env.NODE_ENV === "test") return () => undefined;
  const intervalMs = env.COMMUTE_WORKER_INTERVAL_SECONDS * 1000;
  const timer = setInterval(() => {
    void runCommuteSchedulerTick().catch(() => undefined);
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
