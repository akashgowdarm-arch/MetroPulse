import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
} from "../../middleware/auth.js";
import * as forecastController from "./forecast.controller.js";

export const forecastRouter = Router();

forecastRouter.get("/status", forecastController.getForecastStatus);
forecastRouter.get("/phase6-handoff", forecastController.getPhase6Handoff);
forecastRouter.get(
  "/corridors/:corridorId",
  forecastController.getCorridorForecast
);
forecastRouter.get(
  "/stations/:stationId/history",
  requireAuth,
  requireActiveAccount,
  requireRole("driver", "operator", "admin"),
  forecastController.requireVerifiedDriverOrOperatorOrAdmin,
  forecastController.getStationForecastHistory
);
forecastRouter.get("/stations/:stationId", forecastController.getStationForecast);
