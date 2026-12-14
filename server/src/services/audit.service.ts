import mongoose from "mongoose";
import { logger } from "../config/logger.js";
import { AuditLogModel, type AuditOperationResult } from "../models/AuditLog.model.js";

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|hash|authorization|cookie|privatekey|service_role/i;

function scrubMetadata(input: unknown, depth = 0): unknown {
  if (depth > 4) return "[MAX_DEPTH]";
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.slice(0, 20).map((item) => scrubMetadata(item, depth + 1));
  }
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = scrubMetadata(value, depth + 1);
      }
    }
    return out;
  }
  if (typeof input === "string" && input.length > 300) {
    return `${input.slice(0, 300)}...`;
  }
  return input;
}

export interface AuditEntryInput {
  actorUserId?: string | null;
  actorRole?: string;
  actionType: string;
  targetResource: string;
  targetId?: string | null;
  safeMetadata?: Record<string, unknown>;
  correlationId?: string;
  result: AuditOperationResult;
}

export async function recordAuditLog(entry: AuditEntryInput): Promise<void> {
  try {
    const actorObjectId =
      entry.actorUserId && mongoose.Types.ObjectId.isValid(entry.actorUserId)
        ? new mongoose.Types.ObjectId(entry.actorUserId)
        : null;

    await AuditLogModel.create({
      actorUserId: actorObjectId,
      actorRole: entry.actorRole ?? "anonymous",
      actionType: entry.actionType,
      targetResource: entry.targetResource,
      targetId: entry.targetId ?? null,
      safeMetadata: (scrubMetadata(entry.safeMetadata ?? {}) as Record<string, unknown>) ?? {},
      correlationId: entry.correlationId ?? "system",
      result: entry.result,
      timestampUtc: new Date(),
    });
  } catch (error) {
    logger.warn(
      {
        actionType: entry.actionType,
        err: error instanceof Error ? error.message : "Audit log write failed",
      },
      "Failed to persist audit log entry"
    );
  }
}
