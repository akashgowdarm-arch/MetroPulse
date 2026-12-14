import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { AppError } from "./errorHandler.js";

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function hasUnsafeKey(value: unknown, depth = 0): boolean {
  if (depth > 10 || value === null || typeof value !== "object") {
    return false;
  }

  if (Array.isArray(value)) {
    return value.some((item) => hasUnsafeKey(item, depth + 1));
  }

  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (key.startsWith("$") || key.includes(".") || FORBIDDEN_KEYS.has(key)) {
      return true;
    }
    if (hasUnsafeKey(nested, depth + 1)) {
      return true;
    }
  }

  return false;
}

export function attachCorrelationId(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const incoming = req.header("x-request-id");
  const correlationId =
    incoming && incoming.length <= 64 ? incoming : crypto.randomUUID();
  req.correlationId = correlationId;
  res.setHeader("X-Request-Id", correlationId);
  next();
}

export function preventNoSqlInjection(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (
    hasUnsafeKey(req.body) ||
    hasUnsafeKey(req.query) ||
    hasUnsafeKey(req.params)
  ) {
    next(
      new AppError(
        "Request contains disallowed query operators or property names.",
        400,
        "UNSAFE_INPUT_REJECTED"
      )
    );
    return;
  }
  next();
}

export function sanitizePlainText(input: string): string {
  return input
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .trim();
}
