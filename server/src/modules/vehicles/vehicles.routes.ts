import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
} from "../../middleware/auth.js";
import * as vehiclesController from "./vehicles.controller.js";

export const vehiclesRouter = Router();

vehiclesRouter.use(requireAuth, requireActiveAccount);

vehiclesRouter.post(
  "/",
  requireRole("driver", "operator"),
  vehiclesController.createVehicle
);
vehiclesRouter.get(
  "/me",
  requireRole("driver", "operator", "admin"),
  vehiclesController.listMyVehicles
);
vehiclesRouter.get("/:id", vehiclesController.getVehicleById);
vehiclesRouter.patch(
  "/:id",
  requireRole("driver", "operator", "admin"),
  vehiclesController.updateVehicle
);
