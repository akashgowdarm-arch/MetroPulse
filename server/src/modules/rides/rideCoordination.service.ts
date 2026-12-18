import crypto from "node:crypto";
import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import { ChatThreadModel } from "../../models/ChatThread.model.js";
import { DriverAvailabilityModel } from "../../models/DriverAvailability.model.js";
import { DriverCurrentLocationModel } from "../../models/DriverCurrentLocation.model.js";
import { DriverOfferModel } from "../../models/DriverOffer.model.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { PositioningCommitmentModel } from "../../models/PositioningCommitment.model.js";
import { RideModel, type IRide, type RideStatus } from "../../models/Ride.model.js";
import { RideEventModel } from "../../models/RideEvent.model.js";
import { RideParticipantModel } from "../../models/RideParticipant.model.js";
import { RideRequestModel } from "../../models/RideRequest.model.js";
import { ZoneAllocationCounterModel } from "../../models/ZoneAllocationCounter.model.js";
import { isWithinBengaluruBounds } from "../../services/geospatial.service.js";
import { disconnectUserFromRideRoom } from "../../sockets/index.js";
import { syncCommuteOccurrencesForRideRequest } from "../commutes/commuteSync.service.js";
import { evaluateDriverEligibility } from "../positioning/eligibility.service.js";
import {
  issueOwnerPickupCode,
  verifyAndConsumePickupCode,
} from "./pickupCode.service.js";
import {
  ALLOWED_RIDE_TRANSITIONS,
  appendRideEvent,
  checkRideIdempotency,
  createScopedNotification,
  emitRideScopedUpdate,
  reconcileExpiredRidesAndOffers,
  releaseAssociatedPoolHold,
  sanitizeRideForActor,
  saveRideIdempotency,
} from "./rideHelpers.js";
import {
  evaluateRealRideGate,
  getOrCreateActiveRidePolicy,
} from "./ridePolicy.service.js";
import { dispatchNextOfferForRequest } from "./rideRequests.service.js";
import { getActiveDisruptionBlockingSets } from "../disruptions/disruptionPropagation.service.js";
import { terminateSharesForRide } from "../safety/tripShare.service.js";

function assertTransitionAllowed(current: RideStatus, next: RideStatus): void {
  if (!ALLOWED_RIDE_TRANSITIONS[current]?.includes(next)) {
    throw new AppError(
      `Invalid ride transition from '${current}' to '${next}'.`,
      409,
      "INVALID_RIDE_TRANSITION"
    );
  }
}

export async function listDriverPendingOffers(
  driverUserId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
) {
  await reconcileExpiredRidesAndOffers(nowUtc);
  const offers = await DriverOfferModel.find({
    driverUserId,
    active: true,
    status: "pending",
    expiresAtUtc: { $gt: nowUtc },
  })
    .sort({ createdAt: -1 })
    .lean();

  const results = [];
  for (const off of offers) {
    const reqDoc = await RideRequestModel.findById(off.rideRequestId).lean();
    if (!reqDoc || !reqDoc.active) continue;
    results.push({
      id: String(off._id),
      offerCode: off.offerCode,
      rideRequestId: String(off.rideRequestId),
      dataMode: off.dataMode,
      requestType: reqDoc.requestType,
      pickupStationCode: off.pickupStationCode,
      pickupZoneCode: off.pickupZoneCode,
      requiredSeats: off.requiredSeats,
      roundNumber: off.roundNumber,
      score: off.score,
      scoreBreakdown: off.scoreBreakdown,
      reasonCodes: off.reasonCodes,
      straightLineDistanceMeters: off.straightLineDistanceMeters,
      expiresAtUtc: off.expiresAtUtc,
      estimatedTotalFarePaise: reqDoc.fareSnapshot.totalEstimatedPaise,
      isFictionalSimulationTariff: reqDoc.fareSnapshot.isFictionalSimulationTariff,
      routingProvenance: reqDoc.fareSnapshot.routingProvenance,
      totalDistanceMeters: reqDoc.fareSnapshot.totalDistanceMeters,
      totalDurationMinutes: reqDoc.fareSnapshot.totalDurationMinutes,
      itinerarySummary: reqDoc.fareSnapshot.itineraryStops.map((s) => ({
        stopIndex: s.stopIndex,
        action: s.action,
        displayLabel: s.displayLabel,
      })),
    });
  }
  return results;
}

export async function acceptDriverOffer(
  driverUserId: string | mongoose.Types.ObjectId,
  offerId: string,
  idempotencyKey?: string,
  nowUtc: Date = new Date()
) {
  await reconcileExpiredRidesAndOffers(nowUtc);
  if (!mongoose.Types.ObjectId.isValid(offerId)) {
    throw new AppError("Invalid offer ID.", 400, "INVALID_ID");
  }

  const idem = await checkRideIdempotency({
    actorUserId: driverUserId,
    operation: `accept_offer:${offerId}`,
    idempotencyKey,
    payload: { accept: true },
  });
  if (idem.hit) {
    return { ...idem.body, idempotentReplay: true };
  }

  const gate = await evaluateRealRideGate();

  // Atomically claim the offer first so two concurrent accepts fail safely
  const claimedOffer = await DriverOfferModel.findOneAndUpdate(
    {
      _id: offerId,
      driverUserId,
      active: true,
      status: "pending",
      expiresAtUtc: { $gt: nowUtc },
    },
    {
      $set: {
        status: "accepted",
        active: false,
        respondedAtUtc: nowUtc,
      },
    },
    { new: true }
  );
  if (!claimedOffer) {
    throw new AppError(
      "Offer is expired, already claimed, or unavailable.",
      409,
      "OFFER_UNAVAILABLE"
    );
  }

  if (claimedOffer.dataMode !== gate.effectiveMode) {
    throw new AppError("Cross-mode dispatch blocked.", 409, "CROSS_MODE_MISMATCH");
  }

  const disruptionBlocks = await getActiveDisruptionBlockingSets({
    dataMode: claimedOffer.dataMode,
    atUtc: nowUtc,
  });
  if (
    disruptionBlocks.closedStationCodes.has(claimedOffer.pickupStationCode.toUpperCase()) ||
    disruptionBlocks.restrictedZoneCodes.has(claimedOffer.pickupZoneCode.toUpperCase())
  ) {
    await DriverOfferModel.updateOne(
      { _id: claimedOffer._id },
      { $set: { status: "expired", active: false } }
    );
    throw new AppError(
      `Cannot accept ride offer at ${claimedOffer.pickupZoneCode}: blocked by active ${claimedOffer.dataMode} disruption.`,
      409,
      "DISRUPTION_PICKUP_BLOCKED"
    );
  }

  const elig = await evaluateDriverEligibility(driverUserId, claimedOffer.dataMode);
  const avail = await DriverAvailabilityModel.findOne({ userId: driverUserId }).lean();
  const loc = await DriverCurrentLocationModel.findOne({
    userId: driverUserId,
    expiresAtUtc: { $gt: nowUtc },
  }).lean();

  if (
    !elig.eligible ||
    !elig.user ||
    !elig.driverProfile ||
    !elig.activeVehicle ||
    !avail ||
    !avail.locationConsentGranted ||
    !loc ||
    loc.isUncertain
  ) {
    // Roll back offer -> searching for next driver cleanly
    await DriverOfferModel.updateOne(
      { _id: claimedOffer._id },
      { $set: { status: "cancelled", declineReason: "Driver no longer eligible at accept." } }
    );
    await RideRequestModel.updateOne(
      { _id: claimedOffer.rideRequestId, active: true, status: "offer_pending" },
      {
        $set: { status: "searching" },
        $addToSet: { rejectedDriverProfileIds: claimedOffer.driverProfileId },
        $inc: { version: 1, offerRoundsCompleted: 1 },
      }
    );
    await dispatchNextOfferForRequest(claimedOffer.rideRequestId, nowUtc);
    throw new AppError(
      "Driver eligibility, vehicle approval, or location freshness changed before acceptance.",
      403,
      "DRIVER_ELIGIBILITY_REVOKED"
    );
  }

  if (elig.activeVehicle.seatingCapacity < claimedOffer.requiredSeats) {
    await DriverOfferModel.updateOne(
      { _id: claimedOffer._id },
      { $set: { status: "cancelled", declineReason: "Vehicle capacity insufficient." } }
    );
    await RideRequestModel.updateOne(
      { _id: claimedOffer.rideRequestId, active: true, status: "offer_pending" },
      {
        $set: { status: "searching" },
        $addToSet: { rejectedDriverProfileIds: claimedOffer.driverProfileId },
        $inc: { version: 1, offerRoundsCompleted: 1 },
      }
    );
    throw new AppError("Vehicle seating capacity is insufficient.", 409, "CAPACITY_EXCEEDED");
  }

  const reqDoc = await RideRequestModel.findOne({
    _id: claimedOffer.rideRequestId,
    active: true,
    status: "offer_pending",
    expiresAtUtc: { $gt: nowUtc },
  });
  if (!reqDoc) {
    await DriverOfferModel.updateOne(
      { _id: claimedOffer._id },
      { $set: { status: "expired", declineReason: "Parent ride request closed." } }
    );
    throw new AppError(
      "Parent ride request expired or was cancelled before acceptance.",
      409,
      "REQUEST_CLOSED"
    );
  }

  if (
    reqDoc.fareSnapshot.routingProvenance === "station_pickup_only" &&
    (String(elig.activeVehicle._id) !== String(claimedOffer.vehicleId) ||
      !["auto_rickshaw", "electric_auto"].includes(elig.activeVehicle.vehicleCategory))
  ) {
    await DriverOfferModel.updateOne(
      { _id: claimedOffer._id },
      { $set: { status: "cancelled", active: false, declineReason: "Auto changed before acceptance." } }
    );
    await RideRequestModel.updateOne(
      { _id: reqDoc._id, active: true, status: "offer_pending" },
      {
        $set: { status: "searching" },
        $addToSet: { rejectedDriverProfileIds: claimedOffer.driverProfileId },
        $inc: { version: 1, offerRoundsCompleted: 1 },
      }
    );
    await dispatchNextOfferForRequest(reqDoc._id, nowUtc);
    throw new AppError("The eligible auto changed before acceptance.", 409, "AUTO_CHANGED");
  }

  const rideCode = `RIDE-${claimedOffer.dataMode === "REAL" ? "RL" : "SIM"}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;

  let createdRide: IRide | null = null;
  const createdParticipantIds: mongoose.Types.ObjectId[] = [];
  const createdThreadIds: mongoose.Types.ObjectId[] = [];

  try {
    createdRide = await RideModel.create({
      rideCode,
      rideRequestId: reqDoc._id,
      sourceProposalId: reqDoc.sourceProposalId ?? null,
      sourcePoolHoldId: reqDoc.sourcePoolHoldId ?? null,
      dataMode: reqDoc.dataMode,
      rideType: reqDoc.requestType === "pooled" ? "pooled" : "solo",
      corridorId: reqDoc.corridorId,
      pickupStationId: reqDoc.pickupStationId,
      pickupStationCode: reqDoc.pickupStationCode,
      pickupZoneId: reqDoc.pickupZoneId,
      pickupZoneCode: reqDoc.pickupZoneCode,
      pickupZoneReviewStatus: reqDoc.pickupZoneReviewStatus,
      pickupZoneOperationalStatus: reqDoc.pickupZoneOperationalStatus,
      isSimulatedZoneFallback: reqDoc.isSimulatedZoneFallback,
      driverProfileId: elig.driverProfile._id,
      driverUserId: elig.user._id,
      vehicleId: elig.activeVehicle._id,
      operatorId: elig.activeVehicle.operatorId ?? elig.driverProfile.operatorId ?? null,
      driverDisplayName: elig.user.fullName,
      vehicleCategory: elig.activeVehicle.vehicleCategory,
      vehicleRegistrationDisplay: elig.activeVehicle.registrationNumber,
      vehicleSeatingCapacity: elig.activeVehicle.seatingCapacity,
      requiredSeats: reqDoc.requiredSeats,
      status: "assigned",
      active: true,
      aggregateVersion: 1,
      itineraryStops: reqDoc.fareSnapshot.itineraryStops.map((s) => ({
        stopIndex: s.stopIndex,
        action: s.action,
        passengerUserId: s.passengerUserId ?? null,
        displayLabel: s.displayLabel,
        distanceFromPrevMeters: s.distanceFromPrevMeters,
        onboardSeatsAfter: s.onboardSeatsAfter,
        status: "pending",
        reachedAtUtc: null,
      })),
      totalEstimatedFarePaise: reqDoc.fareSnapshot.totalEstimatedPaise,
      currency: "INR",
      farePolicyVersionTag: reqDoc.fareSnapshot.farePolicyVersionTag,
      quoteHash: reqDoc.fareSnapshot.quoteHash,
      isFictionalSimulationTariff: reqDoc.fareSnapshot.isFictionalSimulationTariff,
      routingProviderId: reqDoc.fareSnapshot.routingProviderId,
      routingProvenance: reqDoc.fareSnapshot.routingProvenance,
      routingDisclaimer: reqDoc.fareSnapshot.routingDisclaimer,
      totalDistanceMeters: reqDoc.fareSnapshot.totalDistanceMeters,
      totalDurationMinutes: reqDoc.fareSnapshot.totalDurationMinutes,
      latestDriverLocation: {
        source: loc.source,
        stationCode: loc.manualStationCode ?? reqDoc.pickupStationCode,
        displayLabel:
          loc.manualStationCode
            ? `Near station ${loc.manualStationCode}`
            : `Corridor feed (${reqDoc.pickupStationCode})`,
        updatedAtUtc: loc.capturedAtUtc,
        isSimulated: reqDoc.dataMode !== "REAL",
      },
      assignedAtUtc: nowUtc,
    });

    for (const part of reqDoc.participants) {
      const stop = reqDoc.fareSnapshot.itineraryStops.find(
        (s) =>
          s.action === "drop_off" &&
          String(s.passengerUserId) === String(part.passengerUserId)
      );
      const rp = await RideParticipantModel.create({
        rideId: createdRide._id,
        rideRequestId: reqDoc._id,
        passengerUserId: part.passengerUserId,
        intentId: part.intentId ?? null,
        dataMode: reqDoc.dataMode,
        partySize: part.partySize,
        coarseDestinationLabel: part.coarseDestinationLabel,
        dropoffPoint: part.dropoffPoint,
        dropoffStopIndex: stop?.stopIndex ?? 1,
        estimatedFarePaise: part.acceptedSharePaise,
        soloComparablePaise: part.soloEstimatedPaise,
        status: "expected",
        active: true,
        confirmedAtUtc: part.dispatchConsentedAtUtc ?? nowUtc,
      });
      createdParticipantIds.push(rp._id as mongoose.Types.ObjectId);

      const th = await ChatThreadModel.create({
        rideId: createdRide._id,
        driverUserId: elig.user._id,
        passengerUserId: part.passengerUserId,
        dataMode: reqDoc.dataMode,
        status: "open",
        retentionUntilUtc: new Date(nowUtc.getTime() + 90 * 24 * 60 * 60_000),
      });
      createdThreadIds.push(th._id as mongoose.Types.ObjectId);
    }

    const assignedReq = await RideRequestModel.findOneAndUpdate(
      { _id: reqDoc._id, active: true, status: "offer_pending" },
      {
        $set: {
          status: "assigned",
          active: false,
          assignedRideId: createdRide._id,
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (!assignedReq) {
      throw new AppError("Request closed concurrently during assignment.", 409, "REQUEST_CLOSED");
    }
    await syncCommuteOccurrencesForRideRequest({
      rideRequestId: reqDoc._id as mongoose.Types.ObjectId,
      rideId: createdRide._id as mongoose.Types.ObjectId,
      outcome: "assigned",
      nowUtc,
    });
  } catch (err: unknown) {
    // Compensating rollback across standalone-MongoDB saga steps
    if (createdThreadIds.length > 0) {
      await ChatThreadModel.deleteMany({ _id: { $in: createdThreadIds } }).catch(() => undefined);
    }
    if (createdParticipantIds.length > 0) {
      await RideParticipantModel.deleteMany({ _id: { $in: createdParticipantIds } }).catch(() => undefined);
    }
    if (createdRide) {
      await RideModel.deleteOne({ _id: createdRide._id }).catch(() => undefined);
    }
    await DriverOfferModel.updateOne(
      { _id: claimedOffer._id },
      { $set: { status: "cancelled", declineReason: "Compensating rollback on assignment conflict." } }
    );
    if ((err as { code?: number })?.code === 11000) {
      throw new AppError(
        "Driver, vehicle, or participant already holds an active ride lock.",
        409,
        "CONCURRENT_ASSIGNMENT_CONFLICT"
      );
    }
    throw err;
  }

  // Reconcile pending Phase 6 positioning commitment & Phase 7 abstract hold so seats never double-count
  const activePosComm = await PositioningCommitmentModel.findOneAndUpdate(
    { driverProfileId: elig.driverProfile._id, active: true },
    { $set: { status: "arrived", active: false, arrivedAtUtc: nowUtc }, $inc: { version: 1 } },
    { new: true }
  );
  if (activePosComm) {
    await ZoneAllocationCounterModel.findOneAndUpdate(
      { zoneId: activePosComm.zoneId, dataMode: activePosComm.dataMode, activeCount: { $gt: 0 } },
      { $inc: { activeCount: -1, version: 1 }, $set: { updatedAtUtc: nowUtc } }
    );
  }

  await releaseAssociatedPoolHold({
    sourcePoolHoldId: reqDoc.sourcePoolHoldId,
    sourceProposalId: reqDoc.sourceProposalId,
    reason: `Transferred cleanly to Phase 8 ride ${createdRide.rideCode}.`,
    closeProposalAs: null, // keep Phase 7 proposal audit history intact; hold itself released to prevent double-count
    nowUtc,
  });

  await appendRideEvent({
    eventKey: `ride-assign-${createdRide._id}`,
    rideId: createdRide._id,
    rideRequestId: reqDoc._id,
    dataMode: createdRide.dataMode,
    aggregateVersion: createdRide.aggregateVersion,
    eventType: "ride.assigned",
    actorUserId: driverUserId,
    actorRole: "driver",
    stationCode: createdRide.pickupStationCode,
    zoneCode: createdRide.pickupZoneCode,
    safeSummary: `Driver assigned to ${createdRide.rideType} ride ${createdRide.rideCode} at ${createdRide.pickupZoneCode}.`,
    metricsSnapshot: {
      partiesCount: reqDoc.participants.length,
      seatsReserved: createdRide.requiredSeats,
      seatOccupancyRatio: Number(
        (createdRide.requiredSeats / Math.max(1, createdRide.vehicleSeatingCapacity)).toFixed(3)
      ),
      routeDistanceMeters: createdRide.totalDistanceMeters,
    },
    nowUtc,
  });

  for (const part of reqDoc.participants) {
    await createScopedNotification({
      userId: part.passengerUserId,
      dataMode: createdRide.dataMode,
      category: "ride",
      title: `Driver Assigned (${createdRide.pickupStationCode})`,
      body: `${createdRide.driverDisplayName} (${createdRide.vehicleCategory}) assigned to ride ${createdRide.rideCode}. Open Rides to view pickup zone & request boarding code on arrival.`,
      deepLink: "/passenger/rides",
      rideId: createdRide._id,
      rideRequestId: reqDoc._id,
      nowUtc,
    });
  }

  emitRideScopedUpdate({
    recipientUserIds: [driverUserId, ...reqDoc.participants.map((p) => p.passengerUserId)],
    eventName: "ride.assignment.updated",
    rideId: createdRide._id,
    rideRequestId: reqDoc._id,
    status: "assigned",
    aggregateVersion: createdRide.aggregateVersion,
    dataMode: createdRide.dataMode,
    nowUtc,
  });

  const savedParts = await RideParticipantModel.find({ rideId: createdRide._id }).lean();
  const body = {
    ride: await sanitizeRideForActor({
      ride: createdRide,
      participants: savedParts,
      viewerUserId: String(driverUserId),
      viewerRole: "driver",
    }),
    idempotentReplay: false,
  };
  await saveRideIdempotency({
    actorUserId: driverUserId,
    operation: `accept_offer:${offerId}`,
    idempotencyKey,
    fingerprint: idem.fingerprint,
    statusCode: 200,
    body: JSON.parse(JSON.stringify(body)),
  });
  return body;
}

export async function declineDriverOffer(
  driverUserId: string | mongoose.Types.ObjectId,
  offerId: string,
  reason = "Declined voluntarily by driver.",
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(offerId)) {
    throw new AppError("Invalid offer ID.", 400, "INVALID_ID");
  }
  const declined = await DriverOfferModel.findOneAndUpdate(
    {
      _id: offerId,
      driverUserId,
      active: true,
      status: "pending",
    },
    {
      $set: {
        status: "declined",
        active: false,
        respondedAtUtc: nowUtc,
        declineReason: reason,
      },
    },
    { new: true }
  );
  if (!declined) {
    throw new AppError("Active pending offer not found.", 404, "OFFER_NOT_FOUND");
  }

  const reqDoc = await RideRequestModel.findOneAndUpdate(
    { _id: declined.rideRequestId, active: true, status: "offer_pending" },
    {
      $set: { status: "searching" },
      $addToSet: { rejectedDriverProfileIds: declined.driverProfileId },
      $inc: { version: 1, offerRoundsCompleted: 1 },
    },
    { new: true }
  );

  await appendRideEvent({
    rideRequestId: declined.rideRequestId,
    dataMode: declined.dataMode,
    aggregateVersion: reqDoc?.version ?? 1,
    eventType: "offer.declined",
    actorUserId: driverUserId,
    actorRole: "driver",
    stationCode: declined.pickupStationCode,
    zoneCode: declined.pickupZoneCode,
    reasonCode: "DRIVER_DECLINED",
    safeSummary: `Driver declined offer ${declined.offerCode}; re-evaluating eligible drivers.`,
    nowUtc,
  });

  if (reqDoc) {
    await dispatchNextOfferForRequest(reqDoc._id, nowUtc);
  }
  return { declined: true, offerCode: declined.offerCode };
}

async function loadAuthorizedDriverRide(
  rideId: string,
  driverUserId: string | mongoose.Types.ObjectId
) {
  if (!mongoose.Types.ObjectId.isValid(rideId)) {
    throw new AppError("Invalid ride identifier.", 400, "INVALID_ID");
  }
  const ride = await RideModel.findById(rideId);
  if (!ride) {
    throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");
  }
  if (String(ride.driverUserId) !== String(driverUserId)) {
    throw new AppError("Only the assigned driver may execute this transition.", 403, "FORBIDDEN_RIDE");
  }
  return ride;
}

export async function advanceRideStatusByDriver(params: {
  rideId: string;
  driverUserId: string | mongoose.Types.ObjectId;
  targetStatus: "driver_en_route" | "driver_arrived" | "boarding";
  expectedVersion?: number;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const ride = await loadAuthorizedDriverRide(params.rideId, params.driverUserId);
  assertTransitionAllowed(ride.status, params.targetStatus);

  const filter: Record<string, unknown> = {
    _id: ride._id,
    driverUserId: params.driverUserId,
    status: ride.status,
    active: true,
  };
  if (params.expectedVersion !== undefined) {
    filter.aggregateVersion = params.expectedVersion;
  }

  const setPatch: Record<string, unknown> = { status: params.targetStatus };
  if (params.targetStatus === "driver_en_route") setPatch.enRouteAtUtc = nowUtc;
  if (params.targetStatus === "driver_arrived") {
    setPatch.arrivedAtUtc = nowUtc;
    setPatch["itineraryStops.0.status"] = "reached";
    setPatch["itineraryStops.0.reachedAtUtc"] = nowUtc;
  }
  if (params.targetStatus === "boarding") setPatch.boardingStartedAtUtc = nowUtc;

  const updated = await RideModel.findOneAndUpdate(
    filter,
    { $set: setPatch, $inc: { aggregateVersion: 1 } },
    { new: true }
  );
  if (!updated) {
    throw new AppError("Ride state modified concurrently; refresh state.", 409, "VERSION_CONFLICT");
  }

  const eventMap: Record<
    "driver_en_route" | "driver_arrived" | "boarding",
    "ride.en_route" | "ride.arrived" | "ride.boarding_started"
  > = {
    driver_en_route: "ride.en_route",
    driver_arrived: "ride.arrived",
    boarding: "ride.boarding_started",
  };
  const pickupLeadSeconds =
    params.targetStatus === "driver_arrived"
      ? Math.max(0, Math.round((nowUtc.getTime() - updated.assignedAtUtc.getTime()) / 1000))
      : null;

  await appendRideEvent({
    rideId: updated._id,
    rideRequestId: updated.rideRequestId,
    dataMode: updated.dataMode,
    aggregateVersion: updated.aggregateVersion,
    eventType: eventMap[params.targetStatus],
    actorUserId: params.driverUserId,
    actorRole: "driver",
    stationCode: updated.pickupStationCode,
    zoneCode: updated.pickupZoneCode,
    safeSummary: `Ride ${updated.rideCode} transitioned to ${params.targetStatus}.`,
    metricsSnapshot: pickupLeadSeconds !== null ? { pickupLeadSeconds } : null,
    nowUtc,
  });

  const parts = await RideParticipantModel.find({ rideId: updated._id }).lean();
  if (params.targetStatus === "driver_arrived") {
    for (const p of parts) {
      await createScopedNotification({
        userId: p.passengerUserId,
        dataMode: updated.dataMode,
        category: "ride",
        title: `Driver Arrived at ${updated.pickupZoneCode}`,
        body: `Your simulated ride driver has arrived at ${updated.pickupZoneCode}. Request your private boarding code when ready to board.`,
        deepLink: "/passenger/rides",
        rideId: updated._id,
        nowUtc,
      });
    }
  }

  emitRideScopedUpdate({
    recipientUserIds: [updated.driverUserId, ...parts.map((p) => p.passengerUserId)],
    eventName: "ride.status.updated",
    rideId: updated._id,
    rideRequestId: updated.rideRequestId,
    status: updated.status,
    aggregateVersion: updated.aggregateVersion,
    dataMode: updated.dataMode,
    nowUtc,
  });

  return sanitizeRideForActor({
    ride: updated,
    participants: parts,
    viewerUserId: String(params.driverUserId),
    viewerRole: "driver",
  });
}

export async function requestParticipantPickupCode(
  passengerUserId: string | mongoose.Types.ObjectId,
  rideId: string,
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(rideId)) {
    throw new AppError("Invalid ride ID.", 400, "INVALID_ID");
  }
  const [ride, participant, policy] = await Promise.all([
    RideModel.findById(rideId),
    RideParticipantModel.findOne({ rideId, passengerUserId }),
    getOrCreateActiveRidePolicy(),
  ]);
  if (!ride || !participant) {
    throw new AppError("Ride participant record not found.", 404, "PARTICIPANT_NOT_FOUND");
  }
  if (!ride.active || !["assigned", "driver_en_route", "driver_arrived", "boarding"].includes(ride.status)) {
    throw new AppError("Boarding confirmation is closed for this ride state.", 409, "BOARDING_UNAVAILABLE");
  }
  if (participant.status !== "expected") {
    throw new AppError(`Participant status '${participant.status}' cannot issue boarding code.`, 409, "INVALID_PARTICIPANT_STATE");
  }

  const issued = await issueOwnerPickupCode({
    rideId: ride._id as mongoose.Types.ObjectId,
    rideParticipantId: participant._id as mongoose.Types.ObjectId,
    passengerUserId,
    dataMode: ride.dataMode,
    ttlSeconds: policy.pickupCodeTtlSeconds,
    maxAttempts: policy.maxPickupAttempts,
    nowUtc,
  });

  await appendRideEvent({
    rideId: ride._id,
    rideRequestId: ride.rideRequestId,
    partyUserId: new mongoose.Types.ObjectId(String(passengerUserId)),
    dataMode: ride.dataMode,
    aggregateVersion: ride.aggregateVersion,
    eventType: "pickup.code_issued",
    actorUserId: passengerUserId,
    actorRole: "passenger",
    stationCode: ride.pickupStationCode,
    zoneCode: ride.pickupZoneCode,
    safeSummary: `Passenger generated one-time pickup boarding code for ride ${ride.rideCode}.`,
    nowUtc,
  });

  return issued;
}

export async function verifyBoardingForParticipant(params: {
  rideId: string;
  driverUserId: string | mongoose.Types.ObjectId;
  participantId: string;
  pickupCode: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const ride = await loadAuthorizedDriverRide(params.rideId, params.driverUserId);
  if (!ride.active || !["driver_arrived", "boarding"].includes(ride.status)) {
    throw new AppError(
      "Driver must mark arrived at the pickup zone before verifying passenger boarding codes.",
      409,
      "ARRIVAL_REQUIRED_BEFORE_BOARDING"
    );
  }
  if (!mongoose.Types.ObjectId.isValid(params.participantId)) {
    throw new AppError("Invalid participant ID.", 400, "INVALID_ID");
  }

  const participant = await RideParticipantModel.findOne({
    _id: params.participantId,
    rideId: ride._id,
  });
  if (!participant) {
    throw new AppError("Participant does not belong to this ride.", 404, "PARTICIPANT_NOT_FOUND");
  }
  if (participant.status !== "expected") {
    throw new AppError(`Participant is already '${participant.status}'.`, 409, "INVALID_PARTICIPANT_STATE");
  }

  try {
    await verifyAndConsumePickupCode({
      rideId: ride._id as mongoose.Types.ObjectId,
      rideParticipantId: participant._id as mongoose.Types.ObjectId,
      candidateCode: params.pickupCode,
      verifierActorId: params.driverUserId,
      nowUtc,
    });
  } catch (err) {
    await appendRideEvent({
      rideId: ride._id,
      rideRequestId: ride.rideRequestId,
      partyUserId: participant.passengerUserId,
      dataMode: ride.dataMode,
      aggregateVersion: ride.aggregateVersion,
      eventType: "pickup.failed",
      actorUserId: params.driverUserId,
      actorRole: "driver",
      stationCode: ride.pickupStationCode,
      zoneCode: ride.pickupZoneCode,
      reasonCode: (err as AppError)?.code ?? "PICKUP_CODE_FAILED",
      safeSummary: `Pickup code verification attempt failed on ride ${ride.rideCode}.`,
      nowUtc,
    });
    throw err;
  }

  const boardedPart = await RideParticipantModel.findOneAndUpdate(
    { _id: participant._id, status: "expected" },
    { $set: { status: "boarded", boardedAtUtc: nowUtc } },
    { new: true }
  );
  if (!boardedPart) {
    throw new AppError("Participant status changed concurrently.", 409, "VERSION_CONFLICT");
  }

  let updatedRide = ride;
  if (ride.status === "driver_arrived") {
    const flipped = await RideModel.findOneAndUpdate(
      { _id: ride._id, status: "driver_arrived" },
      { $set: { status: "boarding", boardingStartedAtUtc: nowUtc }, $inc: { aggregateVersion: 1 } },
      { new: true }
    );
    if (flipped) updatedRide = flipped;
  } else {
    updatedRide = (await RideModel.findOneAndUpdate(
      { _id: ride._id },
      { $inc: { aggregateVersion: 1 } },
      { new: true }
    ))!;
  }

  const waitSeconds = Math.max(
    0,
    Math.round((nowUtc.getTime() - participant.confirmedAtUtc.getTime()) / 1000)
  );
  await appendRideEvent({
    rideId: updatedRide._id,
    rideRequestId: updatedRide.rideRequestId,
    partyUserId: participant.passengerUserId,
    dataMode: updatedRide.dataMode,
    aggregateVersion: updatedRide.aggregateVersion,
    eventType: "participant.boarded",
    actorUserId: params.driverUserId,
    actorRole: "driver",
    stationCode: updatedRide.pickupStationCode,
    zoneCode: updatedRide.pickupZoneCode,
    safeSummary: `Verified boarding code for participant party (${participant.partySize} seat(s)).`,
    metricsSnapshot: { estimatedWaitSeconds: waitSeconds },
    nowUtc,
  });

  const allParts = await RideParticipantModel.find({ rideId: updatedRide._id }).lean();
  emitRideScopedUpdate({
    recipientUserIds: [updatedRide.driverUserId, ...allParts.map((p) => p.passengerUserId)],
    eventName: "ride.participant.updated",
    rideId: updatedRide._id,
    rideRequestId: updatedRide.rideRequestId,
    status: updatedRide.status,
    aggregateVersion: updatedRide.aggregateVersion,
    dataMode: updatedRide.dataMode,
    nowUtc,
  });

  return sanitizeRideForActor({
    ride: updatedRide,
    participants: allParts,
    viewerUserId: String(params.driverUserId),
    viewerRole: "driver",
  });
}

export async function markParticipantNoShow(params: {
  rideId: string;
  driverUserId: string | mongoose.Types.ObjectId;
  participantId: string;
  reason: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const ride = await loadAuthorizedDriverRide(params.rideId, params.driverUserId);
  if (!ride.active || !["driver_arrived", "boarding"].includes(ride.status)) {
    throw new AppError(
      "Participant no-show may only be recorded after driver arrival during boarding.",
      409,
      "INVALID_RIDE_STATE"
    );
  }
  const participant = await RideParticipantModel.findOne({
    _id: params.participantId,
    rideId: ride._id,
  });
  if (!participant || participant.status !== "expected") {
    throw new AppError("Expected participant not found.", 404, "PARTICIPANT_NOT_FOUND");
  }

  // Wait check at least 30s unless emergency/no-show test; preserve remaining fare shares immutably (never silently reprice!)
  await RideParticipantModel.updateOne(
    { _id: participant._id, status: "expected" },
    {
      $set: {
        status: "no_show",
        active: false,
        noShowAtUtc: nowUtc,
        terminalReason: params.reason,
      },
    }
  );
  const updatedRide = (await RideModel.findOneAndUpdate(
    { _id: ride._id },
    {
      $set: {
        [`itineraryStops.${participant.dropoffStopIndex}.status`]: "skipped",
      },
      $inc: { aggregateVersion: 1 },
    },
    { new: true }
  ))!;

  await appendRideEvent({
    rideId: updatedRide._id,
    rideRequestId: updatedRide.rideRequestId,
    partyUserId: participant.passengerUserId,
    dataMode: updatedRide.dataMode,
    aggregateVersion: updatedRide.aggregateVersion,
    eventType: "participant.no_show",
    actorUserId: params.driverUserId,
    actorRole: "driver",
    stationCode: updatedRide.pickupStationCode,
    zoneCode: updatedRide.pickupZoneCode,
    reasonCode: "PARTICIPANT_NO_SHOW",
    safeSummary: `Marked expected party no-show (${params.reason}) without altering remaining quotes.`,
    nowUtc,
  });

  const allParts = await RideParticipantModel.find({ rideId: updatedRide._id }).lean();
  emitRideScopedUpdate({
    recipientUserIds: [updatedRide.driverUserId, ...allParts.map((p) => p.passengerUserId)],
    eventName: "ride.participant.updated",
    rideId: updatedRide._id,
    rideRequestId: updatedRide.rideRequestId,
    status: updatedRide.status,
    aggregateVersion: updatedRide.aggregateVersion,
    dataMode: updatedRide.dataMode,
    nowUtc,
  });

  return sanitizeRideForActor({
    ride: updatedRide,
    participants: allParts,
    viewerUserId: String(params.driverUserId),
    viewerRole: "driver",
  });
}

export async function startRideTrip(params: {
  rideId: string;
  driverUserId: string | mongoose.Types.ObjectId;
  expectedVersion?: number;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const ride = await loadAuthorizedDriverRide(params.rideId, params.driverUserId);
  assertTransitionAllowed(ride.status, "in_progress");

  const parts = await RideParticipantModel.find({ rideId: ride._id });
  const stillExpected = parts.some((p) => p.status === "expected");
  const boardedCount = parts.filter((p) => p.status === "boarded").length;

  if (stillExpected) {
    throw new AppError(
      "Cannot start trip while an expected passenger party has not been boarded or resolved (no-show/cancelled).",
      409,
      "UNRESOLVED_EXPECTED_PARTICIPANTS"
    );
  }
  if (boardedCount === 0) {
    throw new AppError(
      "Cannot start trip with zero boarded participants; cancel the ride instead.",
      409,
      "NO_BOARDED_PARTICIPANTS"
    );
  }

  const filter: Record<string, unknown> = {
    _id: ride._id,
    status: "boarding",
    active: true,
  };
  if (params.expectedVersion !== undefined) filter.aggregateVersion = params.expectedVersion;

  const updated = await RideModel.findOneAndUpdate(
    filter,
    { $set: { status: "in_progress", startedAtUtc: nowUtc }, $inc: { aggregateVersion: 1 } },
    { new: true }
  );
  if (!updated) {
    throw new AppError("Concurrent version mismatch; refresh ride state.", 409, "VERSION_CONFLICT");
  }

  await appendRideEvent({
    rideId: updated._id,
    rideRequestId: updated.rideRequestId,
    dataMode: updated.dataMode,
    aggregateVersion: updated.aggregateVersion,
    eventType: "ride.started",
    actorUserId: params.driverUserId,
    actorRole: "driver",
    stationCode: updated.pickupStationCode,
    zoneCode: updated.pickupZoneCode,
    safeSummary: `Ride ${updated.rideCode} started with ${boardedCount} boarded party(ies).`,
    nowUtc,
  });

  emitRideScopedUpdate({
    recipientUserIds: [updated.driverUserId, ...parts.map((p) => p.passengerUserId)],
    eventName: "ride.status.updated",
    rideId: updated._id,
    rideRequestId: updated.rideRequestId,
    status: "in_progress",
    aggregateVersion: updated.aggregateVersion,
    dataMode: updated.dataMode,
    nowUtc,
  });

  return sanitizeRideForActor({
    ride: updated,
    participants: parts,
    viewerUserId: String(params.driverUserId),
    viewerRole: "driver",
  });
}

export async function dropOffRideParticipant(params: {
  rideId: string;
  driverUserId: string | mongoose.Types.ObjectId;
  participantId: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const ride = await loadAuthorizedDriverRide(params.rideId, params.driverUserId);
  if (ride.status !== "in_progress") {
    throw new AppError("Trip must be in_progress before recording drop-off.", 409, "RIDE_NOT_IN_PROGRESS");
  }
  const participant = await RideParticipantModel.findOne({
    _id: params.participantId,
    rideId: ride._id,
  });
  if (!participant || participant.status !== "boarded") {
    throw new AppError("Boarded participant not found.", 404, "PARTICIPANT_NOT_BOARDED");
  }

  // Enforce ordered drop-offs if prior drop_off stops for boarded participants are still pending
  const allParts = await RideParticipantModel.find({ rideId: ride._id });
  const priorUnreached = allParts.some(
    (other) =>
      other.status === "boarded" && other.dropoffStopIndex < participant.dropoffStopIndex
  );
  if (priorUnreached) {
    throw new AppError(
      "Itinerary order violation: drop off earlier stop participant first.",
      409,
      "DROP_OFF_ORDER_VIOLATION"
    );
  }

  await RideParticipantModel.updateOne(
    { _id: participant._id, status: "boarded" },
    { $set: { status: "dropped_off", active: false, droppedOffAtUtc: nowUtc } }
  );

  const updatedRide = (await RideModel.findOneAndUpdate(
    { _id: ride._id },
    {
      $set: {
        [`itineraryStops.${participant.dropoffStopIndex}.status`]: "reached",
        [`itineraryStops.${participant.dropoffStopIndex}.reachedAtUtc`]: nowUtc,
      },
      $inc: { aggregateVersion: 1 },
    },
    { new: true }
  ))!;

  await appendRideEvent({
    rideId: updatedRide._id,
    rideRequestId: updatedRide.rideRequestId,
    partyUserId: participant.passengerUserId,
    dataMode: updatedRide.dataMode,
    aggregateVersion: updatedRide.aggregateVersion,
    eventType: "participant.dropped_off",
    actorUserId: params.driverUserId,
    actorRole: "driver",
    stationCode: updatedRide.pickupStationCode,
    zoneCode: updatedRide.pickupZoneCode,
    safeSummary: `Dropped off participant party at stop #${participant.dropoffStopIndex} (${participant.coarseDestinationLabel}).`,
    nowUtc,
  });

  await createScopedNotification({
    userId: participant.passengerUserId,
    dataMode: updatedRide.dataMode,
    category: "ride",
    title: `Arrived at ${participant.coarseDestinationLabel}`,
    body: updatedRide.routingProvenance === "station_pickup_only" ? "Your simulated drop-off has been recorded. No payment is due." : `Your drop-off on simulated ride ${updatedRide.rideCode} has been recorded. Estimate only (${participant.estimatedFarePaise} paise simulation quote — no payment due).`,
    deepLink: "/passenger/rides",
    rideId: updatedRide._id,
    nowUtc,
  });

  const refreshedParts = await RideParticipantModel.find({ rideId: updatedRide._id }).lean();
  emitRideScopedUpdate({
    recipientUserIds: [updatedRide.driverUserId, ...refreshedParts.map((p) => p.passengerUserId)],
    eventName: "ride.participant.updated",
    rideId: updatedRide._id,
    rideRequestId: updatedRide.rideRequestId,
    status: updatedRide.status,
    aggregateVersion: updatedRide.aggregateVersion,
    dataMode: updatedRide.dataMode,
    nowUtc,
  });

  return sanitizeRideForActor({
    ride: updatedRide,
    participants: refreshedParts,
    viewerUserId: String(params.driverUserId),
    viewerRole: "driver",
  });
}

export async function completeRideByDriver(params: {
  rideId: string;
  driverUserId: string | mongoose.Types.ObjectId;
  expectedVersion?: number;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const ride = await loadAuthorizedDriverRide(params.rideId, params.driverUserId);
  assertTransitionAllowed(ride.status, "completed");

  const parts = await RideParticipantModel.find({ rideId: ride._id });
  if (parts.some((p) => p.status === "expected" || p.status === "boarded")) {
    throw new AppError(
      "All active boarded passengers must be dropped off before completing the ride.",
      409,
      "ACTIVE_RIDERS_REMAIN"
    );
  }

  const filter: Record<string, unknown> = {
    _id: ride._id,
    status: "in_progress",
    active: true,
  };
  if (params.expectedVersion !== undefined) filter.aggregateVersion = params.expectedVersion;

  const updated = await RideModel.findOneAndUpdate(
    filter,
    {
      $set: {
        status: "completed",
        active: false,
        completedAtUtc: nowUtc,
        terminalReasonCode: "COMPLETED_ALL_DROPPED_OFF",
      },
      $inc: { aggregateVersion: 1 },
    },
    { new: true }
  );
  if (!updated) {
    throw new AppError("Concurrent completion conflict or already completed.", 409, "VERSION_CONFLICT");
  }

  await appendRideEvent({
    eventKey: `ride-complete-${updated._id}`,
    rideId: updated._id,
    rideRequestId: updated.rideRequestId,
    dataMode: updated.dataMode,
    aggregateVersion: updated.aggregateVersion,
    eventType: "ride.completed",
    actorUserId: params.driverUserId,
    actorRole: "driver",
    stationCode: updated.pickupStationCode,
    zoneCode: updated.pickupZoneCode,
    reasonCode: "COMPLETED_ALL_DROPPED_OFF",
    safeSummary: `Simulated ride ${updated.rideCode} completed cleanly.`,
    metricsSnapshot: {
      partiesCount: parts.length,
      seatsReserved: updated.requiredSeats,
      seatOccupancyRatio: Number(
        (updated.requiredSeats / Math.max(1, updated.vehicleSeatingCapacity)).toFixed(3)
      ),
      routeDistanceMeters: updated.totalDistanceMeters,
    },
    nowUtc,
  });

  emitRideScopedUpdate({
    recipientUserIds: [updated.driverUserId, ...parts.map((p) => p.passengerUserId)],
    eventName: "ride.status.updated",
    rideId: updated._id,
    rideRequestId: updated.rideRequestId,
    status: "completed",
    aggregateVersion: updated.aggregateVersion,
    dataMode: updated.dataMode,
    nowUtc,
  });

  // Remove stale ride room bindings cleanly after termination
  for (const uid of [updated.driverUserId, ...parts.map((p) => p.passengerUserId)]) {
    disconnectUserFromRideRoom(String(uid), String(updated._id));
  }
  await terminateSharesForRide({
    rideId: updated._id,
    reason: "Ride completed",
    applyTerminalGrace: true,
    nowUtc,
  });
  await syncCommuteOccurrencesForRideRequest({
    rideRequestId: updated.rideRequestId as mongoose.Types.ObjectId,
    rideId: updated._id as mongoose.Types.ObjectId,
    outcome: "completed",
    nowUtc,
  });

  return sanitizeRideForActor({
    ride: updated,
    participants: parts,
    viewerUserId: String(params.driverUserId),
    viewerRole: "driver",
  });
}

export async function cancelRideBeforeBoarding(params: {
  rideId: string;
  actorUserId: string | mongoose.Types.ObjectId;
  actorRole: "passenger" | "driver";
  reason: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  if (!mongoose.Types.ObjectId.isValid(params.rideId)) {
    throw new AppError("Invalid ride ID.", 400, "INVALID_ID");
  }
  const ride = await RideModel.findById(params.rideId);
  if (!ride) throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");

  const parts = await RideParticipantModel.find({ rideId: ride._id });
  const isActorDriver =
    params.actorRole === "driver" && String(ride.driverUserId) === String(params.actorUserId);
  const selfPart = parts.find((p) => String(p.passengerUserId) === String(params.actorUserId));
  if (!isActorDriver && !selfPart) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_RIDE");
  }
  if (!ride.active) {
    throw new AppError("Ride is already closed.", 409, "RIDE_TERMINATED");
  }

  // After boarding starts for a rider, cannot silently cancel via pre-boarding cancel!
  if (parts.some((p) => p.status === "boarded")) {
    throw new AppError(
      "One or more participants have already boarded; use ride interruption reporting instead.",
      409,
      "USE_INTERRUPTED_SUPPORT_FLOW"
    );
  }

  // In a pooled ride, if one unboarded passenger cancels before boarding while another remains expected, drop that passenger cleanly; if none expected remain or driver cancels, cancel whole ride!
  if (!isActorDriver && ride.rideType === "pooled" && parts.filter((p) => p.status === "expected").length > 1) {
    await RideParticipantModel.updateOne(
      { _id: selfPart!._id, status: "expected" },
      {
        $set: {
          status: "cancelled",
          active: false,
          cancelledAtUtc: nowUtc,
          terminalReason: params.reason,
        },
      }
    );
    const updatedRide = (await RideModel.findOneAndUpdate(
      { _id: ride._id },
      {
        $set: { [`itineraryStops.${selfPart!.dropoffStopIndex}.status`]: "skipped" },
        $inc: { aggregateVersion: 1 },
      },
      { new: true }
    ))!;
    await ChatThreadModel.updateOne(
      { rideId: ride._id, passengerUserId: params.actorUserId },
      { $set: { status: "closed", closedAtUtc: nowUtc } }
    );
    disconnectUserFromRideRoom(String(params.actorUserId), String(ride._id));

    await appendRideEvent({
      rideId: ride._id,
      rideRequestId: ride.rideRequestId,
      partyUserId: new mongoose.Types.ObjectId(String(params.actorUserId)),
      dataMode: ride.dataMode,
      aggregateVersion: updatedRide.aggregateVersion,
      eventType: "participant.cancelled",
      actorUserId: params.actorUserId,
      actorRole: "passenger",
      stationCode: ride.pickupStationCode,
      zoneCode: ride.pickupZoneCode,
      reasonCode: "PASSENGER_CANCELLED_PRE_BOARDING",
      safeSummary: `One pooled party cancelled prior to boarding without terminating active co-rider quote.`,
      nowUtc,
    });
    const refreshedParts = await RideParticipantModel.find({ rideId: ride._id }).lean();
    emitRideScopedUpdate({
      recipientUserIds: [ride.driverUserId, ...parts.map((p) => p.passengerUserId)],
      eventName: "ride.participant.updated",
      rideId: ride._id,
      rideRequestId: ride.rideRequestId,
      status: updatedRide.status,
      aggregateVersion: updatedRide.aggregateVersion,
      dataMode: ride.dataMode,
      nowUtc,
    });
    return sanitizeRideForActor({
      ride: updatedRide,
      participants: refreshedParts,
      viewerUserId: String(params.actorUserId),
      viewerRole: params.actorRole,
    });
  }

  assertTransitionAllowed(ride.status, "cancelled");
  const cancelledRide = await RideModel.findOneAndUpdate(
    { _id: ride._id, active: true },
    {
      $set: {
        status: "cancelled",
        active: false,
        cancelledAtUtc: nowUtc,
        terminalReasonCode: isActorDriver ? "DRIVER_CANCELLED" : "PASSENGER_CANCELLED",
        terminalReasonNote: params.reason,
      },
      $inc: { aggregateVersion: 1 },
    },
    { new: true }
  );
  if (!cancelledRide) {
    throw new AppError("Concurrent state modification.", 409, "VERSION_CONFLICT");
  }

  await RideParticipantModel.updateMany(
    { rideId: ride._id, active: true },
    {
      $set: {
        status: "cancelled",
        active: false,
        cancelledAtUtc: nowUtc,
        terminalReason: params.reason,
      },
    }
  );
  await ChatThreadModel.updateMany(
    { rideId: ride._id, status: "open" },
    { $set: { status: "closed", closedAtUtc: nowUtc } }
  );
  await syncCommuteOccurrencesForRideRequest({
    rideRequestId: cancelledRide.rideRequestId as mongoose.Types.ObjectId,
    rideId: cancelledRide._id as mongoose.Types.ObjectId,
    outcome: "cancelled",
    reason: params.reason,
    nowUtc,
  });

  await appendRideEvent({
    rideId: cancelledRide._id,
    rideRequestId: cancelledRide.rideRequestId,
    dataMode: cancelledRide.dataMode,
    aggregateVersion: cancelledRide.aggregateVersion,
    eventType: "ride.cancelled",
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    stationCode: cancelledRide.pickupStationCode,
    zoneCode: cancelledRide.pickupZoneCode,
    reasonCode: cancelledRide.terminalReasonCode,
    safeSummary: `Ride ${cancelledRide.rideCode} cancelled pre-boarding (${params.reason}).`,
    nowUtc,
  });

  const allRecipients = [cancelledRide.driverUserId, ...parts.map((p) => p.passengerUserId)];
  for (const uid of allRecipients) {
    disconnectUserFromRideRoom(String(uid), String(cancelledRide._id));
    if (String(uid) !== String(params.actorUserId)) {
      await createScopedNotification({
        userId: uid,
        dataMode: cancelledRide.dataMode,
        category: "ride",
        title: `Ride ${cancelledRide.rideCode} Cancelled`,
        body: `${params.actorRole === "driver" ? "Driver" : "Passenger"} cancelled prior to boarding (${params.reason}).`,
        deepLink: String(uid) === String(cancelledRide.driverUserId) ? "/driver/positioning" : "/passenger/rides",
        rideId: cancelledRide._id,
        nowUtc,
      });
    }
  }
  emitRideScopedUpdate({
    recipientUserIds: allRecipients,
    eventName: "ride.status.updated",
    rideId: cancelledRide._id,
    rideRequestId: cancelledRide.rideRequestId,
    status: "cancelled",
    aggregateVersion: cancelledRide.aggregateVersion,
    dataMode: cancelledRide.dataMode,
    nowUtc,
  });
  await terminateSharesForRide({
    rideId: cancelledRide._id,
    reason: `Ride cancelled pre-boarding: ${params.reason}`,
    applyTerminalGrace: false,
    nowUtc,
  });

  const refreshed = await RideParticipantModel.find({ rideId: cancelledRide._id }).lean();
  return sanitizeRideForActor({
    ride: cancelledRide,
    participants: refreshed,
    viewerUserId: String(params.actorUserId),
    viewerRole: params.actorRole,
  });
}

export async function reportRideInterruption(params: {
  rideId: string;
  actorUserId: string | mongoose.Types.ObjectId;
  actorRole: "passenger" | "driver";
  reason: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  if (!mongoose.Types.ObjectId.isValid(params.rideId)) {
    throw new AppError("Invalid ride ID.", 400, "INVALID_ID");
  }
  const ride = await RideModel.findById(params.rideId);
  if (!ride) throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");

  const parts = await RideParticipantModel.find({ rideId: ride._id });
  const isActor =
    (params.actorRole === "driver" && String(ride.driverUserId) === String(params.actorUserId)) ||
    parts.some((p) => String(p.passengerUserId) === String(params.actorUserId));
  if (!isActor) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_RIDE");
  }

  assertTransitionAllowed(ride.status, "interrupted");
  const interrupted = await RideModel.findOneAndUpdate(
    { _id: ride._id, active: true },
    {
      $set: {
        status: "interrupted",
        active: false,
        interruptedAtUtc: nowUtc,
        terminalReasonCode: "PARTICIPANT_REPORTED_INTERRUPTION",
        terminalReasonNote: params.reason,
        supportFlaggedAtUtc: nowUtc,
      },
      $inc: { aggregateVersion: 1 },
    },
    { new: true }
  );
  if (!interrupted) {
    throw new AppError("Concurrent modification.", 409, "VERSION_CONFLICT");
  }

  await RideParticipantModel.updateMany(
    { rideId: ride._id, active: true },
    { $set: { active: false, terminalReason: `Ride interrupted: ${params.reason}` } }
  );
  await terminateSharesForRide({
    rideId: interrupted._id,
    reason: `Ride interrupted: ${params.reason}`,
    applyTerminalGrace: false,
    nowUtc,
  });
  await syncCommuteOccurrencesForRideRequest({
    rideRequestId: interrupted.rideRequestId as mongoose.Types.ObjectId,
    rideId: interrupted._id as mongoose.Types.ObjectId,
    outcome: "interrupted",
    reason: params.reason,
    nowUtc,
  });

  await appendRideEvent({
    rideId: interrupted._id,
    rideRequestId: interrupted.rideRequestId,
    dataMode: interrupted.dataMode,
    aggregateVersion: interrupted.aggregateVersion,
    eventType: "ride.interrupted",
    actorUserId: params.actorUserId,
    actorRole: params.actorRole,
    stationCode: interrupted.pickupStationCode,
    zoneCode: interrupted.pickupZoneCode,
    reasonCode: "PARTICIPANT_REPORTED_INTERRUPTION",
    safeSummary: `Ride ${interrupted.rideCode} marked interrupted for administrator support review.`,
    nowUtc,
  });

  emitRideScopedUpdate({
    recipientUserIds: [interrupted.driverUserId, ...parts.map((p) => p.passengerUserId)],
    eventName: "ride.status.updated",
    rideId: interrupted._id,
    rideRequestId: interrupted.rideRequestId,
    status: "interrupted",
    aggregateVersion: interrupted.aggregateVersion,
    dataMode: interrupted.dataMode,
    nowUtc,
  });

  const refreshed = await RideParticipantModel.find({ rideId: interrupted._id }).lean();
  return sanitizeRideForActor({
    ride: interrupted,
    participants: refreshed,
    viewerUserId: String(params.actorUserId),
    viewerRole: params.actorRole,
  });
}

export async function updateActiveRideLocationProgress(params: {
  rideId: string;
  driverUserId: string | mongoose.Types.ObjectId;
  stationCode?: string;
  lat?: number;
  lng?: number;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const ride = await loadAuthorizedDriverRide(params.rideId, params.driverUserId);
  if (!ride.active) {
    throw new AppError("Location progress cannot be updated on closed rides.", 409, "RIDE_TERMINATED");
  }
  const avail = await DriverAvailabilityModel.findOne({ userId: params.driverUserId }).lean();
  if (!avail?.locationConsentGranted) {
    throw new AppError("Location consent is not active.", 403, "LOCATION_CONSENT_REQUIRED");
  }

  let displayLabel = `Corridor progress near ${ride.pickupStationCode}`;
  let resolvedStation = ride.pickupStationCode;
  if (params.stationCode) {
    const st = await MetroStationModel.findOne({
      stationCode: params.stationCode.trim().toUpperCase(),
    })
      .select("stationCode canonicalName")
      .lean();
    if (!st) throw new AppError("Station code not found.", 404, "STATION_NOT_FOUND");
    resolvedStation = st.stationCode;
    displayLabel = `Simulated waypoint near ${st.canonicalName} (${st.stationCode})`;
  } else if (typeof params.lat === "number" && typeof params.lng === "number") {
    if (!isWithinBengaluruBounds(params.lat, params.lng)) {
      throw new AppError("Coordinates outside corridor bounds.", 400, "OUT_OF_CORRIDOR_BOUNDS");
    }
    displayLabel = `Coarse simulated progress in ${ride.corridorId}`;
  }

  const updated = (await RideModel.findOneAndUpdate(
    { _id: ride._id, active: true },
    {
      $set: {
        latestDriverLocation: {
          source: params.stationCode ? "manual_station_progress" : "simulated_corridor",
          stationCode: resolvedStation,
          displayLabel,
          updatedAtUtc: nowUtc,
          isSimulated: ride.dataMode !== "REAL",
        },
      },
      $inc: { aggregateVersion: 1 },
    },
    { new: true }
  ))!;

  const parts = await RideParticipantModel.find({ rideId: updated._id }).lean();
  emitRideScopedUpdate({
    recipientUserIds: [updated.driverUserId, ...parts.map((p) => p.passengerUserId)],
    eventName: "ride.status.updated",
    rideId: updated._id,
    rideRequestId: updated.rideRequestId,
    status: updated.status,
    aggregateVersion: updated.aggregateVersion,
    dataMode: updated.dataMode,
    nowUtc,
  });

  return sanitizeRideForActor({
    ride: updated,
    participants: parts,
    viewerUserId: String(params.driverUserId),
    viewerRole: "driver",
  });
}

export async function listMyRides(
  userId: string | mongoose.Types.ObjectId,
  role: string,
  nowUtc: Date = new Date()
) {
  await reconcileExpiredRidesAndOffers(nowUtc);
  let rides: IRide[] = [];
  if (role === "driver") {
    rides = await RideModel.find({ driverUserId: userId }).sort({ createdAt: -1 }).limit(20);
  } else if (role === "passenger") {
    const parts = await RideParticipantModel.find({ passengerUserId: userId })
      .sort({ createdAt: -1 })
      .limit(20)
      .select("rideId")
      .lean();
    rides = await RideModel.find({ _id: { $in: parts.map((p) => p.rideId) } }).sort({
      createdAt: -1,
    });
  } else {
    rides = await RideModel.find().sort({ createdAt: -1 }).limit(20);
  }

  const rideIds = rides.map((r) => r._id);
  const allParts = await RideParticipantModel.find({ rideId: { $in: rideIds } }).lean();
  const byRide = new Map<string, typeof allParts>();
  for (const p of allParts) {
    const arr = byRide.get(String(p.rideId)) ?? [];
    arr.push(p);
    byRide.set(String(p.rideId), arr);
  }

  return Promise.all(
    rides.map((r) =>
      sanitizeRideForActor({
        ride: r,
        participants: byRide.get(String(r._id)) ?? [],
        viewerUserId: String(userId),
        viewerRole: role,
      })
    )
  );
}

export async function getDriverActiveRide(
  driverUserId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
) {
  await reconcileExpiredRidesAndOffers(nowUtc);
  const ride = await RideModel.findOne({ driverUserId, active: true }).lean();
  if (!ride) return null;
  const parts = await RideParticipantModel.find({ rideId: ride._id }).lean();
  return sanitizeRideForActor({
    ride,
    participants: parts,
    viewerUserId: String(driverUserId),
    viewerRole: "driver",
  });
}

export async function getRideSnapshotForActor(
  rideId: string,
  viewerUserId: string,
  viewerRole: string
) {
  if (!mongoose.Types.ObjectId.isValid(rideId)) {
    throw new AppError("Invalid ride ID.", 400, "INVALID_ID");
  }
  const ride = await RideModel.findById(rideId).lean();
  if (!ride) throw new AppError("Ride not found.", 404, "RIDE_NOT_FOUND");
  const parts = await RideParticipantModel.find({ rideId: ride._id }).lean();

  const isDriver = viewerRole === "driver" && String(ride.driverUserId) === viewerUserId;
  const isPassenger = parts.some((p) => String(p.passengerUserId) === viewerUserId);
  const isAdmin = viewerRole === "admin";
  if (!isDriver && !isPassenger && !isAdmin) {
    throw new AppError("You are not authorized to inspect this ride.", 403, "FORBIDDEN_RIDE");
  }

  return sanitizeRideForActor({
    ride,
    participants: parts,
    viewerUserId,
    viewerRole,
  });
}

export async function getRideEventsForActor(
  rideId: string,
  viewerUserId: string,
  viewerRole: string,
  afterSequence = 0
) {
  await getRideSnapshotForActor(rideId, viewerUserId, viewerRole);
  const events = await RideEventModel.find({
    rideId,
    sequence: { $gt: Math.max(0, afterSequence) },
  })
    .sort({ sequence: 1 })
    .limit(50)
    .lean();

  return events.map((e) => ({
    id: String(e._id),
    sequence: e.sequence,
    eventType: e.eventType,
    aggregateVersion: e.aggregateVersion,
    stationCode: e.stationCode,
    zoneCode: e.zoneCode,
    reasonCode: e.reasonCode ?? null,
    safeSummary: e.safeSummary,
    provenance: e.provenance,
    occurredAtUtc: e.occurredAtUtc,
  }));
}

export async function invalidatePassengerRideOnAccountSuspension(
  passengerUserId: string | mongoose.Types.ObjectId,
  reason: string
): Promise<void> {
  const nowUtc = new Date();
  const activeReqs = await RideRequestModel.find({
    "participants.passengerUserId": passengerUserId,
    active: true,
  });
  for (const r of activeReqs) {
    r.status = "cancelled";
    r.active = false;
    r.closedReason = reason;
    r.version += 1;
    await r.save();
    await DriverOfferModel.updateMany(
      { rideRequestId: r._id, active: true },
      { $set: { status: "cancelled", active: false, respondedAtUtc: nowUtc } }
    );
    await releaseAssociatedPoolHold({
      sourcePoolHoldId: r.sourcePoolHoldId,
      sourceProposalId: r.sourceProposalId,
      reason,
      closeProposalAs: "cancelled",
      nowUtc,
    });
  }

  const activePart = await RideParticipantModel.findOne({
    passengerUserId,
    active: true,
  });
  if (activePart) {
    const ride = await RideModel.findById(activePart.rideId);
    if (ride && ride.active) {
      if (activePart.status === "boarded") {
        await RideModel.updateOne(
          { _id: ride._id },
          {
            $set: {
              status: "interrupted",
              active: false,
              interruptedAtUtc: nowUtc,
              terminalReasonCode: "ACCOUNT_SUSPENDED_WHILE_BOARDED",
              terminalReasonNote: reason,
            },
            $inc: { aggregateVersion: 1 },
          }
        );
        await RideParticipantModel.updateMany(
          { rideId: ride._id, active: true },
          { $set: { active: false, terminalReason: reason } }
        );
      } else {
        await RideParticipantModel.updateOne(
          { _id: activePart._id },
          {
            $set: {
              status: "cancelled",
              active: false,
              cancelledAtUtc: nowUtc,
              terminalReason: reason,
            },
          }
        );
        const remainingExpected = await RideParticipantModel.countDocuments({
          rideId: ride._id,
          active: true,
        });
        if (remainingExpected === 0) {
          await RideModel.updateOne(
            { _id: ride._id, active: true },
            {
              $set: {
                status: "cancelled",
                active: false,
                cancelledAtUtc: nowUtc,
                terminalReasonCode: "PASSENGER_SUSPENDED",
                terminalReasonNote: reason,
              },
              $inc: { aggregateVersion: 1 },
            }
          );
        }
      }
      await ChatThreadModel.updateMany(
        { rideId: ride._id, passengerUserId },
        { $set: { status: "closed", closedAtUtc: nowUtc } }
      );
      disconnectUserFromRideRoom(String(passengerUserId), String(ride._id));
      await terminateSharesForRide({
        rideId: ride._id,
        reason: "Ride impacted by participant account suspension.",
        applyTerminalGrace: false,
        nowUtc,
      });
    }
  }
}

export async function invalidateDriverRideOnAccountSuspension(
  driverUserId: string | mongoose.Types.ObjectId,
  reason: string
): Promise<void> {
  const nowUtc = new Date();
  const pendingOffers = await DriverOfferModel.find({
    driverUserId,
    active: true,
    status: "pending",
  });
  for (const off of pendingOffers) {
    await DriverOfferModel.updateOne(
      { _id: off._id },
      { $set: { status: "cancelled", active: false, respondedAtUtc: nowUtc, declineReason: reason } }
    );
    await RideRequestModel.updateOne(
      { _id: off.rideRequestId, active: true, status: "offer_pending" },
      {
        $set: { status: "searching" },
        $addToSet: { rejectedDriverProfileIds: off.driverProfileId },
        $inc: { version: 1, offerRoundsCompleted: 1 },
      }
    );
  }

  const activeRide = await RideModel.findOne({ driverUserId, active: true });
  if (activeRide) {
    const anyBoarded = await RideParticipantModel.exists({
      rideId: activeRide._id,
      status: "boarded",
    });
    const nextStatus = anyBoarded ? "interrupted" : "cancelled";
    await RideModel.updateOne(
      { _id: activeRide._id },
      {
        $set: {
          status: nextStatus,
          active: false,
          cancelledAtUtc: nextStatus === "cancelled" ? nowUtc : null,
          interruptedAtUtc: nextStatus === "interrupted" ? nowUtc : null,
          terminalReasonCode: "DRIVER_ELIGIBILITY_OR_ACCOUNT_REVOKED",
          terminalReasonNote: reason,
          latestDriverLocation: null,
        },
        $inc: { aggregateVersion: 1 },
      }
    );
    await RideParticipantModel.updateMany(
      { rideId: activeRide._id, active: true },
      {
        $set: {
          status: nextStatus === "cancelled" ? "cancelled" : "boarded",
          active: false,
          terminalReason: reason,
        },
      }
    );
    await ChatThreadModel.updateMany(
      { rideId: activeRide._id, status: "open" },
      { $set: { status: "closed", closedAtUtc: nowUtc } }
    );
    disconnectUserFromRideRoom(String(driverUserId), String(activeRide._id));
    await terminateSharesForRide({
      rideId: activeRide._id,
      reason: "Ride terminated due to driver eligibility or account revocation.",
      applyTerminalGrace: false,
      nowUtc,
    });
  }
}
