import { Router } from "express";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
} from "../../middleware/auth.js";
import { verifyCsrfProtection } from "../../middleware/csrf.js";
import * as poolingController from "./pooling.controller.js";

export const poolingRouter = Router();

poolingRouter.get("/policies/active", poolingController.getActivePolicySummary);
poolingRouter.get("/phase8-contract", poolingController.getPhase8Contract);

poolingRouter.use(requireAuth, requireActiveAccount);

// Passenger-owned pooling intent & consent workflow
poolingRouter.post(
  "/intents",
  verifyCsrfProtection,
  requireRole("passenger"),
  poolingController.createIntent
);
poolingRouter.get(
  "/intents/me",
  requireRole("passenger"),
  poolingController.listMyIntents
);
poolingRouter.get(
  "/intents/:id",
  requireRole("passenger"),
  poolingController.getIntentById
);
poolingRouter.patch(
  "/intents/:id",
  verifyCsrfProtection,
  requireRole("passenger"),
  poolingController.patchIntent
);
poolingRouter.post(
  "/intents/:id/cancel",
  verifyCsrfProtection,
  requireRole("passenger"),
  poolingController.cancelIntent
);
poolingRouter.post(
  "/intents/:id/matches",
  verifyCsrfProtection,
  requireRole("passenger"),
  poolingController.generateMatches
);

poolingRouter.get(
  "/proposals/me",
  requireRole("passenger"),
  poolingController.listMyProposals
);
poolingRouter.get(
  "/proposals/:id",
  requireRole("passenger"),
  poolingController.getProposal
);
poolingRouter.post(
  "/proposals/:id/accept",
  verifyCsrfProtection,
  requireRole("passenger"),
  poolingController.acceptProposal
);
poolingRouter.post(
  "/proposals/:id/decline",
  verifyCsrfProtection,
  requireRole("passenger"),
  poolingController.declineProposal
);
poolingRouter.post(
  "/proposals/:id/cancel",
  verifyCsrfProtection,
  requireRole("passenger"),
  poolingController.cancelProposal
);
