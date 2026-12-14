import crypto from "node:crypto";
import type mongoose from "mongoose";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import { SafetyIdempotencyRecordModel } from "../../models/SafetyIdempotencyRecord.model.js";

export function generateOpaqueShareToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function digestShareToken(rawToken: string): string {
  return crypto
    .createHmac("sha256", env.SAFETY_SHARE_HMAC_SECRET)
    .update(rawToken, "utf8")
    .digest("hex");
}

export function digestContactValue(normalizedValue: string): string {
  return crypto
    .createHmac("sha256", env.SAFETY_SHARE_HMAC_SECRET)
    .update(`contact:${normalizedValue}`, "utf8")
    .digest("hex");
}

export function constantTimeHexEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function checkSafetyIdempotency(params: {
  actorUserId: string | mongoose.Types.ObjectId;
  operation: string;
  idempotencyKey?: string;
  payload: unknown;
}): Promise<
  | { hit: true; statusCode: number; body: Record<string, unknown> }
  | { hit: false; requestHash: string }
> {
  const requestHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(params.payload ?? {}))
    .digest("hex");
  if (!params.idempotencyKey) {
    return { hit: false, requestHash };
  }

  // Reserve before creating any event. An interrupted request remains blocked until TTL
  // cleanup because its side effects may already have been committed.
  const key={actorUserId:params.actorUserId,operation:params.operation,idempotencyKey:params.idempotencyKey};
  try {
    await SafetyIdempotencyRecordModel.create({...key,requestHash,statusCode:102,responseBody:{pending:true}});
    return {hit:false,requestHash};
  } catch (err) {
    if ((err as {code?:number})?.code!==11000) throw err;
  }
  const existing = await SafetyIdempotencyRecordModel.findOne(key).lean();
  if (!existing || existing.statusCode===102 || existing.expiresAtUtc<=new Date())
    throw new AppError("Check the original request before retrying.",409,"SAFETY_IN_PROGRESS");
  if (existing.requestHash !== requestHash) {
    throw new AppError(
      "Idempotency key was reused with a different request payload.",
      409,
      "IDEMPOTENCY_PAYLOAD_MISMATCH"
    );
  }
  return {
    hit: true,
    statusCode: existing.statusCode,
    body: existing.responseBody,
  };
}

export async function saveSafetyIdempotency(params: {
  actorUserId: string | mongoose.Types.ObjectId;
  operation: string;
  idempotencyKey?: string;
  requestHash: string;
  statusCode: number;
  body: Record<string, unknown>;
}): Promise<void> {
  if (!params.idempotencyKey) return;
  const saved=await SafetyIdempotencyRecordModel.updateOne({
    actorUserId:params.actorUserId,operation:params.operation,idempotencyKey:params.idempotencyKey,
    requestHash:params.requestHash,statusCode:102,
  },{$set:{statusCode:params.statusCode,responseBody:params.body}});
  if(saved.matchedCount!==1) throw new AppError("Refresh to verify the result.",409,"SAFETY_RESERVATION_LOST");
}
