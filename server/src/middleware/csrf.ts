import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import { AppError } from "./errorHandler.js";

export const REFRESH_COOKIE_NAME = "mp_refresh_token";
export const CSRF_COOKIE_NAME = "mp_csrf_token";
export const SESSION_HINT_COOKIE_NAME = "mp_session_hint";

export function issueCsrfCookie(res: Response): string {
  const token = crypto.randomBytes(24).toString("hex");
  res.cookie(CSRF_COOKIE_NAME, token, {
    httpOnly: false,
    secure: env.COOKIE_SECURE ?? env.NODE_ENV === "production",
    sameSite: env.NODE_ENV === "production" && env.COOKIE_SECURE ? "none" : "lax",
    path: "/",
    maxAge: env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000,
  });
  return token;
}

export function setRefreshTokenCookie(res: Response, refreshToken: string): void {
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    secure: env.COOKIE_SECURE ?? env.NODE_ENV === "production",
    sameSite: env.NODE_ENV === "production" && env.COOKIE_SECURE ? "none" : "lax",
    path: "/api/v1/auth",
    maxAge: env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000,
  });
  res.cookie(SESSION_HINT_COOKIE_NAME, "1", {
    httpOnly: false,
    secure: env.COOKIE_SECURE ?? env.NODE_ENV === "production",
    sameSite: env.NODE_ENV === "production" && env.COOKIE_SECURE ? "none" : "lax",
    path: "/",
    maxAge: env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000,
  });
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    secure: env.COOKIE_SECURE ?? env.NODE_ENV === "production",
    sameSite: env.NODE_ENV === "production" && env.COOKIE_SECURE ? "none" : "lax",
    path: "/api/v1/auth",
  });
  res.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    secure: env.COOKIE_SECURE ?? env.NODE_ENV === "production",
    sameSite: env.NODE_ENV === "production" && env.COOKIE_SECURE ? "none" : "lax",
    path: "/",
  });
  res.clearCookie(SESSION_HINT_COOKIE_NAME, {
    httpOnly: false,
    secure: env.COOKIE_SECURE ?? env.NODE_ENV === "production",
    sameSite: env.NODE_ENV === "production" && env.COOKIE_SECURE ? "none" : "lax",
    path: "/",
  });
}

/**
 * Enforces double-submit CSRF token and Origin verification whenever
 * cookie-authenticated endpoints (/refresh, /logout, /logout-all) are invoked.
 */
export function verifyCsrfProtection(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  const origin = req.header("origin");
  if (origin && origin !== env.CLIENT_URL) {
    next(new AppError("Cross-origin request rejected.", 403, "CSRF_ORIGIN_MISMATCH"));
    return;
  }

  const refreshCookie = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  const csrfCookie = req.cookies?.[CSRF_COOKIE_NAME] as string | undefined;
  const csrfHeader = req.header("x-csrf-token");

  if (refreshCookie) {
    if (!csrfCookie || !csrfHeader || csrfCookie !== csrfHeader) {
      next(
        new AppError(
          "Missing or invalid CSRF protection token.",
          403,
          "CSRF_TOKEN_INVALID"
        )
      );
      return;
    }
  }

  next();
}
