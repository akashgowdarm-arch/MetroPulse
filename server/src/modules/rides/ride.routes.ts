import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
  requireVerifiedDriver,
} from "../../middleware/auth.js";
import { verifyCsrfProtection } from "../../middleware/csrf.js";
import * as rideController from "./ride.controller.js";
import * as safetyController from "../safety/safety.controller.js";
import { applyNoStoreSafetyHeaders } from "../safety/safety.routes.js";

export const ridesRouter = Router();

ridesRouter.get("/data-status", rideController.getDataStatus);
ridesRouter.get("/phase9-contract", rideController.getPhase9Contract);

ridesRouter.use(requireAuth, requireActiveAccount);

// Passenger Ride Request & Handoff Endpoints
ridesRouter.post(
  "/requests",
  verifyCsrfProtection,
  requireRole("passenger"),
  rideController.createRequest
);
ridesRouter.post(
  "/requests/station-auto",
  verifyCsrfProtection,
  requireRole("passenger"),
  rideController.bookStationAuto
);
ridesRouter.post(
  "/requests/from-pooling",
  verifyCsrfProtection,
  requireRole("passenger"),
  rideController.convertFromPooling
);
ridesRouter.get(
  "/requests/me",
  requireRole("passenger"),
  rideController.listMyRequests
);
ridesRouter.get(
  "/requests/:id",
  requireRole("passenger"),
  rideController.getRequestById
);
ridesRouter.post(
  "/requests/:id/confirm",
  verifyCsrfProtection,
  requireRole("passenger"),
  rideController.confirmRequest
);
ridesRouter.post(
  "/requests/:id/cancel",
  verifyCsrfProtection,
  requireRole("passenger"),
  rideController.cancelRequest
);

// Active & Historical Rides
ridesRouter.get("/me", rideController.listMyRides);
ridesRouter.get("/:id", rideController.getRideById);
ridesRouter.get("/:id/events", rideController.getRideEvents);

// Driver progression commands (verified driver + CSRF)
ridesRouter.post(
  "/:id/en-route",
  verifyCsrfProtection,
  requireRole("driver"),
  requireVerifiedDriver,
  rideController.markEnRoute
);
ridesRouter.post(
  "/:id/arrive",
  verifyCsrfProtection,
  requireRole("driver"),
  requireVerifiedDriver,
  rideController.markArrived
);
ridesRouter.post(
  "/:id/boarding-start",
  verifyCsrfProtection,
  requireRole("driver"),
  requireVerifiedDriver,
  rideController.startBoarding
);
ridesRouter.post(
  "/:id/board",
  verifyCsrfProtection,
  requireRole("driver"),
  requireVerifiedDriver,
  rideController.boardParticipant
);
ridesRouter.post(
  "/:id/no-show",
  verifyCsrfProtection,
  requireRole("driver"),
  requireVerifiedDriver,
  rideController.markNoShow
);
ridesRouter.post(
  "/:id/start",
  verifyCsrfProtection,
  requireRole("driver"),
  requireVerifiedDriver,
  rideController.startTrip
);
ridesRouter.post(
  "/:id/drop-off",
  verifyCsrfProtection,
  requireRole("driver"),
  requireVerifiedDriver,
  rideController.dropOffParticipant
);
ridesRouter.post(
  "/:id/complete",
  verifyCsrfProtection,
  requireRole("driver"),
  requireVerifiedDriver,
  rideController.completeRide
);
ridesRouter.post(
  "/:id/location",
  verifyCsrfProtection,
  requireRole("driver"),
  requireVerifiedDriver,
  rideController.updateRideLocation
);

// Passenger owner-only pickup boarding code issuance
ridesRouter.post(
  "/:id/pickup-confirmation",
  verifyCsrfProtection,
  requireRole("passenger"),
  rideController.issuePickupConfirmation
);

// Shared passenger / driver cancellation & interruption
ridesRouter.post(
  "/:id/cancel",
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  rideController.cancelRide
);
ridesRouter.post(
  "/:id/interrupt",
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  rideController.interruptRide
);

// Scoped private ride chat threads
ridesRouter.get(
  "/:id/messages",
  requireRole("passenger", "driver"),
  rideController.listChatMessages
);
ridesRouter.post(
  "/:id/messages",
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  rideController.sendChatMessage
);

// Ride-scoped Safety Trip Share Grants
ridesRouter.post(
  "/:id/shares",
  applyNoStoreSafetyHeaders,
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  safetyController.createRideShare
);
ridesRouter.get(
  "/:id/shares",
  applyNoStoreSafetyHeaders,
  requireRole("passenger", "driver"),
  safetyController.listRideShares
);
