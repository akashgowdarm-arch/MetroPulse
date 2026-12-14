import { Router } from "express";
import * as metroController from "../metro/metro.controller.js";

export const geoRouter = Router();

geoRouter.get("/corridors/:id", metroController.getCorridorGeo);
geoRouter.get("/stations/bbox", metroController.getStationsBoundingBox);
geoRouter.get("/stations/nearby", metroController.getNearbyStations);
geoRouter.get("/pickup-zones/nearby", metroController.getNearbyPickupZones);
