import crypto from "node:crypto";
import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import { FareEstimateModel } from "../../models/FareEstimate.model.js";
import {
  FarePolicyVersionModel,
  type IFarePolicyVersion,
} from "../../models/FarePolicyVersion.model.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { PoolingCapacityHoldModel } from "../../models/PoolingCapacityHold.model.js";
import { PoolingCapacityPoolModel } from "../../models/PoolingCapacityPool.model.js";
import { PoolingIdempotencyRecordModel } from "../../models/PoolingIdempotencyRecord.model.js";
import { PoolingIntentModel, type IPoolingIntent } from "../../models/PoolingIntent.model.js";
import {
  PoolingPolicyVersionModel,
  type IPoolingScoringWeights,
} from "../../models/PoolingPolicyVersion.model.js";
import {
  PoolingProposalModel,
  type IPoolingProposal,
} from "../../models/PoolingProposal.model.js";
import { AuditLogModel } from "../../models/AuditLog.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import {
  isWithinBengaluruBounds,
  validateCoordinates,
} from "../../services/geospatial.service.js";
import { emitToRole, emitToUser } from "../../sockets/index.js";
import {
  searchCompatibleGroupsForAnchor,
  type IntentEvaluationInput,
} from "./compatibilityEngine.service.js";
import { computeSoloFareEstimatePaise } from "./fareEngine.service.js";
import {
  evaluateRealPoolingGate,
  getOrCreateActiveFarePolicy,
  getOrCreateActivePoolingPolicy,
} from "./poolingPolicy.service.js";
import { getActiveRoutingProvider } from "./routing.service.js";
import { computeCorridorSupplySnapshots } from "../positioning/supplySnapshot.service.js";
import { getActiveDisruptionBlockingSets } from "../disruptions/disruptionPropagation.service.js";

function computeFingerprint(payload: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(payload ?? {}))
    .digest("hex");
}

function buildPoolKey(zoneCode: string, departureUtc: Date): string {
  const bucketMs = 15 * 60_000;
  const aligned = new Date(Math.floor(departureUtc.getTime() / bucketMs) * bucketMs);
  return `${zoneCode}:${aligned.toISOString().slice(0, 16)}`;
}

async function checkIdempotency(params: {
  actorUserId: string | mongoose.Types.ObjectId;
  operation: string;
  idempotencyKey?: string;
  payload: unknown;
}) {
  if (!params.idempotencyKey) return { hit: false as const, fingerprint: "" };
  const fingerprint = computeFingerprint(params.payload);
  const existing = await PoolingIdempotencyRecordModel.findOne({
    actorUserId: params.actorUserId,
    operation: params.operation,
    idempotencyKey: params.idempotencyKey,
  }).lean();
  if (!existing) return { hit: false as const, fingerprint };
  if (existing.payloadFingerprint !== fingerprint) {
    throw new AppError(
      "Idempotency-Key was already used with a different request payload.",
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

async function saveIdempotency(params: {
  actorUserId: string | mongoose.Types.ObjectId;
  operation: string;
  idempotencyKey?: string;
  fingerprint: string;
  statusCode: number;
  body: Record<string, unknown>;
}): Promise<void> {
  if (!params.idempotencyKey) return;
  await PoolingIdempotencyRecordModel.updateOne(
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
        responseBody: params.body,
        expiresAtUtc: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    },
    { upsert: true }
  );
}

/** Sanitize proposal specifically for a participant so peer private details are stripped. */
export function sanitizeProposalForParticipant(
  proposal: IPoolingProposal | Record<string, unknown>,
  viewerUserId: string
) {
  const plain =
    typeof (proposal as IPoolingProposal).toObject === "function"
      ? (proposal as IPoolingProposal).toObject()
      : (proposal as Record<string, unknown>);

  const participants = (plain.participants as Array<Record<string, unknown>>) || [];
  const selfParticipant =
    participants.find((p) => String(p.passengerUserId) === viewerUserId) ?? null;

  return {
    id: String(plain._id),
    proposalCode: plain.proposalCode,
    dataMode: plain.dataMode,
    corridorId: plain.corridorId,
    pickupStationCode: plain.pickupStationCode,
    pickupZoneCode: plain.pickupZoneCode,
    pickupZoneReviewStatus: plain.pickupZoneReviewStatus,
    pickupZoneOperationalStatus: plain.pickupZoneOperationalStatus,
    isSimulatedZoneFallback: plain.isSimulatedZoneFallback,
    quoteVersion: plain.quoteVersion,
    state: plain.state,
    active: plain.active,
    requiredSeats: plain.requiredSeats,
    vehicleCategory: plain.vehicleCategory,
    assumedVehicleCapacity: plain.assumedVehicleCapacity,
    compatibilityScore: plain.compatibilityScore,
    scoreBreakdown: plain.scoreBreakdown,
    reasonCodes: plain.reasonCodes,
    routeSummary: plain.routeSummary,
    fareSummary: plain.fareSummary,
    poolingPolicyVersionTag: plain.poolingPolicyVersionTag,
    consentDeadlineUtc: plain.consentDeadlineUtc,
    committedAtUtc: plain.committedAtUtc ?? null,
    closedReason: plain.closedReason ?? null,
    participantCount: participants.length,
    acceptedCount: participants.filter((p) => p.consentStatus === "accepted").length,
    selfQuote: selfParticipant
      ? {
          intentId: String(selfParticipant.intentId),
          partySize: selfParticipant.partySize,
          coarseDestinationLabel: selfParticipant.coarseDestinationLabel,
          soloDistanceMeters: selfParticipant.soloDistanceMeters,
          soloDurationMinutes: selfParticipant.soloDurationMinutes,
          inVehicleDistanceMeters: selfParticipant.inVehicleDistanceMeters,
          inVehicleDurationMinutes: selfParticipant.inVehicleDurationMinutes,
          additionalDistanceMeters: selfParticipant.additionalDistanceMeters,
          additionalDurationMinutes: selfParticipant.additionalDurationMinutes,
          pickupDelayMinutes: selfParticipant.pickupDelayMinutes,
          soloEstimatedPaise: selfParticipant.soloEstimatedPaise,
          sharedEstimatedPaise: selfParticipant.sharedEstimatedPaise,
          perSeatPaise: selfParticipant.perSeatPaise,
          estimatedSavingsPaise: selfParticipant.estimatedSavingsPaise,
          savingsAvailable: selfParticipant.savingsAvailable,
          consentStatus: selfParticipant.consentStatus,
          respondedAtUtc: selfParticipant.respondedAtUtc ?? null,
        }
      : null,
    coParticipantsSummary: participants
      .filter((p) => String(p.passengerUserId) !== viewerUserId)
      .map((p, idx) => ({
        coRiderLabel: `Co-Rider Group #${idx + 1}`,
        partySize: p.partySize,
        coarseDestinationLabel: p.coarseDestinationLabel,
        consentStatus: p.consentStatus,
      })),
    disclaimer:
      "Planning commitment ONLY — does not dispatch a driver, confirm real pickup, or collect payment.",
  };
}

export async function expireStalePoolingStates(nowUtc: Date = new Date()): Promise<{
  expiredProposals: number;
  expiredIntents: number;
  releasedHolds: number;
}> {
  const staleProposals = await PoolingProposalModel.find({
    active: true,
    state: "pending_consent",
    consentDeadlineUtc: { $lte: nowUtc },
  });

  let expiredProposals = 0;
  for (const prop of staleProposals) {
    const flipped = await PoolingProposalModel.findOneAndUpdate(
      { _id: prop._id, state: "pending_consent", active: true },
      {
        $set: {
          state: "expired",
          active: false,
          closedReason: "Consent window expired before all participants accepted.",
        },
      },
      { new: true }
    );
    if (flipped) {
      expiredProposals += 1;
      const intentIds = flipped.participants.map((p) => p.intentId);
      await PoolingIntentModel.updateMany(
        {
          _id: { $in: intentIds },
          state: "proposed",
          expiresAtUtc: { $gt: nowUtc },
        },
        { $set: { state: "open" } }
      );
      for (const p of flipped.participants) {
        emitToUser(String(p.passengerUserId), "pooling.quote.expired", {
          proposalId: String(flipped._id),
          quoteVersion: flipped.quoteVersion,
          dataMode: flipped.dataMode,
          atUtc: nowUtc.toISOString(),
        });
      }
    }
  }

  const staleHolds = await PoolingCapacityHoldModel.find({
    active: true,
    expiresAtUtc: { $lte: nowUtc },
  });

  let releasedHolds = 0;
  for (const hold of staleHolds) {
    const flippedHold = await PoolingCapacityHoldModel.findOneAndUpdate(
      { _id: hold._id, active: true },
      {
        $set: {
          status: "expired",
          active: false,
          releasedAtUtc: nowUtc,
          releaseReason: "Capacity hold window expired.",
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (flippedHold) {
      releasedHolds += 1;
      await PoolingCapacityPoolModel.findOneAndUpdate(
        {
          poolKey: flippedHold.poolKey,
          dataMode: flippedHold.dataMode,
          activeReservedSeats: { $gte: flippedHold.seatsReserved },
        },
        {
          $inc: { activeReservedSeats: -flippedHold.seatsReserved, version: 1 },
          $set: { updatedAtUtc: nowUtc },
        }
      );
      await PoolingProposalModel.updateOne(
        {
          _id: flippedHold.proposalId,
          active: true,
          state: { $in: ["accepted_by_all", "ready_for_phase8_handoff"] },
        },
        {
          $set: {
            state: "expired",
            active: false,
            closedReason: "Planning hold window expired before Phase 8 activation.",
          },
        }
      );
    }
  }

  const expiredIntentDocs = await PoolingIntentModel.find({
    active: true,
    expiresAtUtc: { $lte: nowUtc },
  });

  let expiredIntents = 0;
  for (const intent of expiredIntentDocs) {
    const flipped = await PoolingIntentModel.findOneAndUpdate(
      { _id: intent._id, active: true },
      {
        $set: { state: "expired", active: false },
      },
      { new: true }
    );
    if (flipped) {
      expiredIntents += 1;
      emitToUser(String(flipped.passengerUserId), "pooling.intent.updated", {
        intentId: String(flipped._id),
        state: "expired",
        atUtc: nowUtc.toISOString(),
      });
    }
  }

  return { expiredProposals, expiredIntents, releasedHolds };
}

export interface CreatePoolingIntentInput {
  pickupStationCode: string;
  pickupZoneCode: string;
  destinationLat: number;
  destinationLng: number;
  destinationDisplayArea: string;
  partySize: number;
  requestedDepartureUtc: string | Date;
  departureFlexMinutes?: number;
  maxExtraDetourMinutes?: number;
  maxExtraDetourMeters?: number;
  sharingOptIn: boolean;
  preferredVehicleCategory?: "auto_rickshaw" | "electric_auto" | "shared_shuttle" | "van" | "cab" | null;
  accessibilityRequired?: boolean;
  sourceCommuteOccurrenceId?: string | mongoose.Types.ObjectId | null;
  idempotencyKey?: string;
}

export async function createPoolingIntent(
  userId: string | mongoose.Types.ObjectId,
  input: CreatePoolingIntentInput,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  await expireStalePoolingStates(nowUtc);

  const idem = await checkIdempotency({
    actorUserId: userId,
    operation: "create_intent",
    idempotencyKey: input.idempotencyKey,
    payload: input,
  });
  if (idem.hit) {
    return { ...idem.body, idempotentReplay: true };
  }

  const [poolingPolicy, farePolicy] = await Promise.all([
    getOrCreateActivePoolingPolicy(),
    getOrCreateActiveFarePolicy("SIMULATED"),
  ]);
  const gate = await evaluateRealPoolingGate(poolingPolicy);
  const dataMode: PositioningDataMode = gate.effectiveMode;

  validateCoordinates(input.destinationLat, input.destinationLng);
  if (!isWithinBengaluruBounds(input.destinationLat, input.destinationLng)) {
    throw new AppError(
      "Destination coordinates fall outside the Bengaluru metro last-mile service area.",
      400,
      "OUT_OF_CORRIDOR_BOUNDS"
    );
  }

  const requestedDep = new Date(input.requestedDepartureUtc);
  if (Number.isNaN(requestedDep.getTime())) {
    throw new AppError("Invalid requestedDepartureUtc.", 400, "INVALID_DEPARTURE_TIME");
  }
  if (
    requestedDep.getTime() < nowUtc.getTime() - 10 * 60_000 ||
    requestedDep.getTime() > nowUtc.getTime() + 24 * 60 * 60_000
  ) {
    throw new AppError(
      "Requested departure window must be within [-10 minutes, +24 hours] of current server time.",
      400,
      "DEPARTURE_OUT_OF_RANGE"
    );
  }

  const [station, zone] = await Promise.all([
    MetroStationModel.findOne({
      stationCode: input.pickupStationCode.trim().toUpperCase(),
      operationalStatus: { $in: ["operational", "partial"] },
    }).lean(),
    PickupZoneModel.findOne({
      zoneCode: input.pickupZoneCode.trim().toUpperCase(),
      reviewStatus: { $nin: ["rejected", "deactivated"] },
      operationalStatus: { $ne: "inactive" },
    }).lean(),
  ]);

  if (!station) {
    throw new AppError("Active corridor pickup station not found.", 404, "STATION_NOT_FOUND");
  }
  if (!zone || zone.stationCode !== station.stationCode) {
    throw new AppError(
      "Eligible pickup zone not found for the selected metro station.",
      404,
      "ZONE_NOT_FOUND"
    );
  }

  if (
    dataMode === "REAL" &&
    (zone.reviewStatus !== "field_verified" ||
      zone.operationalStatus !== "active" ||
      !zone.capacity ||
      zone.capacity < 1 ||
      !zone.parkingPermissions)
  ) {
    throw new AppError(
      "Selected pickup zone is not field-verified and authorized for REAL pooling.",
      409,
      "REAL_ZONE_INELIGIBLE"
    );
  }

  const disruptionBlocks = await getActiveDisruptionBlockingSets({
    dataMode,
    corridorId: station.corridorId,
    atUtc: nowUtc,
  });
  if (
    disruptionBlocks.closedStationCodes.has(station.stationCode.toUpperCase()) ||
    disruptionBlocks.restrictedZoneCodes.has(zone.zoneCode.toUpperCase())
  ) {
    throw new AppError(
      `Pickup zone ${zone.zoneCode} at ${station.stationCode} is impacted by an active ${dataMode} disruption; inspect alternatives first.`,
      409,
      "DISRUPTION_PICKUP_BLOCKED"
    );
  }

  const activeCount = await PoolingIntentModel.countDocuments({
    passengerUserId: userId,
    active: true,
    expiresAtUtc: { $gt: nowUtc },
  });
  if (activeCount >= 3) {
    throw new AppError(
      "Maximum of 3 concurrent active pooling intents reached; cancel an unused intent first.",
      429,
      "TOO_MANY_ACTIVE_INTENTS"
    );
  }

  // Compute comparable solo baseline cleanly
  const routingProvider = getActiveRoutingProvider();
  const effectiveFarePolicy =
    dataMode === "REAL"
      ? await getOrCreateActiveFarePolicy("REAL")
      : farePolicy;

  const soloRoute = routingProvider.estimateSoloRoute(
    {
      lat: zone.location.coordinates[1],
      lng: zone.location.coordinates[0],
      label: zone.zoneCode,
    },
    {
      lat: input.destinationLat,
      lng: input.destinationLng,
      label: input.destinationDisplayArea,
    }
  );

  let soloBaselineEstimate: IPoolingIntent["soloBaselineEstimate"];
  if (!soloRoute.available) {
    soloBaselineEstimate = {
      totalPaise: null,
      distanceMeters: null,
      durationMinutes: null,
      provenance: "UNAVAILABLE",
      unavailableReason:
        soloRoute.unavailableReason ?? "Routing provider unavailable.",
    };
  } else if (!effectiveFarePolicy) {
    soloBaselineEstimate = {
      totalPaise: null,
      distanceMeters: soloRoute.distanceMeters,
      durationMinutes: soloRoute.durationMinutes,
      provenance: "UNAVAILABLE",
      unavailableReason: "Active fare estimate policy unavailable for current mode.",
    };
  } else {
    const soloFare = computeSoloFareEstimatePaise({
      distanceMeters: soloRoute.distanceMeters,
      durationMinutes: soloRoute.durationMinutes,
      policy: effectiveFarePolicy,
    });
    soloBaselineEstimate = {
      totalPaise: soloFare.totalPaise,
      distanceMeters: soloRoute.distanceMeters,
      durationMinutes: soloRoute.durationMinutes,
      provenance: effectiveFarePolicy.provenance,
      unavailableReason: null,
    };
  }

  const expiresAtUtc = new Date(
    Math.min(
      nowUtc.getTime() + poolingPolicy.intentTtlSeconds * 1000,
      requestedDep.getTime() + (input.departureFlexMinutes ?? 10) * 60_000 + 20 * 60_000
    )
  );

  const intent = await PoolingIntentModel.create({
    passengerUserId: userId,
    dataMode,
    corridorId: station.corridorId,
    pickupStationId: station._id,
    pickupStationCode: station.stationCode,
    pickupZoneId: zone._id,
    pickupZoneCode: zone.zoneCode,
    pickupPoint: zone.location,
    destinationPoint: {
      type: "Point",
      coordinates: [input.destinationLng, input.destinationLat],
    },
    destinationDisplayArea: input.destinationDisplayArea,
    partySize: input.partySize,
    requestedDepartureUtc: requestedDep,
    departureFlexMinutes: input.departureFlexMinutes ?? 10,
    maxExtraDetourMinutes:
      input.maxExtraDetourMinutes ?? poolingPolicy.defaultMaxDetourMinutes,
    maxExtraDetourMeters:
      input.maxExtraDetourMeters ?? poolingPolicy.defaultMaxDetourMeters,
    sharingOptIn: input.sharingOptIn,
    preferredVehicleCategory: input.preferredVehicleCategory ?? null,
    accessibilityRequired: Boolean(input.accessibilityRequired),
    soloBaselineEstimate,
    state: "open",
    active: true,
    intentVersion: 1,
    sourceCommuteOccurrenceId: input.sourceCommuteOccurrenceId
      ? new mongoose.Types.ObjectId(String(input.sourceCommuteOccurrenceId))
      : null,
    idempotencyKey: input.idempotencyKey ?? null,
    expiresAtUtc,
  });

  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "passenger",
    actionType: "POOLING_INTENT_CREATED",
    targetResource: "PoolingIntents",
    targetId: String(intent._id),
    safeMetadata: {
      dataMode,
      pickupStationCode: station.stationCode,
      pickupZoneCode: zone.zoneCode,
      partySize: input.partySize,
      sharingOptIn: input.sharingOptIn,
      destinationDisplayArea: input.destinationDisplayArea,
    },
    correlationId,
    result: "success",
  });

  emitToUser(String(userId), "pooling.intent.updated", {
    intentId: String(intent._id),
    state: intent.state,
    dataMode,
    atUtc: nowUtc.toISOString(),
  });

  const payload = {
    intent,
    gate,
    disclosure:
      "Planning intent saved (simulated/planning only). Does not dispatch a driver or confirm a commercial booking.",
    idempotentReplay: false,
  };
  await saveIdempotency({
    actorUserId: userId,
    operation: "create_intent",
    idempotencyKey: input.idempotencyKey,
    fingerprint: idem.fingerprint,
    statusCode: 201,
    body: JSON.parse(JSON.stringify(payload)),
  });

  return payload;
}

export async function listMyPoolingIntents(
  userId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
) {
  await expireStalePoolingStates(nowUtc);
  const intents = await PoolingIntentModel.find({ passengerUserId: userId })
    .sort({ createdAt: -1 })
    .limit(25)
    .lean();
  const gate = await evaluateRealPoolingGate();
  return { intents, gate };
}

export async function updatePoolingIntent(
  userId: string | mongoose.Types.ObjectId,
  intentId: string,
  updates: Partial<{
    destinationDisplayArea: string;
    partySize: number;
    requestedDepartureUtc: string | Date;
    departureFlexMinutes: number;
    maxExtraDetourMinutes: number;
    maxExtraDetourMeters: number;
    sharingOptIn: boolean;
  }>,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  await expireStalePoolingStates(nowUtc);
  if (!mongoose.Types.ObjectId.isValid(intentId)) {
    throw new AppError("Invalid intent ID.", 400, "INVALID_ID");
  }

  const intent = await PoolingIntentModel.findOne({
    _id: intentId,
    passengerUserId: userId,
  });
  if (!intent) {
    throw new AppError("Pooling intent not found.", 404, "INTENT_NOT_FOUND");
  }
  if (!intent.active || intent.state === "committed") {
    throw new AppError(
      `Cannot edit intent in state '${intent.state}'.`,
      409,
      "INTENT_NOT_EDITABLE"
    );
  }

  if (updates.destinationDisplayArea !== undefined) {
    intent.destinationDisplayArea = updates.destinationDisplayArea;
  }
  if (updates.partySize !== undefined) intent.partySize = updates.partySize;
  if (updates.requestedDepartureUtc !== undefined) {
    const dep = new Date(updates.requestedDepartureUtc);
    if (Number.isNaN(dep.getTime())) {
      throw new AppError("Invalid departure timestamp.", 400, "INVALID_DEPARTURE_TIME");
    }
    intent.requestedDepartureUtc = dep;
  }
  if (updates.departureFlexMinutes !== undefined) {
    intent.departureFlexMinutes = updates.departureFlexMinutes;
  }
  if (updates.maxExtraDetourMinutes !== undefined) {
    intent.maxExtraDetourMinutes = updates.maxExtraDetourMinutes;
  }
  if (updates.maxExtraDetourMeters !== undefined) {
    intent.maxExtraDetourMeters = updates.maxExtraDetourMeters;
  }
  if (updates.sharingOptIn !== undefined) {
    intent.sharingOptIn = updates.sharingOptIn;
  }

  intent.intentVersion += 1;
  intent.state = "open";
  await intent.save();

  // Material intent changes supersede any pending proposals involving this intent cleanly
  const affectedProposals = await PoolingProposalModel.find({
    "participants.intentId": intent._id,
    state: "pending_consent",
    active: true,
  });

  for (const prop of affectedProposals) {
    await PoolingProposalModel.updateOne(
      { _id: prop._id, state: "pending_consent" },
      {
        $set: {
          state: "superseded",
          active: false,
          closedReason:
            "A participant modified intent constraints; previous quote invalidated for re-consent.",
        },
      }
    );
    const otherIntentIds = prop.participants
      .map((p) => p.intentId)
      .filter((id) => String(id) !== String(intent._id));
    if (otherIntentIds.length > 0) {
      await PoolingIntentModel.updateMany(
        { _id: { $in: otherIntentIds }, state: "proposed", expiresAtUtc: { $gt: nowUtc } },
        { $set: { state: "open" } }
      );
    }
    for (const p of prop.participants) {
      emitToUser(String(p.passengerUserId), "pooling.proposal.updated", {
        proposalId: String(prop._id),
        state: "superseded",
        atUtc: nowUtc.toISOString(),
      });
    }
  }

  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "passenger",
    actionType: "POOLING_INTENT_UPDATED",
    targetResource: "PoolingIntents",
    targetId: String(intent._id),
    safeMetadata: { intentVersion: intent.intentVersion },
    correlationId,
    result: "success",
  });

  emitToUser(String(userId), "pooling.intent.updated", {
    intentId: String(intent._id),
    intentVersion: intent.intentVersion,
    state: intent.state,
    atUtc: nowUtc.toISOString(),
  });

  return intent;
}

export async function cancelPoolingIntent(
  userId: string | mongoose.Types.ObjectId,
  intentId: string,
  reason?: string,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  await expireStalePoolingStates(nowUtc);
  if (!mongoose.Types.ObjectId.isValid(intentId)) {
    throw new AppError("Invalid intent ID.", 400, "INVALID_ID");
  }

  const intent = await PoolingIntentModel.findOne({
    _id: intentId,
    passengerUserId: userId,
  });
  if (!intent) {
    throw new AppError("Pooling intent not found.", 404, "INTENT_NOT_FOUND");
  }
  if (!intent.active) {
    return intent;
  }

  intent.state = "cancelled";
  intent.active = false;
  intent.cancelledAtUtc = nowUtc;
  intent.cancelReason = reason?.trim() || "Withdrawn by passenger.";
  await intent.save();

  // Release any active proposals & holds tied to this intent without moving partners silently
  const activeProps = await PoolingProposalModel.find({
    "participants.intentId": intent._id,
    active: true,
  });

  for (const prop of activeProps) {
    await releaseProposalAndHold(
      prop,
      "cancelled",
      "A participant cancelled their pooling intent.",
      nowUtc,
      String(intent._id)
    );
  }

  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "passenger",
    actionType: "POOLING_INTENT_CANCELLED",
    targetResource: "PoolingIntents",
    targetId: String(intent._id),
    safeMetadata: { reason: intent.cancelReason },
    correlationId,
    result: "success",
  });

  emitToUser(String(userId), "pooling.intent.updated", {
    intentId: String(intent._id),
    state: "cancelled",
    atUtc: nowUtc.toISOString(),
  });

  return intent;
}

async function releaseProposalAndHold(
  prop: IPoolingProposal,
  targetState: "cancelled" | "declined" | "superseded",
  reason: string,
  nowUtc: Date,
  excludeIntentId?: string
): Promise<void> {
  const flippedProp = await PoolingProposalModel.findOneAndUpdate(
    { _id: prop._id, active: true },
    { $set: { state: targetState, active: false, closedReason: reason } },
    { new: true }
  );
  if (!flippedProp) return;

  const hold = await PoolingCapacityHoldModel.findOneAndUpdate(
    { proposalId: flippedProp._id, active: true },
    {
      $set: {
        status: "released",
        active: false,
        releasedAtUtc: nowUtc,
        releaseReason: reason,
      },
      $inc: { version: 1 },
    },
    { new: true }
  );

  if (hold) {
    await PoolingCapacityPoolModel.findOneAndUpdate(
      {
        poolKey: hold.poolKey,
        dataMode: hold.dataMode,
        activeReservedSeats: { $gte: hold.seatsReserved },
      },
      {
        $inc: { activeReservedSeats: -hold.seatsReserved, version: 1 },
        $set: { updatedAtUtc: nowUtc },
      }
    );
    emitToRole("admin", "pooling.capacity.invalidated", {
      pickupZoneCode: hold.pickupZoneCode,
      dataMode: hold.dataMode,
      atUtc: nowUtc.toISOString(),
    });
  }

  const reopenIds = flippedProp.participants
    .map((p) => p.intentId)
    .filter((id) => !excludeIntentId || String(id) !== excludeIntentId);
  if (reopenIds.length > 0) {
    await PoolingIntentModel.updateMany(
      {
        _id: { $in: reopenIds },
        state: { $in: ["proposed", "committed"] },
        expiresAtUtc: { $gt: nowUtc },
      },
      { $set: { state: "open" } }
    );
  }

  for (const p of flippedProp.participants) {
    emitToUser(String(p.passengerUserId), "pooling.proposal.updated", {
      proposalId: String(flippedProp._id),
      state: targetState,
      atUtc: nowUtc.toISOString(),
    });
  }
}

export async function invalidatePassengerPoolingOnAccountSuspension(
  userId: string | mongoose.Types.ObjectId,
  reason: string,
  correlationId?: string,
  nowUtc: Date = new Date()
): Promise<void> {
  const intents = await PoolingIntentModel.find({
    passengerUserId: userId,
    active: true,
  });
  for (const intent of intents) {
    await cancelPoolingIntent(userId, String(intent._id), reason, correlationId, nowUtc);
  }
}

function toEvalInput(doc: IPoolingIntent): IntentEvaluationInput {
  return {
    intentId: String(doc._id),
    passengerUserId: String(doc.passengerUserId),
    intentVersion: doc.intentVersion,
    dataMode: doc.dataMode,
    pickupStationId: String(doc.pickupStationId),
    pickupStationCode: doc.pickupStationCode,
    pickupZoneId: String(doc.pickupZoneId),
    pickupZoneCode: doc.pickupZoneCode,
    pickupLat: doc.pickupPoint.coordinates[1],
    pickupLng: doc.pickupPoint.coordinates[0],
    destinationLat: doc.destinationPoint.coordinates[1],
    destinationLng: doc.destinationPoint.coordinates[0],
    destinationDisplayArea: doc.destinationDisplayArea,
    partySize: doc.partySize,
    requestedDepartureUtc: doc.requestedDepartureUtc,
    departureFlexMinutes: doc.departureFlexMinutes,
    maxExtraDetourMinutes: doc.maxExtraDetourMinutes,
    maxExtraDetourMeters: doc.maxExtraDetourMeters,
    sharingOptIn: doc.sharingOptIn,
    preferredVehicleCategory: doc.preferredVehicleCategory ?? null,
  };
}

export async function findAndProposeMatchesForIntent(
  userId: string | mongoose.Types.ObjectId,
  intentId: string,
  options: { idempotencyKey?: string } = {},
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  await expireStalePoolingStates(nowUtc);
  if (!mongoose.Types.ObjectId.isValid(intentId)) {
    throw new AppError("Invalid intent ID.", 400, "INVALID_ID");
  }

  const idem = await checkIdempotency({
    actorUserId: userId,
    operation: "generate_matches",
    idempotencyKey: options.idempotencyKey,
    payload: { intentId },
  });
  if (idem.hit) {
    return { ...idem.body, idempotentReplay: true };
  }

  const anchor = await PoolingIntentModel.findOne({
    _id: intentId,
    passengerUserId: userId,
  });
  if (!anchor) {
    throw new AppError("Pooling intent not found.", 404, "INTENT_NOT_FOUND");
  }
  if (!anchor.active || anchor.state === "committed") {
    throw new AppError(
      `Intent in state '${anchor.state}' cannot search for new matches.`,
      409,
      "INTENT_NOT_SEARCHABLE"
    );
  }
  if (!anchor.sharingOptIn) {
    throw new AppError(
      "Explicit sharingOptIn=true consent is required before searching shared pool matches.",
      403,
      "SHARING_CONSENT_REQUIRED"
    );
  }

  // Return existing active pending proposal if already formed cleanly for this exact version
  const existingPending = await PoolingProposalModel.findOne({
    "participants.intentId": anchor._id,
    state: "pending_consent",
    active: true,
    consentDeadlineUtc: { $gt: nowUtc },
  });
  if (existingPending) {
    const selfPart = existingPending.participants.find(
      (p) => String(p.intentId) === String(anchor._id)
    );
    if (selfPart && selfPart.intentVersionAtQuote === anchor.intentVersion) {
      return {
        matched: true,
        proposal: sanitizeProposalForParticipant(existingPending, String(userId)),
        noMatchReasons: [],
        evaluatedCandidatesCount: existingPending.participants.length - 1,
        idempotentReplay: false,
      };
    }
  }

  const poolingPolicy = await getOrCreateActivePoolingPolicy();
  const gate = await evaluateRealPoolingGate(poolingPolicy);
  if (anchor.dataMode === "REAL" && !gate.realOperationalEnabled) {
    throw new AppError(
      `REAL pooling blocked: ${gate.blockingReasons.join(" ")}`,
      409,
      "REAL_POOLING_LOCKED"
    );
  }

  const farePolicy = await getOrCreateActiveFarePolicy(anchor.dataMode);
  if (!farePolicy) {
    return {
      matched: false,
      proposal: null,
      noMatchReasons: ["ROUTING_UNAVAILABLE"],
      evaluatedCandidatesCount: 0,
      disclosure: `No authorized fare policy exists for '${anchor.dataMode}' mode.`,
    };
  }

  const routingProvider = getActiveRoutingProvider();
  const zone = await PickupZoneModel.findById(anchor.pickupZoneId).lean();
  if (!zone) {
    throw new AppError("Pickup zone not found.", 404, "ZONE_NOT_FOUND");
  }

  // Determine available vehicle capacity headroom
  let assumedVehicleCapacity = poolingPolicy.maxVehiclePassengerSeats;
  if (anchor.dataMode === "REAL") {
    const supply = await computeCorridorSupplySnapshots({
      corridorId: anchor.corridorId,
      horizonMinutes: 15,
      nowUtc,
      persistSnapshots: false,
    });
    const stSupply = supply.stations.find(
      (s) => s.stationCode === anchor.pickupStationCode
    );
    if (!stSupply || stSupply.presentSeats <= 0) {
      return {
        matched: false,
        proposal: null,
        noMatchReasons: ["CAPACITY_LIMIT_EXCEEDED"],
        evaluatedCandidatesCount: 0,
        disclosure: "No verified fresh vehicle capacity currently available at this station.",
      };
    }
    assumedVehicleCapacity = Math.min(assumedVehicleCapacity, stSupply.presentSeats);
  }

  const flexMs = anchor.departureFlexMinutes * 60_000;
  const candidateDocs = await PoolingIntentModel.find({
    _id: { $ne: anchor._id },
    passengerUserId: { $ne: anchor.passengerUserId },
    dataMode: anchor.dataMode,
    pickupZoneCode: anchor.pickupZoneCode,
    state: "open",
    active: true,
    sharingOptIn: true,
    expiresAtUtc: { $gt: nowUtc },
    requestedDepartureUtc: {
      $gte: new Date(anchor.requestedDepartureUtc.getTime() - flexMs),
      $lte: new Date(anchor.requestedDepartureUtc.getTime() + flexMs),
    },
  })
    .sort({ requestedDepartureUtc: 1, _id: 1 })
    .limit(poolingPolicy.maxCandidateSearchLimit)
    .exec();

  const searchResult = searchCompatibleGroupsForAnchor({
    anchor: toEvalInput(anchor),
    candidates: candidateDocs.map(toEvalInput),
    routingProvider,
    farePolicy,
    scoringWeights: poolingPolicy.weights,
    minCompatibilityScore: poolingPolicy.minCompatibilityScore,
    maxGroupParties: poolingPolicy.maxGroupParties,
    assumedVehicleCapacity,
    maxCandidateEvals: poolingPolicy.maxCandidateSearchLimit * 2,
  });

  if (!searchResult.bestGroup) {
    return {
      matched: false,
      proposal: null,
      noMatchReasons: searchResult.noMatchReasons,
      evaluatedCandidatesCount: searchResult.evaluatedCandidatesCount,
      disclosure:
        "No compatible pool found respecting your detour and departure limits. You may edit constraints voluntarily or choose solo travel.",
    };
  }

  const best = searchResult.bestGroup;
  const consentDeadlineUtc = new Date(
    Math.min(
      nowUtc.getTime() + poolingPolicy.proposalTtlSeconds * 1000,
      ...best.participants.map((p) => {
        const doc =
          p.input.intentId === String(anchor._id)
            ? anchor
            : candidateDocs.find((c) => String(c._id) === p.input.intentId);
        return doc ? doc.expiresAtUtc.getTime() : nowUtc.getTime() + 300_000;
      })
    )
  );

  const proposalCode = `POOL-${anchor.dataMode.slice(0, 3)}-${crypto
    .randomBytes(4)
    .toString("hex")
    .toUpperCase()}`;
  const isFieldVerified =
    zone.reviewStatus === "field_verified" && zone.operationalStatus === "active";

  const proposal = await PoolingProposalModel.create({
    proposalCode,
    dataMode: anchor.dataMode,
    corridorId: anchor.corridorId,
    pickupStationId: anchor.pickupStationId,
    pickupStationCode: anchor.pickupStationCode,
    pickupZoneId: anchor.pickupZoneId,
    pickupZoneCode: anchor.pickupZoneCode,
    pickupZoneReviewStatus: zone.reviewStatus,
    pickupZoneOperationalStatus: zone.operationalStatus,
    isSimulatedZoneFallback: !isFieldVerified,
    quoteVersion: 1,
    state: "pending_consent",
    active: true,
    requiredSeats: best.requiredSeats,
    vehicleCategory: anchor.preferredVehicleCategory ?? farePolicy.vehicleCategory,
    assumedVehicleCapacity,
    compatibilityScore: best.compatibilityScore,
    scoreBreakdown: best.scoreBreakdown,
    reasonCodes: best.reasonCodes,
    routeSummary: {
      routingProviderId: best.routingProviderId,
      routingProvenance: best.routingProvenance,
      routingDisclaimer: best.routingDisclaimer,
      totalDistanceMeters: best.totalDistanceMeters,
      totalDurationMinutes: best.totalDurationMinutes,
      segmentOccupancyMaxSeats: best.segmentOccupancyMaxSeats,
      stops: best.stops,
    },
    participants: best.participants.map((p, idx) => {
      const alloc = best.fareAllocation.participantAllocations[idx];
      return {
        intentId: new mongoose.Types.ObjectId(p.input.intentId),
        passengerUserId: new mongoose.Types.ObjectId(p.input.passengerUserId),
        intentVersionAtQuote: p.input.intentVersion,
        partySize: p.input.partySize,
        coarseDestinationLabel: p.input.destinationDisplayArea,
        soloDistanceMeters: p.soloDistanceMeters,
        soloDurationMinutes: p.soloDurationMinutes,
        inVehicleDistanceMeters: p.inVehicleDistanceMeters,
        inVehicleDurationMinutes: p.inVehicleDurationMinutes,
        additionalDistanceMeters: p.additionalDistanceMeters,
        additionalDurationMinutes: p.additionalDurationMinutes,
        pickupDelayMinutes: p.pickupDelayMinutes,
        soloEstimatedPaise: alloc.soloComparablePaise,
        sharedEstimatedPaise: alloc.partyTotalPaise,
        perSeatPaise: alloc.perSeatPaise,
        estimatedSavingsPaise: alloc.estimatedSavingsPaise,
        savingsAvailable: alloc.savingsAvailable,
        consentStatus: "pending",
        respondedAtUtc: null,
      };
    }),
    fareSummary: {
      currency: "INR",
      totalGroupPaise: best.fareAllocation.groupTotalPaise,
      sumParticipantPaise: best.fareAllocation.sumParticipantPaise,
      farePolicyVersionTag: farePolicy.versionTag,
      attributionMethod: farePolicy.attributionMethod,
      provenance: farePolicy.provenance,
      quoteHash: best.fareAllocation.quoteHash,
      isFictionalSimulationTariff: farePolicy.isFictionalSimulationTariff,
    },
    poolingPolicyVersionTag: poolingPolicy.versionTag,
    consentDeadlineUtc,
  });

  await FareEstimateModel.create({
    proposalId: proposal._id,
    quoteVersion: proposal.quoteVersion,
    dataMode: anchor.dataMode,
    currency: "INR",
    groupTotalPaise: best.fareAllocation.groupTotalPaise,
    baseComponentPaise: best.fareAllocation.baseComponentPaise,
    distanceComponentPaise: best.fareAllocation.distanceComponentPaise,
    durationComponentPaise: best.fareAllocation.durationComponentPaise,
    conservationVerified: best.fareAllocation.conservationVerified,
    policyVersionTag: farePolicy.versionTag,
    attributionMethod: farePolicy.attributionMethod,
    routingProviderId: best.routingProviderId,
    routingProvenance: best.routingProvenance,
    assumptions: farePolicy.assumptions,
    quoteHash: best.fareAllocation.quoteHash,
    expiresAtUtc: consentDeadlineUtc,
    participantBreakdowns: best.participants.map((p, idx) => {
      const alloc = best.fareAllocation.participantAllocations[idx];
      return {
        intentId: new mongoose.Types.ObjectId(p.input.intentId),
        passengerUserId: new mongoose.Types.ObjectId(p.input.passengerUserId),
        partySize: p.input.partySize,
        baseSharePaise: alloc.baseSharePaise,
        segmentDistanceSharePaise: alloc.segmentDistanceSharePaise,
        durationSharePaise: alloc.durationSharePaise,
        remainderAdjustedPaise: alloc.remainderAdjustedPaise,
        partyTotalPaise: alloc.partyTotalPaise,
        perSeatPaise: alloc.perSeatPaise,
        soloComparablePaise: alloc.soloComparablePaise,
        estimatedSavingsPaise: alloc.estimatedSavingsPaise,
      };
    }),
  });

  await PoolingIntentModel.updateMany(
    {
      _id: { $in: best.intentIds.map((id) => new mongoose.Types.ObjectId(id)) },
      state: "open",
    },
    { $set: { state: "proposed" } }
  );

  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "passenger",
    actionType: "POOLING_PROPOSAL_GENERATED",
    targetResource: "PoolingProposals",
    targetId: String(proposal._id),
    safeMetadata: {
      proposalCode,
      dataMode: proposal.dataMode,
      participantCount: proposal.participants.length,
      requiredSeats: proposal.requiredSeats,
      totalGroupPaise: proposal.fareSummary.totalGroupPaise,
      compatibilityScore: proposal.compatibilityScore,
    },
    correlationId,
    result: "success",
  });

  for (const p of proposal.participants) {
    emitToUser(String(p.passengerUserId), "pooling.proposal.updated", {
      proposalId: String(proposal._id),
      state: proposal.state,
      quoteVersion: proposal.quoteVersion,
      atUtc: nowUtc.toISOString(),
    });
  }

  const responsePayload = {
    matched: true,
    proposal: sanitizeProposalForParticipant(proposal, String(userId)),
    noMatchReasons: [],
    evaluatedCandidatesCount: searchResult.evaluatedCandidatesCount,
    idempotentReplay: false,
  };
  await saveIdempotency({
    actorUserId: userId,
    operation: "generate_matches",
    idempotencyKey: options.idempotencyKey,
    fingerprint: idem.fingerprint,
    statusCode: 200,
    body: JSON.parse(JSON.stringify(responsePayload)),
  });

  return responsePayload;
}

export async function listMyProposals(
  userId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
) {
  await expireStalePoolingStates(nowUtc);
  const proposals = await PoolingProposalModel.find({
    "participants.passengerUserId": userId,
  })
    .sort({ createdAt: -1 })
    .limit(25)
    .lean();
  return proposals.map((p) => sanitizeProposalForParticipant(p, String(userId)));
}

export async function getProposalByIdForParticipant(
  userId: string | mongoose.Types.ObjectId,
  proposalId: string,
  nowUtc: Date = new Date()
) {
  await expireStalePoolingStates(nowUtc);
  if (!mongoose.Types.ObjectId.isValid(proposalId)) {
    throw new AppError("Invalid proposal ID.", 400, "INVALID_ID");
  }
  const proposal = await PoolingProposalModel.findById(proposalId).lean();
  if (!proposal) {
    throw new AppError("Pooling proposal not found.", 404, "PROPOSAL_NOT_FOUND");
  }
  const isParticipant = proposal.participants.some(
    (p) => String(p.passengerUserId) === String(userId)
  );
  if (!isParticipant) {
    throw new AppError(
      "You are not a participant in this pooling proposal.",
      403,
      "NOT_PROPOSAL_PARTICIPANT"
    );
  }
  return sanitizeProposalForParticipant(proposal, String(userId));
}

export async function acceptPoolingProposal(
  userId: string | mongoose.Types.ObjectId,
  proposalId: string,
  input: { quoteVersion: number; idempotencyKey?: string },
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  await expireStalePoolingStates(nowUtc);
  if (!mongoose.Types.ObjectId.isValid(proposalId)) {
    throw new AppError("Invalid proposal ID.", 400, "INVALID_ID");
  }

  const idem = await checkIdempotency({
    actorUserId: userId,
    operation: `accept_proposal:${proposalId}`,
    idempotencyKey: input.idempotencyKey,
    payload: { quoteVersion: input.quoteVersion },
  });
  if (idem.hit) {
    return { ...idem.body, idempotentReplay: true };
  }

  const proposal = await PoolingProposalModel.findById(proposalId);
  if (!proposal) {
    throw new AppError("Pooling proposal not found.", 404, "PROPOSAL_NOT_FOUND");
  }

  const selfIdx = proposal.participants.findIndex(
    (p) => String(p.passengerUserId) === String(userId)
  );
  if (selfIdx === -1) {
    throw new AppError(
      "You are not a participant in this pooling proposal.",
      403,
      "NOT_PROPOSAL_PARTICIPANT"
    );
  }

  if (proposal.quoteVersion !== input.quoteVersion) {
    throw new AppError(
      `Quote version mismatch (expected ${proposal.quoteVersion}, got ${input.quoteVersion}). Refresh quote before accepting.`,
      409,
      "STALE_QUOTE_VERSION"
    );
  }

  if (proposal.state !== "pending_consent") {
    throw new AppError(
      `Proposal is in state '${proposal.state}' and cannot accept consent.`,
      409,
      "PROPOSAL_NOT_PENDING_CONSENT"
    );
  }

  if (proposal.consentDeadlineUtc.getTime() <= nowUtc.getTime()) {
    await releaseProposalAndHold(
      proposal,
      "superseded",
      "Quote expired during acceptance.",
      nowUtc
    );
    throw new AppError(
      "Pooling quote consent deadline has expired.",
      409,
      "QUOTE_EXPIRED"
    );
  }

  // Re-check all intents still match their quoted version and are open/proposed
  const participantIntentDocs = await PoolingIntentModel.find({
    _id: { $in: proposal.participants.map((p) => p.intentId) },
  });
  const intentMap = new Map(participantIntentDocs.map((d) => [String(d._id), d]));

  for (const p of proposal.participants) {
    const iDoc = intentMap.get(String(p.intentId));
    if (
      !iDoc ||
      !iDoc.active ||
      iDoc.intentVersion !== p.intentVersionAtQuote ||
      iDoc.expiresAtUtc.getTime() <= nowUtc.getTime() ||
      !["open", "proposed"].includes(iDoc.state)
    ) {
      await releaseProposalAndHold(
        proposal,
        "superseded",
        "One or more intents changed or expired; quote invalidated for re-consent.",
        nowUtc
      );
      throw new AppError(
        "Participant intent changed or expired; a fresh quote is required.",
        409,
        "INTENT_MODIFIED_RECONSENT_REQUIRED"
      );
    }
  }

  // Record this participant's consent atomically
  const updatedProp = await PoolingProposalModel.findOneAndUpdate(
    {
      _id: proposal._id,
      state: "pending_consent",
      quoteVersion: input.quoteVersion,
      [`participants.${selfIdx}.passengerUserId`]: userId,
    },
    {
      $set: {
        [`participants.${selfIdx}.consentStatus`]: "accepted",
        [`participants.${selfIdx}.respondedAtUtc`]: nowUtc,
      },
    },
    { new: true }
  );

  if (!updatedProp) {
    throw new AppError(
      "Proposal state changed concurrently; reload proposal status.",
      409,
      "CONCURRENT_PROPOSAL_CONFLICT"
    );
  }

  const allAccepted = updatedProp.participants.every(
    (p) => p.consentStatus === "accepted"
  );

  if (!allAccepted) {
    await recordAuditLog({
      actorUserId: String(userId),
      actorRole: "passenger",
      actionType: "POOLING_PROPOSAL_CONSENT_RECORDED",
      targetResource: "PoolingProposals",
      targetId: String(updatedProp._id),
      safeMetadata: {
        quoteVersion: updatedProp.quoteVersion,
        allAccepted: false,
      },
      correlationId,
      result: "success",
    });

    for (const p of updatedProp.participants) {
      emitToUser(String(p.passengerUserId), "pooling.proposal.updated", {
        proposalId: String(updatedProp._id),
        state: updatedProp.state,
        acceptedCount: updatedProp.participants.filter(
          (x) => x.consentStatus === "accepted"
        ).length,
        atUtc: nowUtc.toISOString(),
      });
    }

    const partialPayload = {
      committed: false,
      proposal: sanitizeProposalForParticipant(updatedProp, String(userId)),
      idempotentReplay: false,
    };
    await saveIdempotency({
      actorUserId: userId,
      operation: `accept_proposal:${proposalId}`,
      idempotencyKey: input.idempotencyKey,
      fingerprint: idem.fingerprint,
      statusCode: 200,
      body: JSON.parse(JSON.stringify(partialPayload)),
    });
    return partialPayload;
  }

  // Final mutual commit boundary: atomic pool reservation + CAS intent locks + partial unique hold
  const poolingPolicy = await getOrCreateActivePoolingPolicy();
  const gate = await evaluateRealPoolingGate(poolingPolicy);
  if (updatedProp.dataMode === "REAL" && !gate.realOperationalEnabled) {
    throw new AppError(
      "Real pooling activation is disabled; cannot finalize REAL commit.",
      409,
      "REAL_POOLING_LOCKED"
    );
  }

  const maxPoolSeats =
    updatedProp.dataMode === "SIMULATED"
      ? poolingPolicy.simulatedPoolSeatsPerZoneWindow
      : updatedProp.assumedVehicleCapacity;
  const poolKey = buildPoolKey(
    updatedProp.pickupZoneCode,
    participantIntentDocs[0].requestedDepartureUtc
  );

  await PoolingCapacityPoolModel.updateOne(
    { poolKey, dataMode: updatedProp.dataMode },
    {
      $setOnInsert: {
        poolKey,
        pickupZoneId: updatedProp.pickupZoneId,
        pickupZoneCode: updatedProp.pickupZoneCode,
        dataMode: updatedProp.dataMode,
        activeReservedSeats: 0,
        version: 0,
        updatedAtUtc: nowUtc,
      },
    },
    { upsert: true }
  );

  const poolReserved = await PoolingCapacityPoolModel.findOneAndUpdate(
    {
      poolKey,
      dataMode: updatedProp.dataMode,
      activeReservedSeats: {
        $lte: Math.max(0, maxPoolSeats - updatedProp.requiredSeats),
      },
    },
    {
      $inc: { activeReservedSeats: updatedProp.requiredSeats, version: 1 },
      $set: { updatedAtUtc: nowUtc },
    },
    { new: true }
  );

  if (!poolReserved) {
    await releaseProposalAndHold(
      updatedProp,
      "superseded",
      "Pooled zone capacity limit reached at commit boundary.",
      nowUtc
    );
    throw new AppError(
      "Simulated pool capacity limit reached at this pickup zone.",
      409,
      "POOL_CAPACITY_EXHAUSTED"
    );
  }

  // Atomic CAS transition per intent with compensating rollback on conflict
  const lockedIntentIds: mongoose.Types.ObjectId[] = [];
  let holdCreated = false;
  try {
    for (const p of updatedProp.participants) {
      const casIntent = await PoolingIntentModel.findOneAndUpdate(
        {
          _id: p.intentId,
          state: { $in: ["open", "proposed"] },
          intentVersion: p.intentVersionAtQuote,
          active: true,
          expiresAtUtc: { $gt: nowUtc },
          dataMode: updatedProp.dataMode,
        },
        { $set: { state: "committed" } },
        { new: true }
      );
      if (!casIntent) {
        throw new AppError(
          "One or more intents were concurrently committed or modified.",
          409,
          "INTENT_COMMIT_CONFLICT"
        );
      }
      lockedIntentIds.push(casIntent._id as mongoose.Types.ObjectId);
    }

    const holdExpiresAt = new Date(
      nowUtc.getTime() + poolingPolicy.proposalTtlSeconds * 2 * 1000
    );

    await PoolingCapacityHoldModel.create({
      proposalId: updatedProp._id,
      poolKey,
      dataMode: updatedProp.dataMode,
      pickupZoneId: updatedProp.pickupZoneId,
      pickupZoneCode: updatedProp.pickupZoneCode,
      seatsReserved: updatedProp.requiredSeats,
      intentIds: lockedIntentIds,
      vehicleClassToken:
        updatedProp.dataMode === "SIMULATED"
          ? `SIM_CLASS_${updatedProp.vehicleCategory.toUpperCase()}`
          : `REAL_CLASS_${updatedProp.vehicleCategory.toUpperCase()}`,
      status: "committed",
      active: true,
      expiresAtUtc: holdExpiresAt,
      version: 1,
    });
    holdCreated = true;

    const committedProp = await PoolingProposalModel.findOneAndUpdate(
      { _id: updatedProp._id, state: "pending_consent" },
      {
        $set: {
          state: "ready_for_phase8_handoff",
          committedAtUtc: nowUtc,
        },
      },
      { new: true }
    );
    if (!committedProp) {
      throw new AppError(
        "Proposal closed concurrently before final commit.",
        409,
        "CONCURRENT_PROPOSAL_CONFLICT"
      );
    }

    await recordAuditLog({
      actorUserId: String(userId),
      actorRole: "passenger",
      actionType: "POOLING_PROPOSAL_READY_FOR_PHASE8",
      targetResource: "PoolingProposals",
      targetId: String(committedProp._id),
      safeMetadata: {
        proposalCode: committedProp.proposalCode,
        requiredSeats: committedProp.requiredSeats,
        totalGroupPaise: committedProp.fareSummary.totalGroupPaise,
        dataMode: committedProp.dataMode,
      },
      correlationId,
      result: "success",
    });

    for (const p of committedProp.participants) {
      emitToUser(String(p.passengerUserId), "pooling.proposal.updated", {
        proposalId: String(committedProp._id),
        state: committedProp.state,
        atUtc: nowUtc.toISOString(),
      });
    }
    emitToRole("admin", "pooling.capacity.invalidated", {
      pickupZoneCode: committedProp.pickupZoneCode,
      dataMode: committedProp.dataMode,
      atUtc: nowUtc.toISOString(),
    });

    const commitPayload = {
      committed: true,
      proposal: sanitizeProposalForParticipant(committedProp, String(userId)),
      idempotentReplay: false,
    };
    await saveIdempotency({
      actorUserId: userId,
      operation: `accept_proposal:${proposalId}`,
      idempotencyKey: input.idempotencyKey,
      fingerprint: idem.fingerprint,
      statusCode: 200,
      body: JSON.parse(JSON.stringify(commitPayload)),
    });
    return commitPayload;
  } catch (err) {
    // Compensate cleanly on ANY failure between pool increment, intent CAS, hold creation, and final write
    if (holdCreated) {
      await PoolingCapacityHoldModel.updateOne(
        { proposalId: updatedProp._id, active: true },
        {
          $set: {
            status: "released",
            active: false,
            releasedAtUtc: nowUtc,
            releaseReason: "Rollback after failed commit.",
          },
        }
      );
    }
    if (lockedIntentIds.length > 0) {
      await PoolingIntentModel.updateMany(
        { _id: { $in: lockedIntentIds }, state: "committed" },
        { $set: { state: "open" } }
      );
    }
    await PoolingCapacityPoolModel.findOneAndUpdate(
      {
        poolKey,
        dataMode: updatedProp.dataMode,
        activeReservedSeats: { $gte: updatedProp.requiredSeats },
      },
      {
        $inc: { activeReservedSeats: -updatedProp.requiredSeats, version: 1 },
        $set: { updatedAtUtc: nowUtc },
      }
    );
    await releaseProposalAndHold(
      updatedProp,
      "superseded",
      "Concurrent commitment or hold conflict occurred; please generate a fresh match.",
      nowUtc
    );
    if ((err as { code?: number } | null)?.code === 11000) {
      throw new AppError(
        "Intent already committed to another active pooling group.",
        409,
        "INTENT_COMMIT_CONFLICT"
      );
    }
    throw err;
  }
}

export async function declineOrCancelProposal(
  userId: string | mongoose.Types.ObjectId,
  proposalId: string,
  action: "decline" | "cancel",
  reason?: string,
  correlationId?: string,
  nowUtc: Date = new Date()
) {
  await expireStalePoolingStates(nowUtc);
  if (!mongoose.Types.ObjectId.isValid(proposalId)) {
    throw new AppError("Invalid proposal ID.", 400, "INVALID_ID");
  }

  const proposal = await PoolingProposalModel.findById(proposalId);
  if (!proposal) {
    throw new AppError("Pooling proposal not found.", 404, "PROPOSAL_NOT_FOUND");
  }

  const selfIdx = proposal.participants.findIndex(
    (p) => String(p.passengerUserId) === String(userId)
  );
  if (selfIdx === -1) {
    throw new AppError(
      "You are not a participant in this pooling proposal.",
      403,
      "NOT_PROPOSAL_PARTICIPANT"
    );
  }

  if (!proposal.active) {
    return sanitizeProposalForParticipant(proposal, String(userId));
  }

  proposal.participants[selfIdx].consentStatus =
    action === "decline" ? "declined" : "withdrawn";
  proposal.participants[selfIdx].respondedAtUtc = nowUtc;
  await proposal.save();

  await releaseProposalAndHold(
    proposal,
    action === "decline" ? "declined" : "cancelled",
    reason?.trim() ||
      (action === "decline"
        ? "Participant declined shared ride proposal."
        : "Participant cancelled shared ride commitment."),
    nowUtc
  );

  await recordAuditLog({
    actorUserId: String(userId),
    actorRole: "passenger",
    actionType:
      action === "decline"
        ? "POOLING_PROPOSAL_DECLINED"
        : "POOLING_PROPOSAL_CANCELLED",
    targetResource: "PoolingProposals",
    targetId: String(proposal._id),
    safeMetadata: { reason: reason ?? null },
    correlationId,
    result: "success",
  });

  const refreshed = await PoolingProposalModel.findById(proposal._id).lean();
  return sanitizeProposalForParticipant(refreshed!, String(userId));
}

export async function getActivePublicPoolingPolicySummary() {
  const [poolingPolicy, farePolicy] = await Promise.all([
    getOrCreateActivePoolingPolicy(),
    getOrCreateActiveFarePolicy("SIMULATED"),
  ]);
  const gate = await evaluateRealPoolingGate(poolingPolicy);
  return {
    gate,
    poolingPolicy: {
      versionTag: poolingPolicy.versionTag,
      maxGroupParties: poolingPolicy.maxGroupParties,
      maxVehiclePassengerSeats: poolingPolicy.maxVehiclePassengerSeats,
      intentTtlSeconds: poolingPolicy.intentTtlSeconds,
      proposalTtlSeconds: poolingPolicy.proposalTtlSeconds,
      defaultMaxDetourMinutes: poolingPolicy.defaultMaxDetourMinutes,
      defaultMaxDetourMeters: poolingPolicy.defaultMaxDetourMeters,
      minCompatibilityScore: poolingPolicy.minCompatibilityScore,
    },
    farePolicy: farePolicy
      ? {
          versionTag: farePolicy.versionTag,
          currency: farePolicy.currency,
          provenance: farePolicy.provenance,
          isFictionalSimulationTariff: farePolicy.isFictionalSimulationTariff,
          baseFarePaise: farePolicy.baseFarePaise,
          baseDistanceMeters: farePolicy.baseDistanceMeters,
          perKmRatePaise: farePolicy.perKmRatePaise,
          perMinuteDurationPaise: farePolicy.perMinuteDurationPaise,
          attributionMethod: farePolicy.attributionMethod,
          assumptions: farePolicy.assumptions,
        }
      : null,
  };
}

export async function getDriverPoolingPlanningContext(
  userId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
) {
  await expireStalePoolingStates(nowUtc);
  const [poolingPolicy, farePolicy] = await Promise.all([
    getOrCreateActivePoolingPolicy(),
    getOrCreateActiveFarePolicy("SIMULATED"),
  ]);
  const gate = await evaluateRealPoolingGate(poolingPolicy);

  // Return strictly station/zone aggregate planning demand only — zero passenger destinations or user IDs!
  const activeGroupsByZone = await PoolingProposalModel.aggregate([
    {
      $match: {
        dataMode: gate.effectiveMode,
        state: { $in: ["pending_consent", "accepted_by_all", "ready_for_phase8_handoff"] },
        active: true,
      },
    },
    {
      $group: {
        _id: {
          stationCode: "$pickupStationCode",
          zoneCode: "$pickupZoneCode",
          state: "$state",
        },
        groupCount: { $sum: 1 },
        totalRequiredSeats: { $sum: "$requiredSeats" },
        avgGroupFarePaise: { $avg: "$fareSummary.totalGroupPaise" },
      },
    },
    { $limit: 50 },
  ]);

  return {
    driverUserId: String(userId),
    dataMode: gate.effectiveMode,
    realOperationalEnabled: gate.realOperationalEnabled,
    farePolicySummary: farePolicy
      ? {
          versionTag: farePolicy.versionTag,
          isFictionalSimulationTariff: farePolicy.isFictionalSimulationTariff,
          attributionMethod: farePolicy.attributionMethod,
        }
      : null,
    zonePlanningAggregates: activeGroupsByZone.map((row) => ({
      stationCode: row._id.stationCode,
      zoneCode: row._id.zoneCode,
      proposalState: row._id.state,
      groupCount: row.groupCount,
      totalRequiredSeats: row.totalRequiredSeats,
      avgEstimatedGroupFarePaise: Math.round(row.avgGroupFarePaise ?? 0),
    })),
    privacyNotice:
      "Planning-only aggregate seat and group fare context. Individual passenger identities, drop-off destinations, and dispatch assignments remain disabled until Phase 8.",
    earningsDisabledNotice:
      "Estimated group fares are NOT driver earned income or ride guarantees.",
  };
}

export async function getOperatorPoolingOverview(operatorId: string) {
  const gate = await evaluateRealPoolingGate();
  const [zoneHolds, openIntentsByStation] = await Promise.all([
    PoolingCapacityHoldModel.aggregate([
      { $match: { dataMode: gate.effectiveMode, active: true } },
      {
        $group: {
          _id: "$pickupZoneCode",
          holdsCount: { $sum: 1 },
          seatsReserved: { $sum: "$seatsReserved" },
        },
      },
    ]),
    PoolingIntentModel.aggregate([
      {
        $match: {
          dataMode: gate.effectiveMode,
          state: { $in: ["open", "proposed", "committed"] },
          active: true,
        },
      },
      {
        $group: {
          _id: "$pickupStationCode",
          intentCount: { $sum: 1 },
          requestedSeats: { $sum: "$partySize" },
        },
      },
    ]),
  ]);

  return {
    operatorId,
    dataMode: gate.effectiveMode,
    realOperationalEnabled: gate.realOperationalEnabled,
    zoneHolds,
    openIntentsByStation,
    privacyNotice:
      "Organization-scoped aggregate pooling feasibility only; cross-tenant data and individual passenger destinations are omitted.",
  };
}

export async function getAdminPoolingDiagnostics(nowUtc: Date = new Date()) {
  const reconciled = await expireStalePoolingStates(nowUtc);
  const [poolingPolicy, simFarePolicy] = await Promise.all([
    getOrCreateActivePoolingPolicy(),
    getOrCreateActiveFarePolicy("SIMULATED"),
  ]);
  const gate = await evaluateRealPoolingGate(poolingPolicy);

  const [
    intentCounts,
    proposalCounts,
    activeHolds,
    poolCounters,
    poolingPolicies,
    farePolicies,
    recentAudits,
  ] = await Promise.all([
    PoolingIntentModel.aggregate([
      { $group: { _id: { dataMode: "$dataMode", state: "$state" }, count: { $sum: 1 } } },
    ]),
    PoolingProposalModel.aggregate([
      { $group: { _id: { dataMode: "$dataMode", state: "$state" }, count: { $sum: 1 } } },
    ]),
    PoolingCapacityHoldModel.countDocuments({ active: true }),
    PoolingCapacityPoolModel.find({}).sort({ updatedAtUtc: -1 }).limit(20).lean(),
    PoolingPolicyVersionModel.find({}).sort({ createdAt: -1 }).limit(10).lean(),
    FarePolicyVersionModel.find({}).sort({ createdAt: -1 }).limit(10).lean(),
    AuditLogModel.find({
      targetResource: {
        $in: [
          "PoolingIntents",
          "PoolingProposals",
          "PoolingPolicyVersions",
          "FarePolicyVersions",
        ],
      },
    })
      .sort({ timestampUtc: -1 })
      .limit(15)
      .lean(),
  ]);

  return {
    gate,
    reconciled,
    activePoolingPolicy: poolingPolicy,
    activeSimFarePolicy: simFarePolicy,
    intentCounts,
    proposalCounts,
    activeHoldsCount: activeHolds,
    poolCounters,
    poolingPolicies,
    farePolicies,
    recentAudits,
  };
}

export async function updateAdminPoolingPolicy(
  adminUserId: string | mongoose.Types.ObjectId,
  updates: {
    allowRealOperationalPooling?: boolean;
    regulatoryApprovalVerified?: boolean;
    minCompatibilityScore?: number;
    maxGroupParties?: number;
    simulatedPoolSeatsPerZoneWindow?: number;
    weights?: Partial<IPoolingScoringWeights>;
    baseFarePaise?: number;
    perKmRatePaise?: number;
    attributionMethod?: IFarePolicyVersion["attributionMethod"];
    reason: string;
  },
  correlationId?: string
) {
  const currentPoolPolicy = await getOrCreateActivePoolingPolicy();
  const currentFarePolicy = await getOrCreateActiveFarePolicy("SIMULATED");
  const gate = await evaluateRealPoolingGate(currentPoolPolicy);

  if (updates.allowRealOperationalPooling === true) {
    const nonPolicyBlockers = gate.blockingReasons.filter(
      (r) => !r.includes("allowRealOperationalPooling")
    );
    if (nonPolicyBlockers.length > 0) {
      throw new AppError(
        `Cannot enable REAL operational pooling until external/regulatory/routing prerequisites are satisfied: ${nonPolicyBlockers.join(
          " "
        )}`,
        409,
        "REAL_POOLING_PREREQUISITES_UNMET"
      );
    }
  }

  let updatedPooling = currentPoolPolicy;
  const hasPoolingChanges =
    updates.allowRealOperationalPooling !== undefined ||
    updates.regulatoryApprovalVerified !== undefined ||
    updates.minCompatibilityScore !== undefined ||
    updates.maxGroupParties !== undefined ||
    updates.simulatedPoolSeatsPerZoneWindow !== undefined ||
    updates.weights !== undefined;

  if (hasPoolingChanges) {
    const poolCount = await PoolingPolicyVersionModel.countDocuments();
    await PoolingPolicyVersionModel.updateMany(
      { status: "active" },
      { $set: { status: "archived" } }
    );
    updatedPooling = await PoolingPolicyVersionModel.create({
      versionTag: `pooling-policy-sim-v1.${poolCount}`,
      status: "active",
      allowRealOperationalPooling:
        updates.allowRealOperationalPooling ??
        currentPoolPolicy.allowRealOperationalPooling,
      regulatoryApprovalVerified:
        updates.regulatoryApprovalVerified ??
        currentPoolPolicy.regulatoryApprovalVerified,
      weights: {
        routeOverlap: updates.weights?.routeOverlap ?? currentPoolPolicy.weights.routeOverlap,
        detourEfficiency:
          updates.weights?.detourEfficiency ?? currentPoolPolicy.weights.detourEfficiency,
        timeAlignment: updates.weights?.timeAlignment ?? currentPoolPolicy.weights.timeAlignment,
        directionAlignment:
          updates.weights?.directionAlignment ?? currentPoolPolicy.weights.directionAlignment,
        seatUtilization:
          updates.weights?.seatUtilization ?? currentPoolPolicy.weights.seatUtilization,
      },
      minCompatibilityScore:
        updates.minCompatibilityScore ?? currentPoolPolicy.minCompatibilityScore,
      maxGroupParties: updates.maxGroupParties ?? currentPoolPolicy.maxGroupParties,
      maxVehiclePassengerSeats: currentPoolPolicy.maxVehiclePassengerSeats,
      maxCandidateSearchLimit: currentPoolPolicy.maxCandidateSearchLimit,
      intentTtlSeconds: currentPoolPolicy.intentTtlSeconds,
      proposalTtlSeconds: currentPoolPolicy.proposalTtlSeconds,
      defaultMaxDetourMinutes: currentPoolPolicy.defaultMaxDetourMinutes,
      defaultMaxDetourMeters: currentPoolPolicy.defaultMaxDetourMeters,
      simulatedPoolSeatsPerZoneWindow:
        updates.simulatedPoolSeatsPerZoneWindow ??
        currentPoolPolicy.simulatedPoolSeatsPerZoneWindow,
      updatedByAdminId: adminUserId,
      updateReason: updates.reason,
    });
  }

  let updatedFare = currentFarePolicy;
  const hasFareChanges =
    updates.baseFarePaise !== undefined ||
    updates.perKmRatePaise !== undefined ||
    updates.attributionMethod !== undefined;

  if (hasFareChanges && currentFarePolicy) {
    const fareCount = await FarePolicyVersionModel.countDocuments();
    await FarePolicyVersionModel.updateMany(
      { dataMode: "SIMULATED", status: "active" },
      { $set: { status: "archived" } }
    );
    updatedFare = await FarePolicyVersionModel.create({
      versionTag: `fare-policy-sim-v1.${fareCount}`,
      status: "active",
      dataMode: "SIMULATED",
      provenance: "SIMULATED",
      isFictionalSimulationTariff: true,
      currency: "INR",
      vehicleCategory: currentFarePolicy.vehicleCategory,
      baseFarePaise: updates.baseFarePaise ?? currentFarePolicy.baseFarePaise,
      baseDistanceMeters: currentFarePolicy.baseDistanceMeters,
      perKmRatePaise: updates.perKmRatePaise ?? currentFarePolicy.perKmRatePaise,
      perMinuteDurationPaise: currentFarePolicy.perMinuteDurationPaise,
      sharedBaseFactorBps: currentFarePolicy.sharedBaseFactorBps,
      attributionMethod:
        updates.attributionMethod ?? currentFarePolicy.attributionMethod,
      requireSavingsForRecommendation:
        currentFarePolicy.requireSavingsForRecommendation,
      assumptions: currentFarePolicy.assumptions,
      updatedByAdminId: adminUserId,
      updateReason: updates.reason,
    });
  }

  await recordAuditLog({
    actorUserId: String(adminUserId),
    actorRole: "admin",
    actionType: "POOLING_POLICY_UPDATED",
    targetResource: "PoolingPolicyVersions",
    targetId: String(updatedPooling._id),
    safeMetadata: {
      poolingPolicyVersion: updatedPooling.versionTag,
      farePolicyVersion: updatedFare?.versionTag ?? null,
      reason: updates.reason,
    },
    correlationId,
    result: "success",
  });

  emitToRole("admin", "pooling.capacity.invalidated", {
    policyVersion: updatedPooling.versionTag,
    atUtc: new Date().toISOString(),
  });

  return {
    poolingPolicy: updatedPooling,
    farePolicy: updatedFare,
    gate: await evaluateRealPoolingGate(updatedPooling),
  };
}

export async function getPhase8HandoffContract() {
  const [poolingPolicy, farePolicy] = await Promise.all([
    getOrCreateActivePoolingPolicy(),
    getOrCreateActiveFarePolicy("SIMULATED"),
  ]);
  const gate = await evaluateRealPoolingGate(poolingPolicy);
  return {
    contractVersion: "1.0.0",
    phaseProduced: 7,
    phaseConsumedBy: 8,
    purpose:
      "Handoff contract for committed planning groups (`ready_for_phase8_handoff`), exact immutable quote/policy snapshots, capacity holds, and revalidation prerequisites prior to Phase 8 real-time ride dispatch.",
    dataMode: gate.effectiveMode,
    realOperationalEnabled: gate.realOperationalEnabled,
    handoffStates: {
      planningOnlyProposalStates: [
        "pending_consent",
        "accepted_by_all",
        "ready_for_phase8_handoff",
      ],
      planningHoldCollection: "PoolingCapacityHolds",
      quoteSnapshotCollection: "FareEstimates",
    },
    phase8MandatoryRevalidationChecks: [
      "Re-verify every participant User.status === 'active' and PoolingIntent.expiresAtUtc > nowUtc.",
      "Re-verify PoolingCapacityHold.active === true and quoteVersion/quoteHash immutability.",
      "Verify live Phase 6 verified Driver + Vehicle operational eligibility and commercial shared-carriage authorization before creating Rides.",
      "A Phase 7 committed group MUST NOT count as a Ride or driver earnings until Phase 8 ride acceptance completes.",
    ],
    distinctRequestObservationSemantics:
      "When emitting future Phase 5 StationDemandObservations from Phase 7/8 activity, count each distinct active PoolingIntent AT MOST ONCE per 5-minute origin bucket — never double-count retries, proposal generations, or co-participant entries.",
    policyVersions: {
      poolingPolicyVersion: poolingPolicy.versionTag,
      farePolicyVersion: farePolicy?.versionTag ?? null,
    },
  };
}
