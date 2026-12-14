import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { ZodError } from "zod";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    message: string,
    statusCode = 500,
    code = "INTERNAL_ERROR",
    details?: unknown
  ) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof ZodError) {
    res.status(400).json({
      code: "VALIDATION_ERROR",
      message: "Request validation failed",
      details: err.flatten().fieldErrors,
    });
    return;
  }

  if (err instanceof multer.MulterError) {
    res.status(400).json({
      code: "FILE_UPLOAD_ERROR",
      message:
        err.code === "LIMIT_FILE_SIZE"
          ? "Uploaded file exceeds maximum allowed size (5 MB)."
          : err.message,
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      code: err.code,
      message: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }

  const mongoCode = (err as { code?: number })?.code;
  if (mongoCode === 11000) {
    res.status(409).json({
      code: "DUPLICATE_RESOURCE",
      message: "A record with this unique identifier already exists.",
    });
    return;
  }

  const errName = (err as { name?: string })?.name;
  if (errName === "CastError") {
    res.status(400).json({
      code: "INVALID_ID",
      message: "Malformed resource identifier.",
    });
    return;
  }

  const message = err instanceof Error ? err.message : "Unexpected server error";
  logger.error(
    {
      correlationId: req.correlationId,
      path: req.originalUrl,
      method: req.method,
      err: message,
    },
    "Unhandled application error"
  );

  res.status(500).json({
    code: "INTERNAL_ERROR",
    message:
      env.NODE_ENV === "production"
        ? "An unexpected error occurred."
        : message,
  });
}
