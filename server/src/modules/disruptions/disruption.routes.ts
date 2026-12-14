import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
} from "../../middleware/auth.js";
import { verifyCsrfProtection } from "../../middleware/csrf.js";
import * as disruptionController from "./disruption.controller.js";

export const disruptionsRouter = Router();

disruptionsRouter.get("/status", disruptionController.getStatus);
disruptionsRouter.get("/phase11-contract", disruptionController.getPhase11Contract);
disruptionsRouter.get("/overview", disruptionController.getPublicOverview);

disruptionsRouter.use(requireAuth, requireActiveAccount);

disruptionsRouter.post(
  "/assess",
  verifyCsrfProtection,
  disruptionController.postAssessImpact
);
disruptionsRouter.get("/assessments/:id", disruptionController.getAssessment);

disruptionsRouter.post(
  "/alternatives",
  verifyCsrfProtection,
  requireRole("passenger", "admin"),
  disruptionController.postRecommendAlternatives
);
disruptionsRouter.post(
  "/alternatives/:id/select",
  verifyCsrfProtection,
  requireRole("passenger"),
  disruptionController.postSelectAlternative
);
