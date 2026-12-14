import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
} from "../../middleware/auth.js";
import * as adminMetroController from "./adminMetro.controller.js";

export const adminMetroRouter = Router();

adminMetroRouter.use(requireAuth, requireActiveAccount, requireRole("admin"));

adminMetroRouter.get("/sources", adminMetroController.getAdminMetroSources);
adminMetroRouter.get("/imports", adminMetroController.listMetroImports);

adminMetroRouter.post("/stations", adminMetroController.createAdminStation);
adminMetroRouter.patch("/stations/:id", adminMetroController.updateAdminStation);

adminMetroRouter.get("/pickup-zones", adminMetroController.listAdminPickupZones);
adminMetroRouter.post("/pickup-zones", adminMetroController.createAdminPickupZone);
adminMetroRouter.patch(
  "/pickup-zones/:id",
  adminMetroController.updateAdminPickupZone
);
