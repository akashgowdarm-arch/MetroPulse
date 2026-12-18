import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import * as rideComms from "./rideCommsTelemetry.service.js";
import * as rideCoord from "./rideCoordination.service.js";
import { reconcileExpiredRidesAndOffers } from "./rideHelpers.js";
import { updateAdminRidePolicy } from "./ridePolicy.service.js";
import * as rideReqs from "./rideRequests.service.js";

const createIndividualRequestSchema = z
  .object({
    pickupStationCode: z.string().trim().min(2).max(16),
    pickupZoneCode: z.string().trim().min(2).max(32),
    destinationLat: z.coerce.number().min(-90).max(90),
    destinationLng: z.coerce.number().min(-180).max(180),
    destinationDisplayArea: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .transform(sanitizePlainText),
    partySize: z.coerce.number().int().min(1).max(3),
    requestedDepartureUtc: z.string().datetime({ offset: true }),
    vehicleCategory: z
      .enum(["auto_rickshaw", "electric_auto", "shared_shuttle"])
      .optional(),
    accessibilityRequired: z.boolean().optional(),
    simulationConsentGranted: z.boolean(),
    idempotencyKey: z.string().trim().min(4).max(100).optional(),
  })
  .strict();

const convertPoolingSchema = z
  .object({
    proposalId: z.string().trim().min(8).max(64),
    quoteVersion: z.coerce.number().int().min(1).max(20),
    confirmDispatchNow: z.boolean().optional(),
    idempotencyKey: z.string().trim().min(4).max(100).optional(),
  })
  .strict();

const idempotencyBodySchema = z
  .object({
    idempotencyKey: z.string().trim().min(4).max(100).optional(),
  })
  .strict();

const expectedVersionSchema = z
  .object({
    expectedVersion: z.coerce.number().int().min(1).max(1000).optional(),
  })
  .strict();

const reasonSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(3)
      .max(240)
      .transform(sanitizePlainText)
      .optional(),
  })
  .strict();

const verifyBoardSchema = z
  .object({
    participantId: z.string().trim().min(8).max(64),
    pickupCode: z.string().trim().regex(/^\d{6}$/),
  })
  .strict();

const noShowSchema = z
  .object({
    participantId: z.string().trim().min(8).max(64),
    reason: z.string().trim().min(3).max(200).transform(sanitizePlainText),
  })
  .strict();

const dropOffSchema = z
  .object({
    participantId: z.string().trim().min(8).max(64),
  })
  .strict();

const rideLocationSchema = z
  .object({
    stationCode: z.string().trim().min(2).max(16).optional(),
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
  })
  .strict();

const chatSendSchema = z
  .object({
    body: z.string().trim().min(1).max(500).transform(sanitizePlainText),
    messageType: z.enum(["text", "preset"]).optional(),
    passengerPartyUserId: z.string().trim().min(8).max(64).optional(),
    clientMessageId: z.string().trim().min(4).max(80).optional(),
  })
  .strict();

const adminFlagSchema = z
  .object({
    reason: z.string().trim().min(5).max(300).transform(sanitizePlainText),
    markInterrupted: z.boolean().optional(),
  })
  .strict();

const adminPolicySchema = z
  .object({
    allowRealOperationalRides: z.boolean().optional(),
    commercialDispatchAuthorized: z.boolean().optional(),
    securityBlockersCleared: z.boolean().optional(),
    requestTtlSeconds: z.coerce.number().int().min(60).max(3600).optional(),
    offerTtlSeconds: z.coerce.number().int().min(15).max(300).optional(),
    pickupCodeTtlSeconds: z.coerce.number().int().min(120).max(3600).optional(),
    maxOfferRounds: z.coerce.number().int().min(1).max(8).optional(),
    reason: z.string().trim().min(5).max(300).transform(sanitizePlainText),
  })
  .strict();

export async function getDataStatus(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    res.status(200).json(await rideComms.getRideDataStatus());
  } catch (err) {
    next(err);
  }
}

export async function getPhase9Contract(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    res.status(200).json(await rideComms.getPhase9HandoffContract());
  } catch (err) {
    next(err);
  }
}

export async function createRequest(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = createIndividualRequestSchema.parse(req.body);
    const result = await rideReqs.createIndividualRideRequest(req.authUser!._id, input);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

const stationBookingSchema = z.object({
  pickupStationCode: z.string().trim().min(2).max(16),
  idempotencyKey: z.string().trim().min(4).max(100),
}).strict();

export async function bookStationAuto(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    res.status(201).json(await rideReqs.bookStationAuto(req.authUser!._id, stationBookingSchema.parse(req.body)));
  } catch (err) {
    next(err);
  }
}

export async function convertFromPooling(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = convertPoolingSchema.parse(req.body);
    const result = await rideReqs.convertPoolingProposalToRideRequest(req.authUser!._id, input);
    res.status(result.alreadyConverted ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function listMyRequests(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const requests = await rideReqs.getMyRideRequests(req.authUser!._id);
    res.status(200).json({ requests });
  } catch (err) {
    next(err);
  }
}

export async function getRequestById(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rideRequest = await rideReqs.getRideRequestByIdForParticipant(
      req.authUser!._id,
      String(req.params.id)
    );
    res.status(200).json({ rideRequest });
  } catch (err) {
    next(err);
  }
}

export async function confirmRequest(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = idempotencyBodySchema.parse(req.body ?? {});
    const result = await rideReqs.confirmRideRequestDispatch(
      req.authUser!._id,
      String(req.params.id),
      body.idempotencyKey
    );
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function cancelRequest(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = reasonSchema.parse(req.body ?? {});
    const rideRequest = await rideReqs.cancelRideRequestByPassenger(
      req.authUser!._id,
      String(req.params.id),
      body.reason
    );
    res.status(200).json({ rideRequest });
  } catch (err) {
    next(err);
  }
}

export async function listMyRides(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rides = await rideCoord.listMyRides(req.authUser!._id, req.authUser!.role);
    res.status(200).json({ rides });
  } catch (err) {
    next(err);
  }
}

export async function getRideById(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const ride = await rideCoord.getRideSnapshotForActor(
      String(req.params.id),
      String(req.authUser!._id),
      req.authUser!.role
    );
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function getRideEvents(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const afterSeq = Number(req.query.afterSequence ?? 0) || 0;
    const events = await rideCoord.getRideEventsForActor(
      String(req.params.id),
      String(req.authUser!._id),
      req.authUser!.role,
      afterSeq
    );
    res.status(200).json({ events });
  } catch (err) {
    next(err);
  }
}

export async function getDriverOffers(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const offers = await rideCoord.listDriverPendingOffers(req.authUser!._id);
    res.status(200).json({ offers });
  } catch (err) {
    next(err);
  }
}

export async function acceptDriverOffer(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = idempotencyBodySchema.parse(req.body ?? {});
    const result = await rideCoord.acceptDriverOffer(
      req.authUser!._id,
      String(req.params.id),
      body.idempotencyKey
    );
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function declineDriverOffer(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = reasonSchema.parse(req.body ?? {});
    const result = await rideCoord.declineDriverOffer(
      req.authUser!._id,
      String(req.params.id),
      body.reason
    );
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getDriverActiveRide(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const ride = await rideCoord.getDriverActiveRide(req.authUser!._id);
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function markEnRoute(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = expectedVersionSchema.parse(req.body ?? {});
    const ride = await rideCoord.advanceRideStatusByDriver({
      rideId: String(req.params.id),
      driverUserId: req.authUser!._id,
      targetStatus: "driver_en_route",
      expectedVersion: body.expectedVersion,
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function markArrived(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = expectedVersionSchema.parse(req.body ?? {});
    const ride = await rideCoord.advanceRideStatusByDriver({
      rideId: String(req.params.id),
      driverUserId: req.authUser!._id,
      targetStatus: "driver_arrived",
      expectedVersion: body.expectedVersion,
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function startBoarding(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = expectedVersionSchema.parse(req.body ?? {});
    const ride = await rideCoord.advanceRideStatusByDriver({
      rideId: String(req.params.id),
      driverUserId: req.authUser!._id,
      targetStatus: "boarding",
      expectedVersion: body.expectedVersion,
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function issuePickupConfirmation(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const issued = await rideCoord.requestParticipantPickupCode(
      req.authUser!._id,
      String(req.params.id)
    );
    res.status(200).json(issued);
  } catch (err) {
    next(err);
  }
}

export async function boardParticipant(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = verifyBoardSchema.parse(req.body);
    const ride = await rideCoord.verifyBoardingForParticipant({
      rideId: String(req.params.id),
      driverUserId: req.authUser!._id,
      participantId: input.participantId,
      pickupCode: input.pickupCode,
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function markNoShow(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = noShowSchema.parse(req.body);
    const ride = await rideCoord.markParticipantNoShow({
      rideId: String(req.params.id),
      driverUserId: req.authUser!._id,
      participantId: input.participantId,
      reason: input.reason,
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function startTrip(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = expectedVersionSchema.parse(req.body ?? {});
    const ride = await rideCoord.startRideTrip({
      rideId: String(req.params.id),
      driverUserId: req.authUser!._id,
      expectedVersion: body.expectedVersion,
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function dropOffParticipant(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = dropOffSchema.parse(req.body);
    const ride = await rideCoord.dropOffRideParticipant({
      rideId: String(req.params.id),
      driverUserId: req.authUser!._id,
      participantId: input.participantId,
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function completeRide(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = expectedVersionSchema.parse(req.body ?? {});
    const ride = await rideCoord.completeRideByDriver({
      rideId: String(req.params.id),
      driverUserId: req.authUser!._id,
      expectedVersion: body.expectedVersion,
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function cancelRide(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = reasonSchema.parse(req.body ?? {});
    const ride = await rideCoord.cancelRideBeforeBoarding({
      rideId: String(req.params.id),
      actorUserId: req.authUser!._id,
      actorRole: req.authUser!.role === "driver" ? "driver" : "passenger",
      reason: body.reason ?? "Cancelled prior to boarding.",
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function interruptRide(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const body = reasonSchema.parse(req.body ?? {});
    const ride = await rideCoord.reportRideInterruption({
      rideId: String(req.params.id),
      actorUserId: req.authUser!._id,
      actorRole: req.authUser!.role === "driver" ? "driver" : "passenger",
      reason: body.reason ?? "Ride interruption reported by participant.",
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function updateRideLocation(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = rideLocationSchema.parse(req.body ?? {});
    const ride = await rideCoord.updateActiveRideLocationProgress({
      rideId: String(req.params.id),
      driverUserId: req.authUser!._id,
      stationCode: input.stationCode,
      lat: input.lat,
      lng: input.lng,
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}

export async function listChatMessages(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await rideComms.listRideChatMessages({
      rideId: String(req.params.id),
      viewerUserId: String(req.authUser!._id),
      viewerRole: req.authUser!.role,
      passengerPartyUserId:
        typeof req.query.passengerPartyUserId === "string"
          ? req.query.passengerPartyUserId
          : undefined,
      beforeUtc: typeof req.query.beforeUtc === "string" ? req.query.beforeUtc : undefined,
      limit: Number(req.query.limit ?? 30) || 30,
    });
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
}

export async function sendChatMessage(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = chatSendSchema.parse(req.body);
    const result = await rideComms.sendRideChatMessage({
      rideId: String(req.params.id),
      senderUserId: String(req.authUser!._id),
      senderRole: req.authUser!.role === "driver" ? "driver" : "passenger",
      body: input.body,
      messageType: input.messageType,
      passengerPartyUserId: input.passengerPartyUserId,
      clientMessageId: input.clientMessageId,
    });
    res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function listMyNotifications(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const unreadOnly = req.query.unreadOnly === "true";
    res.status(200).json(
      await rideComms.listMyNotifications(String(req.authUser!._id), unreadOnly)
    );
  } catch (err) {
    next(err);
  }
}

export async function markNotificationRead(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const notification = await rideComms.markNotificationRead(
      String(req.authUser!._id),
      String(req.params.id)
    );
    res.status(200).json({ notification });
  } catch (err) {
    next(err);
  }
}

export async function markAllNotificationsRead(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    res.status(200).json(await rideComms.markAllNotificationsRead(String(req.authUser!._id)));
  } catch (err) {
    next(err);
  }
}

export async function getOperatorRidesOverview(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    res.status(200).json(
      await rideComms.getOperatorRidesOverview(String(req.params.id))
    );
  } catch (err) {
    next(err);
  }
}

export async function getAdminRidesDiagnostics(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    res.status(200).json(await rideComms.getAdminRidesDiagnostics());
  } catch (err) {
    next(err);
  }
}

export async function adminReconcileRides(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    res.status(200).json({ reconciled: await reconcileExpiredRidesAndOffers() });
  } catch (err) {
    next(err);
  }
}

export async function adminUpdateRidePolicy(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = adminPolicySchema.parse(req.body);
    res.status(200).json(
      await updateAdminRidePolicy(req.authUser!._id, input, req.correlationId)
    );
  } catch (err) {
    next(err);
  }
}

export async function adminCancelRequest(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = adminFlagSchema.parse(req.body);
    const rideRequest = await rideComms.adminCancelUnboardedRequest({
      requestId: String(req.params.id),
      adminUserId: String(req.authUser!._id),
      reason: input.reason,
      correlationId: req.correlationId,
    });
    res.status(200).json({ rideRequest });
  } catch (err) {
    next(err);
  }
}

export async function adminExpireOffer(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = adminFlagSchema.parse(req.body);
    const offer = await rideComms.adminExpireStaleOffer({
      offerId: String(req.params.id),
      adminUserId: String(req.authUser!._id),
      reason: input.reason,
      correlationId: req.correlationId,
    });
    res.status(200).json({ offer });
  } catch (err) {
    next(err);
  }
}

export async function adminFlagRide(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = adminFlagSchema.parse(req.body);
    const ride = await rideComms.adminFlagRideForSupport({
      rideId: String(req.params.id),
      adminUserId: String(req.authUser!._id),
      reason: input.reason,
      markInterrupted: input.markInterrupted,
      correlationId: req.correlationId,
    });
    res.status(200).json({ ride });
  } catch (err) {
    next(err);
  }
}
