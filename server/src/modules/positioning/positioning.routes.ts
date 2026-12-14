import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
} from "../../middleware/auth.js";
import { verifyCsrfProtection } from "../../middleware/csrf.js";
import * as positioningController from "./positioning.controller.js";

export const positioningRouter = Router();

positioningRouter.get("/phase7-contract", positioningController.getPhase7Contract);

positioningRouter.use(requireAuth, requireActiveAccount);

// Station & corridor aggregate supply snapshots (passenger-safe: zero driver coordinates or driver IDs)
positioningRouter.get(
  "/corridors/:corridorId/supply",
  positioningController.getCorridorSupply
);
positioningRouter.get(
  "/stations/:stationId/supply",
  positioningController.getStationSupply
);

// Driver positioning lifecycle endpoints
positioningRouter.get(
  "/me/status",
  requireRole("driver"),
  positioningController.getMyPositioningStatus
);
positioningRouter.get(
  "/me/recommendations",
  requireRole("driver"),
  positioningController.getOrRefreshMyRecommendations
);
positioningRouter.post(
  "/me/recommendations/refresh",
  verifyCsrfProtection,
  requireRole("driver"),
  positioningController.getOrRefreshMyRecommendations
);
positioningRouter.post(
  "/me/recommendations/:id/accept",
  verifyCsrfProtection,
  requireRole("driver"),
  positioningController.acceptMyRecommendation
);
positioningRouter.post(
  "/me/recommendations/:id/decline",
  verifyCsrfProtection,
  requireRole("driver"),
  positioningController.declineMyRecommendation
);
positioningRouter.post(
  "/me/recommendations/:id/cancel",
  verifyCsrfProtection,
  requireRole("driver"),
  positioningController.cancelMyPositioning
);
positioningRouter.post(
  "/me/commitments/:id/cancel",
  verifyCsrfProtection,
  requireRole("driver"),
  positioningController.cancelMyPositioning
);
positioningRouter.post(
  "/me/commitments/:id/arrival",
  verifyCsrfProtection,
  requireRole("driver"),
  positioningController.reportMyArrival
);
positioningRouter.get(
  "/me/history",
  requireRole("driver"),
  positioningController.getMyPositioningHistory
);
