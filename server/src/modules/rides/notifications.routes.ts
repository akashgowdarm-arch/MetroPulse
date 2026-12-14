import { Router } from "express";
import { requireActiveAccount, requireAuth } from "../../middleware/auth.js";
import { verifyCsrfProtection } from "../../middleware/csrf.js";
import * as rideController from "./ride.controller.js";

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth, requireActiveAccount);

notificationsRouter.get("/", rideController.listMyNotifications);
notificationsRouter.patch(
  "/:id/read",
  verifyCsrfProtection,
  rideController.markNotificationRead
);
notificationsRouter.post(
  "/read-all",
  verifyCsrfProtection,
  rideController.markAllNotificationsRead
);
