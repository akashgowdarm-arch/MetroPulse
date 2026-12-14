import { Router, type NextFunction, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { env } from "../../config/env.js";
import {
  requireActiveAccount,
  requireAuth,
  requireRole,
} from "../../middleware/auth.js";
import { verifyCsrfProtection } from "../../middleware/csrf.js";
import * as safetyController from "./safety.controller.js";

export function applyNoStoreSafetyHeaders(
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
}

const shareExchangeRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.NODE_ENV === "test" ? 300 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    code: "RATE_LIMIT_EXCEEDED",
    message: "Too many share exchange attempts, please try again shortly.",
  },
});

export const safetyRouter = Router();
safetyRouter.use(applyNoStoreSafetyHeaders);

// Public safety guidance, capabilities & Phase 13 contract (no auth required for guidance!)
safetyRouter.get("/capabilities", safetyController.getCapabilities);
safetyRouter.get("/phase13-contract", safetyController.getPhase13Contract);

// Public token exchange (token comes from URL fragment via POST body, never URL query!)
safetyRouter.post(
  "/share/exchange",
  shareExchangeRateLimiter,
  safetyController.exchangeShare
);

// Authenticated routes below
safetyRouter.use(requireAuth, requireActiveAccount);

// Preferences & trusted contacts (passenger / driver / all active for preferences, passenger & driver for contacts)
safetyRouter.get("/me/preferences", safetyController.getMyPreferences);
safetyRouter.patch(
  "/me/preferences",
  verifyCsrfProtection,
  safetyController.patchMyPreferences
);

safetyRouter.get(
  "/me/contacts",
  requireRole("passenger", "driver"),
  safetyController.listMyContacts
);
safetyRouter.post(
  "/me/contacts",
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  safetyController.createMyContact
);
safetyRouter.patch(
  "/me/contacts/:id",
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  safetyController.patchMyContact
);
safetyRouter.delete(
  "/me/contacts/:id",
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  safetyController.removeMyContact
);

// Share revocation by grant ID (owner or admin)
safetyRouter.post(
  "/shares/:id/revoke",
  verifyCsrfProtection,
  requireRole("passenger", "driver", "admin"),
  safetyController.revokeShare
);

// Safety assistance drills & honest delivery states (passenger & driver)
safetyRouter.post(
  "/assistance",
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  safetyController.postAssistance
);
safetyRouter.get(
  "/me/assistance",
  requireRole("passenger", "driver"),
  safetyController.listMyAssistance
);
safetyRouter.post(
  "/assistance/:id/resolve",
  verifyCsrfProtection,
  requireRole("passenger", "driver", "admin"),
  safetyController.resolveAssistance
);

// Safety reports & support tickets (passenger & driver)
safetyRouter.post(
  "/reports",
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  safetyController.postReport
);
safetyRouter.get(
  "/me/reports",
  requireRole("passenger", "driver"),
  safetyController.listMyReports
);
safetyRouter.get(
  "/me/reports/:id",
  requireRole("passenger", "driver"),
  safetyController.getMyReport
);
safetyRouter.post(
  "/me/reports/:id/reply",
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  safetyController.replyReport
);
safetyRouter.post(
  "/me/reports/:id/withdraw",
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  safetyController.withdrawReport
);

safetyRouter.post(
  "/tickets",
  verifyCsrfProtection,
  requireRole("passenger", "driver"),
  safetyController.postTicket
);
safetyRouter.get(
  "/me/tickets",
  requireRole("passenger", "driver"),
  safetyController.listMyTickets
);
