import rateLimit from "express-rate-limit";
import { env } from "../config/env.js";

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: env.NODE_ENV === "test" ? 1000 : env.API_RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    code: "RATE_LIMIT_EXCEEDED",
    message: "Too many requests, please try again shortly.",
  },
});

export function createAuthRateLimiter(maxOverride?: number) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: maxOverride ?? (env.NODE_ENV === "test" ? 200 : env.AUTH_RATE_LIMIT_MAX),
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      code: "AUTH_RATE_LIMIT_EXCEEDED",
      message: "Too many authentication attempts. Please try again later.",
    },
  });
}

export const authRateLimiter = createAuthRateLimiter();
