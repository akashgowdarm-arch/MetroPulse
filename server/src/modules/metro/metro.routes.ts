import { Router } from "express";
import * as metroController from "./metro.controller.js";
import * as disruptionController from "../disruptions/disruption.controller.js";

export const metroRouter = Router();

// Static routes MUST be registered before dynamic :id routes
metroRouter.get("/stations/nearby", metroController.getNearbyStations);
metroRouter.get("/pickup-zones/nearby", metroController.getNearbyPickupZones);
metroRouter.get("/data-status", metroController.getMetroDataStatus);
metroRouter.get("/disruptions", disruptionController.getPublicOverview);
metroRouter.get("/phase5-contract", metroController.getPhase5Contract);

metroRouter.get("/stations", metroController.listStations);
metroRouter.get("/stations/:id/arrivals", metroController.getStationArrivals);
metroRouter.get("/stations/:id/service-status", disruptionController.getStationStatus);
metroRouter.get("/stations/:id/pickup-zones", metroController.getStationPickupZones);
metroRouter.get("/stations/:id", metroController.getStationDetail);
