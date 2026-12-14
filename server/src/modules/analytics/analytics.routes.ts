import { Router } from "express";
import { requireActiveAccount, requireAuth } from "../../middleware/auth.js";
import * as analyticsController from "./analytics.controller.js";

export const analyticsRouter = Router();

analyticsRouter.use(requireAuth, requireActiveAccount);

analyticsRouter.get("/definitions", analyticsController.getDefinitions);
analyticsRouter.get("/phase12-contract", analyticsController.getPhase12Contract);
