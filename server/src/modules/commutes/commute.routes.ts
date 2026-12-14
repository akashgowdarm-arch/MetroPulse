import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
} from "../../middleware/auth.js";
import { verifyCsrfProtection } from "../../middleware/csrf.js";
import * as commuteController from "./commute.controller.js";

export const commutesRouter = Router();

commutesRouter.get("/status", commuteController.getStatus);
commutesRouter.get("/phase10-contract", commuteController.getPhase10Contract);

commutesRouter.use(requireAuth, requireActiveAccount, requireRole("passenger"));

commutesRouter.post(
  "/preview",
  verifyCsrfProtection,
  commuteController.previewDates
);

commutesRouter.get("/", commuteController.listCommutes);
commutesRouter.post(
  "/",
  verifyCsrfProtection,
  commuteController.createCommute
);

commutesRouter.get("/occurrences/upcoming", commuteController.listCommuteOccurrences);
commutesRouter.get("/occurrences/:occurrenceId", commuteController.getOccurrence);
commutesRouter.post(
  "/occurrences/:occurrenceId/skip",
  verifyCsrfProtection,
  commuteController.skipOccurrence
);
commutesRouter.post(
  "/occurrences/:occurrenceId/override",
  verifyCsrfProtection,
  commuteController.overrideOccurrence
);
commutesRouter.post(
  "/occurrences/:occurrenceId/review",
  verifyCsrfProtection,
  commuteController.reviewOccurrence
);
commutesRouter.post(
  "/occurrences/:occurrenceId/prepare-pool",
  verifyCsrfProtection,
  commuteController.prepareOccurrenceMatch
);
commutesRouter.post(
  "/occurrences/:occurrenceId/confirm",
  verifyCsrfProtection,
  commuteController.confirmOccurrence
);

commutesRouter.get("/:id", commuteController.getCommute);
commutesRouter.patch(
  "/:id",
  verifyCsrfProtection,
  commuteController.updateCommute
);
commutesRouter.post(
  "/:id/duplicate",
  verifyCsrfProtection,
  commuteController.duplicateCommute
);
commutesRouter.post(
  "/:id/pause",
  verifyCsrfProtection,
  commuteController.pauseCommute
);
commutesRouter.post(
  "/:id/resume",
  verifyCsrfProtection,
  commuteController.resumeCommute
);
commutesRouter.post(
  "/:id/archive",
  verifyCsrfProtection,
  commuteController.archiveCommute
);
commutesRouter.get("/:id/occurrences", commuteController.listCommuteOccurrences);
commutesRouter.get("/:id/suggestions", commuteController.getMatchSuggestions);
