import { Router } from "express";
import { requireActiveAccount, requireAuth } from "../../middleware/auth.js";
import { verifyCsrfProtection } from "../../middleware/csrf.js";
import { authRateLimiter } from "../../middleware/rateLimiter.js";
import * as authController from "./auth.controller.js";

export const authRouter = Router();

authRouter.get("/csrf", authController.getCsrfToken);
authRouter.post("/register", authRateLimiter, authController.register);
authRouter.post("/google", authRateLimiter, authController.google);
authRouter.post("/login", authRateLimiter, authController.login);
authRouter.post("/refresh", verifyCsrfProtection, authController.refresh);
authRouter.post("/logout", verifyCsrfProtection, authController.logout);
authRouter.post(
  "/logout-all",
  requireAuth,
  requireActiveAccount,
  verifyCsrfProtection,
  authController.logoutAll
);
authRouter.get("/me", requireAuth, requireActiveAccount, authController.getMe);
authRouter.post(
  "/change-password",
  requireAuth,
  requireActiveAccount,
  authController.changePassword
);
authRouter.post("/forgot-password", authRateLimiter, authController.forgotPassword);
authRouter.post("/reset-password", authRateLimiter, authController.resetPassword);
authRouter.post("/verify-email", authRateLimiter, authController.verifyEmail);
authRouter.post(
  "/resend-verification",
  authRateLimiter,
  authController.resendVerification
);
authRouter.get("/sessions", requireAuth, requireActiveAccount, authController.getSessions);
authRouter.delete(
  "/sessions/:id",
  requireAuth,
  requireActiveAccount,
  authController.revokeSession
);
