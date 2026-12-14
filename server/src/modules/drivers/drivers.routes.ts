import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
  requireVerifiedDriver,
} from "../../middleware/auth.js";
import * as driversController from "./drivers.controller.js";
import * as positioningController from "../positioning/positioning.controller.js";
import * as poolingController from "../pooling/pooling.controller.js";
import * as rideController from "../rides/ride.controller.js";
import * as commuteController from "../commutes/commute.controller.js";
import * as disruptionController from "../disruptions/disruption.controller.js";
import * as analyticsController from "../analytics/analytics.controller.js";
import { verifyCsrfProtection } from "../../middleware/csrf.js";

export const driversRouter = Router();

driversRouter.use(requireAuth, requireActiveAccount, requireRole("driver"));

driversRouter.get("/me", driversController.getMyDriverProfile);
driversRouter.patch("/me", driversController.updateMyDriverProfile);
driversRouter.post("/me/verification", driversController.submitDriverVerification);
driversRouter.get("/me/verification", driversController.getMyDriverVerificationStatus);
driversRouter.get(
  "/me/operational-readiness",
  requireVerifiedDriver,
  driversController.getOperationalReadiness
);
driversRouter.get("/me/availability", positioningController.getMyAvailability);
driversRouter.patch(
  "/me/availability",
  verifyCsrfProtection,
  positioningController.updateMyAvailability
);
driversRouter.post(
  "/me/availability/heartbeat",
  verifyCsrfProtection,
  positioningController.postAvailabilityHeartbeat
);
driversRouter.post(
  "/me/location",
  verifyCsrfProtection,
  positioningController.upsertMyLocation
);
driversRouter.delete(
  "/me/location",
  verifyCsrfProtection,
  positioningController.deleteMyLocation
);
driversRouter.get(
  "/me/pooling-context",
  requireVerifiedDriver,
  poolingController.getDriverPoolingContext
);
driversRouter.get(
  "/me/ride-offers",
  requireVerifiedDriver,
  rideController.getDriverOffers
);
driversRouter.post(
  "/me/ride-offers/:id/accept",
  verifyCsrfProtection,
  requireVerifiedDriver,
  rideController.acceptDriverOffer
);
driversRouter.post(
  "/me/ride-offers/:id/decline",
  verifyCsrfProtection,
  requireVerifiedDriver,
  rideController.declineDriverOffer
);
driversRouter.get(
  "/me/active-ride",
  requireVerifiedDriver,
  rideController.getDriverActiveRide
);
driversRouter.get(
  "/me/commute-demand",
  requireVerifiedDriver,
  commuteController.getDriverUpcomingCommuteContext
);
driversRouter.get(
  "/me/disruption-advisories",
  requireVerifiedDriver,
  disruptionController.getDriverAdvisories
);
driversRouter.get("/me/analytics/summary", analyticsController.getDriverSummary);
driversRouter.get("/me/analytics/trends", analyticsController.getDriverTrends);
driversRouter.get("/me/analytics/rides", analyticsController.getDriverRides);
driversRouter.get("/me/analytics/positioning", analyticsController.getDriverPositioning);
driversRouter.get("/me/analytics/fare-activity", analyticsController.getDriverFareActivity);
driversRouter.get("/me/analytics/export", analyticsController.exportDriverCsv);
