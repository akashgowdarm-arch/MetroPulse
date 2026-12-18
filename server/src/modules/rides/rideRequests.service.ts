import crypto from "node:crypto";
import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import { DriverOfferModel } from "../../models/DriverOffer.model.js";
import { FareEstimateModel } from "../../models/FareEstimate.model.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { PoolingCapacityHoldModel } from "../../models/PoolingCapacityHold.model.js";
import { PoolingIntentModel } from "../../models/PoolingIntent.model.js";
import { PoolingProposalModel } from "../../models/PoolingProposal.model.js";
import { RideParticipantModel } from "../../models/RideParticipant.model.js";
import { RideRequestModel, type IRideRequest } from "../../models/RideRequest.model.js";
import { UserModel } from "../../models/User.model.js";
import type { VehicleCategory } from "../../models/Vehicle.model.js";
import {
  isWithinBengaluruBounds,
  validateCoordinates,
} from "../../services/geospatial.service.js";
import { syncCommuteOccurrencesForRideRequest } from "../commutes/commuteSync.service.js";
import { computeSoloFareEstimatePaise } from "../pooling/fareEngine.service.js";
import { getOrCreateActiveFarePolicy } from "../pooling/poolingPolicy.service.js";
import { getActiveRoutingProvider } from "../pooling/routing.service.js";
import { selectBestEligibleDriver } from "./driverSelection.service.js";
import {
  appendRideEvent,
  checkRideIdempotency,
  createScopedNotification,
  emitRideScopedUpdate,
  reconcileExpiredRidesAndOffers,
  releaseAssociatedPoolHold,
  sanitizeRideRequestForParticipant,
  saveRideIdempotency,
} from "./rideHelpers.js";
import {
  evaluateRealRideGate,
  getOrCreateActiveRidePolicy,
} from "./ridePolicy.service.js";
import { getActiveDisruptionBlockingSets } from "../disruptions/disruptionPropagation.service.js";

export async function dispatchNextOfferForRequest(
  requestId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
) {
  const reqDoc = await RideRequestModel.findById(requestId);
  if (!reqDoc || !reqDoc.active) return { issued: false, reason: "REQUEST_INACTIVE" };
  if (!["searching", "offer_pending"].includes(reqDoc.status)) {
    return { issued: false, reason: `INVALID_STATE_${reqDoc.status}` };
  }
  if (reqDoc.expiresAtUtc.getTime() <= nowUtc.getTime()) {
    await reconcileExpiredRidesAndOffers(nowUtc);
    return { issued: false, reason: "REQUEST_EXPIRED" };
  }

  const existingActiveOffer = await DriverOfferModel.findOne({
    rideRequestId: reqDoc._id,
    active: true,
    expiresAtUtc: { $gt: nowUtc },
  }).lean();
  if (existingActiveOffer) {
    return { issued: true, offer: existingActiveOffer };
  }

  const policy = await getOrCreateActiveRidePolicy();
  if (reqDoc.offerRoundsCompleted >= policy.maxOfferRounds) {
    const noDriverReq = await RideRequestModel.findOneAndUpdate(
      { _id: reqDoc._id, active: true, status: { $in: ["searching", "offer_pending"] } },
      {
        $set: {
          status: "no_driver",
          active: false,
          closedReason: "Maximum eligible driver offer rounds reached.",
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (noDriverReq) {
      await releaseAssociatedPoolHold({
        sourcePoolHoldId: noDriverReq.sourcePoolHoldId,
        sourceProposalId: noDriverReq.sourceProposalId,
        reason: "No eligible driver accepted before max offer rounds elapsed.",
        closeProposalAs: "cancelled",
        nowUtc,
      });
      await syncCommuteOccurrencesForRideRequest({
        rideRequestId: noDriverReq._id as mongoose.Types.ObjectId,
        outcome: "no_driver",
        reason: noDriverReq.closedReason,
        nowUtc,
      });
      await appendRideEvent({
        rideRequestId: noDriverReq._id,
        dataMode: noDriverReq.dataMode,
        aggregateVersion: noDriverReq.version,
        eventType: "request.no_driver",
        actorRole: "system",
        stationCode: noDriverReq.pickupStationCode,
        zoneCode: noDriverReq.pickupZoneCode,
        reasonCode: "MAX_OFFER_ROUNDS",
        safeSummary: `No eligible driver accepted request ${noDriverReq.requestCode}.`,
        nowUtc,
      });
      for (const p of noDriverReq.participants) {
        await createScopedNotification({
          userId: p.passengerUserId,
          dataMode: noDriverReq.dataMode,
          category: "ride",
          title: "No Driver Available Right Now",
          body: `Your simulated ride request ${noDriverReq.requestCode} at ${noDriverReq.pickupStationCode} found no available driver after ${policy.maxOfferRounds} rounds.`,
          deepLink: "/passenger/rides",
          rideRequestId: noDriverReq._id,
          nowUtc,
        });
      }
      emitRideScopedUpdate({
        recipientUserIds: noDriverReq.participants.map((p) => p.passengerUserId),
        eventName: "ride.request.updated",
        rideRequestId: noDriverReq._id,
        status: "no_driver",
        aggregateVersion: noDriverReq.version,
        dataMode: noDriverReq.dataMode,
        nowUtc,
      });
    }
    return { issued: false, reason: "MAX_OFFER_ROUNDS" };
  }

  const zone = await PickupZoneModel.findById(reqDoc.pickupZoneId).select("location").lean();
  if (!zone) {
    return { issued: false, reason: "ZONE_MISSING" };
  }

  const selection = await selectBestEligibleDriver({
    request: reqDoc,
    zoneCoordinates: zone.location.coordinates as [number, number],
    ...(reqDoc.fareSnapshot.routingProvenance === "station_pickup_only"
      ? { autoOnly: true, maxDeadheadMeters: 2000 }
      : {}),
    nowUtc,
  });

  if (!selection.selected) {
    const noDrv = await RideRequestModel.findOneAndUpdate(
      { _id: reqDoc._id, active: true, status: { $in: ["searching", "offer_pending"] } },
      {
        $set: {
          status: "no_driver",
          active: false,
          closedReason:
            selection.rejectionSummary.join(", ") || "No eligible online drivers in corridor.",
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (noDrv) {
      await releaseAssociatedPoolHold({
        sourcePoolHoldId: noDrv.sourcePoolHoldId,
        sourceProposalId: noDrv.sourceProposalId,
        reason: `No eligible driver matched (${noDrv.closedReason}).`,
        closeProposalAs: "cancelled",
        nowUtc,
      });
      await syncCommuteOccurrencesForRideRequest({
        rideRequestId: noDrv._id as mongoose.Types.ObjectId,
        outcome: "no_driver",
        reason: noDrv.closedReason,
        nowUtc,
      });
      await appendRideEvent({
        rideRequestId: noDrv._id,
        dataMode: noDrv.dataMode,
        aggregateVersion: noDrv.version,
        eventType: "request.no_driver",
        actorRole: "system",
        stationCode: noDrv.pickupStationCode,
        zoneCode: noDrv.pickupZoneCode,
        reasonCode: "NO_ELIGIBLE_DRIVER",
        safeSummary: `No eligible driver found for ${noDrv.requestCode}.`,
        nowUtc,
      });
      emitRideScopedUpdate({
        recipientUserIds: noDrv.participants.map((p) => p.passengerUserId),
        eventName: "ride.request.updated",
        rideRequestId: noDrv._id,
        status: "no_driver",
        aggregateVersion: noDrv.version,
        dataMode: noDrv.dataMode,
        nowUtc,
      });
    }
    return { issued: false, reason: "NO_ELIGIBLE_DRIVER", details: selection.rejectionSummary };
  }

  const candidate = selection.selected;
  const roundNumber = reqDoc.offerRoundsCompleted + 1;
  const offerCode = `OFR-${reqDoc.dataMode === "REAL" ? "RL" : "SIM"}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;
  const offerExpires = new Date(nowUtc.getTime() + policy.offerTtlSeconds * 1000);

  try {
    const offer = await DriverOfferModel.create({
      offerCode,
      rideRequestId: reqDoc._id,
      dataMode: reqDoc.dataMode,
      driverProfileId: candidate.driverProfileId,
      driverUserId: candidate.driverUserId,
      vehicleId: candidate.vehicleId,
      pickupStationCode: reqDoc.pickupStationCode,
      pickupZoneCode: reqDoc.pickupZoneCode,
      requiredSeats: reqDoc.requiredSeats,
      roundNumber,
      score: candidate.score,
      scoreBreakdown: candidate.scoreBreakdown,
      reasonCodes: candidate.reasonCodes,
      straightLineDistanceMeters: candidate.straightLineDistanceMeters,
      status: "pending",
      active: true,
      expiresAtUtc: offerExpires,
    });

    await RideRequestModel.updateOne(
      { _id: reqDoc._id, active: true },
      { $set: { status: "offer_pending" }, $inc: { version: 1 } }
    );

    await appendRideEvent({
      rideRequestId: reqDoc._id,
      dataMode: reqDoc.dataMode,
      aggregateVersion: reqDoc.version + 1,
      eventType: "offer.created",
      actorRole: "system",
      stationCode: reqDoc.pickupStationCode,
      zoneCode: reqDoc.pickupZoneCode,
      safeSummary: `Offered ${reqDoc.requestType} request ${reqDoc.requestCode} (round ${roundNumber}) to eligible driver.`,
      metricsSnapshot: {
        partiesCount: reqDoc.participants.length,
        seatsReserved: reqDoc.requiredSeats,
        seatOccupancyRatio: Number(
          (reqDoc.requiredSeats / Math.max(1, candidate.vehicleSeatingCapacity)).toFixed(3)
        ),
        routeDistanceMeters: reqDoc.fareSnapshot.totalDistanceMeters,
      },
      nowUtc,
    });

    await createScopedNotification({
      userId: candidate.driverUserId,
      dataMode: reqDoc.dataMode,
      category: "offer",
      title: `New ${reqDoc.dataMode} Ride Offer (${reqDoc.pickupStationCode})`,
      body: `${reqDoc.requiredSeats} seat(s) from ${reqDoc.pickupZoneCode} (${reqDoc.requestType}). Accept before ${policy.offerTtlSeconds}s timeout.`,
      deepLink: "/driver/positioning",
      rideRequestId: reqDoc._id,
      nowUtc,
    });

    emitRideScopedUpdate({
      recipientUserIds: [
        candidate.driverUserId,
        ...reqDoc.participants.map((p) => p.passengerUserId),
      ],
      eventName: "ride.offer.updated",
      rideRequestId: reqDoc._id,
      status: "offer_pending",
      aggregateVersion: reqDoc.version + 1,
      dataMode: reqDoc.dataMode,
      nowUtc,
    });

    return { issued: true, offer };
  } catch (err: unknown) {
    if ((err as { code?: number })?.code === 11000) {
      // Offer race with another request claiming this driver simultaneously -> exclude and retry next
      await RideRequestModel.updateOne(
        { _id: reqDoc._id },
        {
          $addToSet: { rejectedDriverProfileIds: candidate.driverProfileId },
          $inc: { offerRoundsCompleted: 1 },
        }
      );
      return dispatchNextOfferForRequest(reqDoc._id, nowUtc);
    }
    throw err;
  }
}

export async function createIndividualRideRequest(
  userId: string | mongoose.Types.ObjectId,
  input: {
    pickupStationCode: string;
    partySize: number;
    vehicleCategory?: VehicleCategory;
    accessibilityRequired?: boolean;
    simulationConsentGranted: boolean;
    sourceCommuteOccurrenceId?: string | mongoose.Types.ObjectId;
    idempotencyKey?: string;
  } & ({
    stationOnly?: false;
    pickupZoneCode: string;
    destinationLat: number;
    destinationLng: number;
    destinationDisplayArea: string;
    requestedDepartureUtc: string;
  } | { stationOnly: true }),
  nowUtc: Date = new Date()
) {
  await reconcileExpiredRidesAndOffers(nowUtc);

  const idem = await checkRideIdempotency({
    actorUserId: userId,
    operation: "create_individual_ride_request",
    idempotencyKey: input.idempotencyKey,
    payload: input,
  });
  if (idem.hit) {
    return { ...idem.body, idempotentReplay: true };
  }

  const policy = await getOrCreateActiveRidePolicy();
  const [gate, farePolicy] = await Promise.all([
    evaluateRealRideGate(policy),
    getOrCreateActiveFarePolicy("SIMULATED"),
  ]);
  const dataMode = gate.effectiveMode;

  if (!input.simulationConsentGranted) {
    throw new AppError(
      "Explicit consent to simulated ride coordination is required.",
      400,
      "CONSENT_REQUIRED"
    );
  }

  if (input.stationOnly && dataMode !== "SIMULATED") {
    throw new AppError("Station-only booking is available only in simulation.", 409, "SIMULATION_ONLY");
  }
  if (!input.stationOnly) {
    validateCoordinates(input.destinationLat, input.destinationLng);
    if (!isWithinBengaluruBounds(input.destinationLat, input.destinationLng)) {
      throw new AppError(
        "Destination coordinates fall outside the Bengaluru metro last-mile service area.",
        400,
        "OUT_OF_CORRIDOR_BOUNDS"
      );
    }
  }

  const requestedDep = input.stationOnly ? nowUtc : new Date(input.requestedDepartureUtc);
  if (
    Number.isNaN(requestedDep.getTime()) ||
    requestedDep.getTime() < nowUtc.getTime() - 10 * 60_000 ||
    requestedDep.getTime() > nowUtc.getTime() + 24 * 60 * 60_000
  ) {
    throw new AppError(
      "Requested departure time must fall within [-10 minutes, +24 hours] of server time.",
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
      ...(input.stationOnly
        ? { stationCode: input.pickupStationCode.trim().toUpperCase() }
        : { zoneCode: input.pickupZoneCode.trim().toUpperCase() }),
      reviewStatus: { $nin: ["rejected", "deactivated"] },
      operationalStatus: { $ne: "inactive" },
    }).sort({ zoneCode: 1 }).lean(),
  ]);

  if (!station) {
    throw new AppError("Active corridor station not found.", 404, "STATION_NOT_FOUND");
  }
  if (!zone || zone.stationCode !== station.stationCode) {
    throw new AppError("Eligible pickup zone not found for station.", 404, "ZONE_NOT_FOUND");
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
      "Pickup zone is not field-verified and permitted for REAL ride coordination.",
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
      `Pickup zone ${zone.zoneCode} at ${station.stationCode} is impacted by an active ${dataMode} disruption; select an unaffected alternative.`,
      409,
      "DISRUPTION_PICKUP_BLOCKED"
    );
  }

  const [existingActiveRide, existingActiveReq, committedIntent] = await Promise.all([
    RideParticipantModel.findOne({ passengerUserId: userId, active: true }).lean(),
    RideRequestModel.findOne({ "participants.passengerUserId": userId, active: true }).lean(),
    PoolingIntentModel.findOne({
      passengerUserId: userId,
      active: true,
      state: "committed",
      expiresAtUtc: { $gt: nowUtc },
    }).lean(),
  ]);
  if (existingActiveRide || existingActiveReq) {
    throw new AppError(
      "You already have an active ride or open ride coordination request.",
      409,
      "CONFLICTING_ACTIVE_RIDE"
    );
  }
  if (committedIntent) {
    throw new AppError(
      "You have a committed micro-pooling plan; convert or cancel that plan before requesting a separate individual ride.",
      409,
      "CONFLICTING_POOL_COMMITMENT"
    );
  }

  const destinationLabel = input.stationOnly ? "Agreed in person" : input.destinationDisplayArea.trim();
  const soloRoute = input.stationOnly ? {
    available: true as const,
    unavailableReason: null,
    distanceMeters: 0,
    durationMinutes: 0,
    routingProviderId: "none",
    provenance: "station_pickup_only",
    disclaimer: "Pickup only. No route or fare was calculated.",
  } : getActiveRoutingProvider().estimateSoloRoute(
    {
      lat: zone.location.coordinates[1],
      lng: zone.location.coordinates[0],
      label: `${station.stationCode} · ${zone.zoneCode}`,
    },
    {
      lat: input.destinationLat,
      lng: input.destinationLng,
      label: destinationLabel,
    }
  );
  if (!soloRoute.available || (!input.stationOnly && !farePolicy)) {
    throw new AppError(
      soloRoute.unavailableReason ?? "Authorized routing or fare policy is unavailable.",
      503,
      "ROUTING_OR_FARE_UNAVAILABLE"
    );
  }

  const soloFare = !input.stationOnly && farePolicy ? computeSoloFareEstimatePaise({
    distanceMeters: soloRoute.distanceMeters,
    durationMinutes: soloRoute.durationMinutes,
    policy: farePolicy,
  }) : { totalPaise: 0 }; // Legacy numeric snapshot sentinel; not a fare quote.
  const farePolicyTag = input.stationOnly ? "not_applicable" : farePolicy!.versionTag;
  const quoteHash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        type: "individual",
        station: station.stationCode,
        zone: zone.zoneCode,
        dist: soloRoute.distanceMeters,
        paise: soloFare.totalPaise,
        pol: farePolicyTag,
      })
    )
    .digest("hex")
    .slice(0, 24);

  const requestCode = `RREQ-${dataMode === "REAL" ? "RL" : "SIM"}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;

  const expiresAtUtc = new Date(nowUtc.getTime() + policy.requestTtlSeconds * 1000);
  const reqDoc = await RideRequestModel.create({
    requestCode,
    dataMode,
    requestType: "individual",
    initiatorUserId: userId,
    corridorId: station.corridorId,
    pickupStationId: station._id,
    pickupStationCode: station.stationCode,
    pickupZoneId: zone._id,
    pickupZoneCode: zone.zoneCode,
    pickupZoneReviewStatus: zone.reviewStatus,
    pickupZoneOperationalStatus: zone.operationalStatus,
    isSimulatedZoneFallback:
      !(zone.reviewStatus === "field_verified" && zone.operationalStatus === "active"),
    requiredSeats: input.partySize,
    vehicleCategory: input.vehicleCategory ?? "auto_rickshaw",
    accessibilityRequired: Boolean(input.accessibilityRequired),
    requestedDepartureUtc: requestedDep,
    simulationConsentGranted: input.simulationConsentGranted,
    fareSnapshot: {
      currency: "INR",
      totalEstimatedPaise: soloFare.totalPaise,
      farePolicyVersionTag: farePolicyTag,
      quoteHash,
      provenance: input.stationOnly ? "no_quote" : farePolicy!.provenance,
      isFictionalSimulationTariff: input.stationOnly || farePolicy!.isFictionalSimulationTariff,
      routingProviderId: soloRoute.routingProviderId,
      routingProvenance: soloRoute.provenance,
      routingDisclaimer: soloRoute.disclaimer,
      totalDistanceMeters: soloRoute.distanceMeters,
      totalDurationMinutes: soloRoute.durationMinutes,
      itineraryStops: [
        {
          stopIndex: 0,
          action: "pickup",
          displayLabel: `${station.stationCode} · ${zone.zoneCode}`,
          distanceFromPrevMeters: 0,
          onboardSeatsAfter: input.partySize,
        },
        {
          stopIndex: 1,
          action: "drop_off",
          passengerUserId: new mongoose.Types.ObjectId(String(userId)),
          displayLabel: destinationLabel,
          distanceFromPrevMeters: soloRoute.distanceMeters,
          onboardSeatsAfter: 0,
        },
      ],
    },
    participants: [
      {
        passengerUserId: userId,
        intentId: null,
        intentVersionAtQuote: null,
        sourceCommuteOccurrenceId: input.sourceCommuteOccurrenceId
          ? new mongoose.Types.ObjectId(String(input.sourceCommuteOccurrenceId))
          : null,
        partySize: input.partySize,
        dropoffPoint: input.stationOnly ? null : {
          type: "Point",
          coordinates: [input.destinationLng, input.destinationLat],
        },
        coarseDestinationLabel: destinationLabel,
        soloEstimatedPaise: input.stationOnly ? null : soloFare.totalPaise,
        acceptedSharePaise: soloFare.totalPaise,
        dispatchConsentGranted: false,
        dispatchConsentedAtUtc: null,
      },
    ],
    status: "awaiting_dispatch_consent",
    active: true,
    version: 1,
    expiresAtUtc,
    idempotencyKey: input.idempotencyKey ?? null,
  });

  await appendRideEvent({
    eventKey: `rreq-create-${reqDoc._id}`,
    rideRequestId: reqDoc._id,
    dataMode,
    aggregateVersion: reqDoc.version,
    eventType: "request.created",
    actorUserId: userId,
    actorRole: "passenger",
    stationCode: reqDoc.pickupStationCode,
    zoneCode: reqDoc.pickupZoneCode,
    safeSummary: `Individual ride draft ${reqDoc.requestCode} created awaiting confirmation.`,
    metricsSnapshot: {
      partiesCount: 1,
      seatsReserved: input.partySize,
      routeDistanceMeters: soloRoute.distanceMeters,
    },
    nowUtc,
  });

  const payload = {
    rideRequest: sanitizeRideRequestForParticipant(reqDoc, String(userId)),
    gate,
    idempotentReplay: false,
  };
  await saveRideIdempotency({
    actorUserId: userId,
    operation: "create_individual_ride_request",
    idempotencyKey: input.idempotencyKey,
    fingerprint: idem.fingerprint,
    statusCode: 201,
    body: JSON.parse(JSON.stringify(payload)),
  });
  return payload;
}

export async function bookStationAuto(
  userId: string | mongoose.Types.ObjectId,
  input: { pickupStationCode: string; idempotencyKey: string },
  nowUtc: Date = new Date()
) {
  const draft = await createIndividualRideRequest(userId, {
    ...input,
    stationOnly: true,
    partySize: 1,
    vehicleCategory: "auto_rickshaw",
    simulationConsentGranted: true,
  }, nowUtc);
  if (!("rideRequest" in draft)) throw new AppError("Ride receipt unavailable.", 500, "RECEIPT_UNAVAILABLE");
  const latest = await RideRequestModel.findById(draft.rideRequest.id);
  if (!latest) throw new AppError("Ride request not found.", 404, "REQUEST_NOT_FOUND");
  if (latest.active && latest.status === "awaiting_dispatch_consent") {
    await confirmRideRequestDispatch(userId, String(latest._id), input.idempotencyKey, nowUtc);
  } else if (latest.active && latest.status === "searching") {
    await dispatchNextOfferForRequest(latest._id, nowUtc);
  }
  const updated = await RideRequestModel.findById(latest._id);
  if (!updated) throw new AppError("Ride request not found.", 404, "REQUEST_NOT_FOUND");
  return { rideRequest: sanitizeRideRequestForParticipant(updated, String(userId)) };
}

export async function convertPoolingProposalToRideRequest(
  callerUserId: string | mongoose.Types.ObjectId,
  input: {
    proposalId: string;
    quoteVersion: number;
    confirmDispatchNow?: boolean;
    idempotencyKey?: string;
  },
  nowUtc: Date = new Date()
) {
  await reconcileExpiredRidesAndOffers(nowUtc);
  if (!mongoose.Types.ObjectId.isValid(input.proposalId)) {
    throw new AppError("Invalid proposal ID.", 400, "INVALID_ID");
  }

  const idem = await checkRideIdempotency({
    actorUserId: callerUserId,
    operation: `convert_proposal:${input.proposalId}`,
    idempotencyKey: input.idempotencyKey,
    payload: { quoteVersion: input.quoteVersion, confirmDispatchNow: Boolean(input.confirmDispatchNow) },
  });
  if (idem.hit) {
    return { ...idem.body, idempotentReplay: true };
  }

  // Idempotent lookup if co-rider already converted this exact proposal
  const alreadyConverted = await RideRequestModel.findOne({
    sourceProposalId: input.proposalId,
  });
  if (alreadyConverted) {
    const isPart = alreadyConverted.participants.some(
      (p) => String(p.passengerUserId) === String(callerUserId)
    );
    if (!isPart) {
      throw new AppError("You are not part of this pooled plan.", 403, "NOT_PROPOSAL_PARTICIPANT");
    }
    if (!alreadyConverted.active && alreadyConverted.status !== "assigned") {
      throw new AppError(
        `Converted pooled request is already ${alreadyConverted.status}; create a fresh plan.`,
        409,
        "PROPOSAL_TERMINATED"
      );
    }
    return {
      rideRequest: sanitizeRideRequestForParticipant(alreadyConverted, String(callerUserId)),
      alreadyConverted: true,
      idempotentReplay: false,
    };
  }

  const [policy, gate, proposal, hold, fareEstimate] = await Promise.all([
    getOrCreateActiveRidePolicy(),
    evaluateRealRideGate(),
    PoolingProposalModel.findById(input.proposalId),
    PoolingCapacityHoldModel.findOne({
      proposalId: input.proposalId,
      active: true,
      status: "committed",
    }),
    FareEstimateModel.findOne({
      proposalId: input.proposalId,
      quoteVersion: input.quoteVersion,
    }).lean(),
  ]);

  if (!proposal) {
    throw new AppError("Pooling proposal not found.", 404, "PROPOSAL_NOT_FOUND");
  }
  const callerIsMember = proposal.participants.some(
    (p) => String(p.passengerUserId) === String(callerUserId)
  );
  if (!callerIsMember) {
    throw new AppError("You are not a participant in this proposal.", 403, "NOT_PROPOSAL_PARTICIPANT");
  }
  if (proposal.dataMode !== gate.effectiveMode) {
    throw new AppError(
      "Cross-mode proposal conversion is prohibited.",
      409,
      "CROSS_MODE_MISMATCH"
    );
  }
  if (
    proposal.state !== "ready_for_phase8_handoff" ||
    proposal.quoteVersion !== input.quoteVersion
  ) {
    throw new AppError(
      `Proposal is not ready for Phase 8 conversion (state=${proposal.state}, quoteVersion=${proposal.quoteVersion}).`,
      409,
      "PROPOSAL_NOT_READY"
    );
  }
  if (!hold || hold.expiresAtUtc.getTime() <= nowUtc.getTime()) {
    throw new AppError(
      "Pooling capacity hold has expired or was released. Create a fresh plan.",
      410,
      "POOLING_HOLD_EXPIRED"
    );
  }
  if (
    !fareEstimate ||
    fareEstimate.quoteHash !== proposal.fareSummary.quoteHash ||
    !fareEstimate.conservationVerified
  ) {
    throw new AppError(
      "Immutable fare quote snapshot mismatch.",
      409,
      "QUOTE_SNAPSHOT_MISMATCH"
    );
  }

  const intentIds = proposal.participants.map((p) => p.intentId);
  const userIds = proposal.participants.map((p) => p.passengerUserId);
  const [intents, users, activeRides] = await Promise.all([
    PoolingIntentModel.find({ _id: { $in: intentIds } }),
    UserModel.find({ _id: { $in: userIds } }).select("_id status").lean(),
    RideParticipantModel.countDocuments({ passengerUserId: { $in: userIds }, active: true }),
  ]);

  if (activeRides > 0) {
    throw new AppError(
      "One or more participants already belong to an active ride.",
      409,
      "PARTICIPANT_ALREADY_IN_RIDE"
    );
  }

  if (users.length !== userIds.length || users.some((u) => u.status !== "active")) {
    throw new AppError(
      "One or more pooled participants no longer have an active account.",
      409,
      "PARTICIPANT_ACCOUNT_INACTIVE"
    );
  }

  const intentById = new Map(intents.map((i) => [String(i._id), i]));
  for (const p of proposal.participants) {
    const intent = intentById.get(String(p.intentId));
    if (
      !intent ||
      intent.state !== "committed" ||
      intent.intentVersion !== p.intentVersionAtQuote ||
      intent.expiresAtUtc.getTime() <= nowUtc.getTime()
    ) {
      throw new AppError(
        "Participant pooling intent expired or changed after consent.",
        409,
        "INTENT_CONVERSION_INVALID"
      );
    }
  }

  const participantDocs = proposal.participants.map((p) => {
    const intent = intentById.get(String(p.intentId))!;
    const granted =
      Boolean(input.confirmDispatchNow) &&
      String(p.passengerUserId) === String(callerUserId);
    return {
      passengerUserId: p.passengerUserId,
      intentId: p.intentId,
      intentVersionAtQuote: p.intentVersionAtQuote,
      sourceCommuteOccurrenceId: intent.sourceCommuteOccurrenceId ?? null,
      partySize: p.partySize,
      dropoffPoint: intent.destinationPoint,
      coarseDestinationLabel: p.coarseDestinationLabel,
      soloEstimatedPaise: p.soloEstimatedPaise,
      acceptedSharePaise: p.sharedEstimatedPaise ?? 0,
      dispatchConsentGranted: granted,
      dispatchConsentedAtUtc: granted ? nowUtc : null,
    };
  });

  const mappedStops = proposal.routeSummary.stops.map((st) => {
    const part =
      st.action === "drop_off" ? proposal.participants[st.intentRefIndex] ?? null : null;
    return {
      stopIndex: st.stopIndex,
      action: st.action,
      passengerUserId: part ? part.passengerUserId : null,
      displayLabel: st.displayLabel,
      distanceFromPrevMeters: st.distanceFromPrevMeters,
      onboardSeatsAfter: st.onboardSeatsAfter,
    };
  });

  const earliestDep = intents.reduce(
    (min, i) => (i.requestedDepartureUtc.getTime() < min.getTime() ? i.requestedDepartureUtc : min),
    intents[0].requestedDepartureUtc
  );
  const requestExpiry = new Date(
    Math.min(hold.expiresAtUtc.getTime(), nowUtc.getTime() + policy.requestTtlSeconds * 1000)
  );
  const requestCode = `RREQ-${proposal.dataMode === "REAL" ? "RL" : "SIM"}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;

  try {
    const reqDoc = await RideRequestModel.create({
      requestCode,
      dataMode: proposal.dataMode,
      requestType: "pooled",
      sourceProposalId: proposal._id,
      sourceProposalQuoteVersion: proposal.quoteVersion,
      sourcePoolHoldId: hold._id,
      initiatorUserId: callerUserId,
      corridorId: proposal.corridorId,
      pickupStationId: proposal.pickupStationId,
      pickupStationCode: proposal.pickupStationCode,
      pickupZoneId: proposal.pickupZoneId,
      pickupZoneCode: proposal.pickupZoneCode,
      pickupZoneReviewStatus: proposal.pickupZoneReviewStatus,
      pickupZoneOperationalStatus: proposal.pickupZoneOperationalStatus,
      isSimulatedZoneFallback: proposal.isSimulatedZoneFallback,
      requiredSeats: proposal.requiredSeats,
      vehicleCategory: (proposal.vehicleCategory as VehicleCategory) || "auto_rickshaw",
      accessibilityRequired: false,
      requestedDepartureUtc: earliestDep,
      simulationConsentGranted: true,
      fareSnapshot: {
        currency: "INR",
        totalEstimatedPaise: proposal.fareSummary.totalGroupPaise,
        farePolicyVersionTag: proposal.fareSummary.farePolicyVersionTag,
        quoteHash: proposal.fareSummary.quoteHash,
        provenance: proposal.fareSummary.provenance,
        isFictionalSimulationTariff: proposal.fareSummary.isFictionalSimulationTariff,
        routingProviderId: proposal.routeSummary.routingProviderId,
        routingProvenance: proposal.routeSummary.routingProvenance,
        routingDisclaimer: proposal.routeSummary.routingDisclaimer,
        totalDistanceMeters: proposal.routeSummary.totalDistanceMeters,
        totalDurationMinutes: proposal.routeSummary.totalDurationMinutes,
        itineraryStops: mappedStops,
      },
      participants: participantDocs,
      status: "awaiting_dispatch_consent",
      active: true,
      version: 1,
      expiresAtUtc: requestExpiry,
      idempotencyKey: input.idempotencyKey ?? null,
    });

    await appendRideEvent({
      eventKey: `rreq-pool-create-${reqDoc._id}`,
      rideRequestId: reqDoc._id,
      dataMode: reqDoc.dataMode,
      aggregateVersion: 1,
      eventType: "request.created",
      actorUserId: callerUserId,
      actorRole: "passenger",
      stationCode: reqDoc.pickupStationCode,
      zoneCode: reqDoc.pickupZoneCode,
      safeSummary: `Pooled proposal ${proposal.proposalCode} converted to ride handoff ${reqDoc.requestCode} awaiting per-party dispatch confirmation.`,
      metricsSnapshot: {
        partiesCount: participantDocs.length,
        seatsReserved: reqDoc.requiredSeats,
        routeDistanceMeters: reqDoc.fareSnapshot.totalDistanceMeters,
      },
      nowUtc,
    });

    for (const p of participantDocs) {
      if (String(p.passengerUserId) !== String(callerUserId)) {
        await createScopedNotification({
          userId: p.passengerUserId,
          dataMode: reqDoc.dataMode,
          category: "ride",
          title: "Confirm Shared Ride Dispatch",
          body: `Your shared plan at ${reqDoc.pickupStationCode} is ready to search for an eligible driver. Open Micro-Pooling / Rides to confirm your dispatch consent.`,
          deepLink: "/passenger/rides",
          rideRequestId: reqDoc._id,
          nowUtc,
        });
      }
    }

    emitRideScopedUpdate({
      recipientUserIds: participantDocs.map((p) => p.passengerUserId),
      eventName: "ride.request.updated",
      rideRequestId: reqDoc._id,
      status: reqDoc.status,
      aggregateVersion: reqDoc.version,
      dataMode: reqDoc.dataMode,
      nowUtc,
    });

    const payload = {
      rideRequest: sanitizeRideRequestForParticipant(reqDoc, String(callerUserId)),
      alreadyConverted: false,
      idempotentReplay: false,
    };
    await saveRideIdempotency({
      actorUserId: callerUserId,
      operation: `convert_proposal:${input.proposalId}`,
      idempotencyKey: input.idempotencyKey,
      fingerprint: idem.fingerprint,
      statusCode: 201,
      body: JSON.parse(JSON.stringify(payload)),
    });
    return payload;
  } catch (err: unknown) {
    if ((err as { code?: number })?.code === 11000) {
      const winner = await RideRequestModel.findOne({ sourceProposalId: input.proposalId });
      if (winner) {
        return {
          rideRequest: sanitizeRideRequestForParticipant(winner, String(callerUserId)),
          alreadyConverted: true,
          idempotentReplay: false,
        };
      }
    }
    throw err;
  }
}

export async function confirmRideRequestDispatch(
  userId: string | mongoose.Types.ObjectId,
  requestId: string,
  idempotencyKey?: string,
  nowUtc: Date = new Date()
) {
  await reconcileExpiredRidesAndOffers(nowUtc);
  if (!mongoose.Types.ObjectId.isValid(requestId)) {
    throw new AppError("Invalid ride request identifier.", 400, "INVALID_ID");
  }

  const idem = await checkRideIdempotency({
    actorUserId: userId,
    operation: `confirm_ride_request:${requestId}`,
    idempotencyKey,
    payload: { confirm: true },
  });
  if (idem.hit) {
    return { ...idem.body, idempotentReplay: true };
  }

  const gate = await evaluateRealRideGate();
  const reqDoc = await RideRequestModel.findById(requestId);
  if (!reqDoc) {
    throw new AppError("Ride request not found.", 404, "REQUEST_NOT_FOUND");
  }
  if (reqDoc.dataMode !== gate.effectiveMode) {
    throw new AppError("Operational mode mismatch.", 409, "CROSS_MODE_MISMATCH");
  }

  const pIdx = reqDoc.participants.findIndex(
    (p) => String(p.passengerUserId) === String(userId)
  );
  if (pIdx === -1) {
    throw new AppError("You are not a participant on this request.", 403, "FORBIDDEN_REQUEST");
  }
  if (!reqDoc.active || reqDoc.expiresAtUtc.getTime() <= nowUtc.getTime()) {
    throw new AppError("Ride request is no longer active.", 409, "REQUEST_INACTIVE");
  }

  // Mark this party's dispatch consent atomically
  const updated = await RideRequestModel.findOneAndUpdate(
    {
      _id: reqDoc._id,
      active: true,
      "participants.passengerUserId": userId,
    },
    {
      $set: {
        [`participants.${pIdx}.dispatchConsentGranted`]: true,
        [`participants.${pIdx}.dispatchConsentedAtUtc`]: nowUtc,
      },
      $inc: { version: 1 },
    },
    { new: true }
  );

  if (!updated) {
    throw new AppError("Unable to confirm dispatch concurrently.", 409, "VERSION_CONFLICT");
  }

  await appendRideEvent({
    rideRequestId: updated._id,
    partyUserId: new mongoose.Types.ObjectId(String(userId)),
    dataMode: updated.dataMode,
    aggregateVersion: updated.version,
    eventType: "request.confirmed",
    actorUserId: userId,
    actorRole: "passenger",
    stationCode: updated.pickupStationCode,
    zoneCode: updated.pickupZoneCode,
    safeSummary: `Participant confirmed dispatch consent on ${updated.requestCode}.`,
    nowUtc,
  });

  const allConsented = updated.participants.every((p) => p.dispatchConsentGranted);
  let dispatchResult: Awaited<ReturnType<typeof dispatchNextOfferForRequest>> | null = null;
  if (allConsented && updated.status === "awaiting_dispatch_consent") {
    const searching = await RideRequestModel.findOneAndUpdate(
      {
        _id: updated._id,
        active: true,
        status: "awaiting_dispatch_consent",
      },
      { $set: { status: "searching" }, $inc: { version: 1 } },
      { new: true }
    );
    if (searching) {
      await appendRideEvent({
        eventKey: `rreq-search-${searching._id}`,
        rideRequestId: searching._id,
        dataMode: searching.dataMode,
        aggregateVersion: searching.version,
        eventType: "request.search_started",
        actorRole: "system",
        stationCode: searching.pickupStationCode,
        zoneCode: searching.pickupZoneCode,
        safeSummary: `All parties consented on ${searching.requestCode}; driver selection started.`,
        nowUtc,
      });
      dispatchResult = await dispatchNextOfferForRequest(searching._id, nowUtc);
    }
  }

  const latest = (await RideRequestModel.findById(updated._id)) as IRideRequest;
  emitRideScopedUpdate({
    recipientUserIds: latest.participants.map((p) => p.passengerUserId),
    eventName: "ride.request.updated",
    rideRequestId: latest._id,
    status: latest.status,
    aggregateVersion: latest.version,
    dataMode: latest.dataMode,
    nowUtc,
  });

  const body = {
    rideRequest: sanitizeRideRequestForParticipant(latest, String(userId)),
    allConsented,
    offerDispatched: Boolean(dispatchResult?.issued),
    idempotentReplay: false,
  };
  await saveRideIdempotency({
    actorUserId: userId,
    operation: `confirm_ride_request:${requestId}`,
    idempotencyKey,
    fingerprint: idem.fingerprint,
    statusCode: 200,
    body: JSON.parse(JSON.stringify(body)),
  });
  return body;
}

export async function cancelRideRequestByPassenger(
  userId: string | mongoose.Types.ObjectId,
  requestId: string,
  reason = "Cancelled by passenger prior to driver assignment.",
  nowUtc: Date = new Date()
) {
  if (!mongoose.Types.ObjectId.isValid(requestId)) {
    throw new AppError("Invalid ride request identifier.", 400, "INVALID_ID");
  }
  const reqDoc = await RideRequestModel.findById(requestId);
  if (!reqDoc) {
    throw new AppError("Ride request not found.", 404, "REQUEST_NOT_FOUND");
  }
  const isParticipant = reqDoc.participants.some(
    (p) => String(p.passengerUserId) === String(userId)
  );
  if (!isParticipant) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_REQUEST");
  }
  if (!reqDoc.active || reqDoc.status === "assigned") {
    throw new AppError(
      "Cannot cancel ride request once a driver has been assigned; cancel the active ride instead.",
      409,
      "REQUEST_ALREADY_ASSIGNED_OR_CLOSED"
    );
  }

  const cancelled = await RideRequestModel.findOneAndUpdate(
    { _id: reqDoc._id, active: true, status: { $ne: "assigned" } },
    {
      $set: {
        status: "cancelled",
        active: false,
        closedReason: reason,
      },
      $inc: { version: 1 },
    },
    { new: true }
  );
  if (!cancelled) {
    throw new AppError("Request state changed concurrently.", 409, "VERSION_CONFLICT");
  }

  await DriverOfferModel.updateMany(
    { rideRequestId: cancelled._id, active: true },
    {
      $set: {
        status: "cancelled",
        active: false,
        respondedAtUtc: nowUtc,
        declineReason: "Passenger cancelled request.",
      },
    }
  );
  await releaseAssociatedPoolHold({
    sourcePoolHoldId: cancelled.sourcePoolHoldId,
    sourceProposalId: cancelled.sourceProposalId,
    reason,
    closeProposalAs: "cancelled",
    nowUtc,
  });
  await syncCommuteOccurrencesForRideRequest({
    rideRequestId: cancelled._id as mongoose.Types.ObjectId,
    outcome: "cancelled",
    reason,
    nowUtc,
  });
  await appendRideEvent({
    rideRequestId: cancelled._id,
    dataMode: cancelled.dataMode,
    aggregateVersion: cancelled.version,
    eventType: "request.cancelled",
    actorUserId: userId,
    actorRole: "passenger",
    stationCode: cancelled.pickupStationCode,
    zoneCode: cancelled.pickupZoneCode,
    reasonCode: "PASSENGER_CANCELLED",
    safeSummary: `Request ${cancelled.requestCode} cancelled cleanly by passenger.`,
    nowUtc,
  });
  emitRideScopedUpdate({
    recipientUserIds: cancelled.participants.map((p) => p.passengerUserId),
    eventName: "ride.request.updated",
    rideRequestId: cancelled._id,
    status: "cancelled",
    aggregateVersion: cancelled.version,
    dataMode: cancelled.dataMode,
    nowUtc,
  });
  return sanitizeRideRequestForParticipant(cancelled, String(userId));
}

export async function getMyRideRequests(
  userId: string | mongoose.Types.ObjectId,
  nowUtc: Date = new Date()
) {
  await reconcileExpiredRidesAndOffers(nowUtc);
  const requests = await RideRequestModel.find({
    "participants.passengerUserId": userId,
  })
    .sort({ createdAt: -1 })
    .limit(15)
    .lean();
  return requests.map((r) => sanitizeRideRequestForParticipant(r, String(userId)));
}

export async function getRideRequestByIdForParticipant(
  userId: string | mongoose.Types.ObjectId,
  requestId: string,
  nowUtc: Date = new Date()
) {
  await reconcileExpiredRidesAndOffers(nowUtc);
  if (!mongoose.Types.ObjectId.isValid(requestId)) {
    throw new AppError("Invalid ride request ID.", 400, "INVALID_ID");
  }
  const reqDoc = await RideRequestModel.findById(requestId).lean();
  if (!reqDoc) {
    throw new AppError("Ride request not found.", 404, "REQUEST_NOT_FOUND");
  }
  const isPart = reqDoc.participants.some(
    (p) => String(p.passengerUserId) === String(userId)
  );
  if (!isPart) {
    throw new AppError("Forbidden.", 403, "FORBIDDEN_REQUEST");
  }
  return sanitizeRideRequestForParticipant(reqDoc, String(userId));
}
