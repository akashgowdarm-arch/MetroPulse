import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
} from "../../middleware/auth.js";
import * as forecastController from "../forecast/forecast.controller.js";

export const adminForecastRouter = Router();

adminForecastRouter.use(requireAuth, requireActiveAccount, requireRole("admin"));

adminForecastRouter.get("/models", forecastController.getAdminForecastModels);
adminForecastRouter.post(
  "/models/sync",
  forecastController.postAdminSyncForecastModels
);
adminForecastRouter.post(
  "/models/activate",
  forecastController.postAdminActivateForecastModel
);
adminForecastRouter.get(
  "/data-quality",
  forecastController.getAdminForecastDataQuality
);
