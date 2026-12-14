import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import { RidePolicyVersionModel, type IRidePolicyVersion } from "../../models/RidePolicyVersion.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { evaluateRealPoolingGate } from "../pooling/poolingPolicy.service.js";
import { evaluateRealOperationalGate } from "../positioning/policy.service.js";

export interface RealRideGateStatus {
  realOperationalEnabled: boolean;
  effectiveMode: PositioningDataMode;
  envFlagEnabled: boolean;
  policyFlagEnabled: boolean;
  commercialDispatchAuthorized: boolean;
  securityBlockersCleared: boolean;
  phase6RealEnabled: boolean;
  phase7RealEnabled: boolean;
  blockingReasons: string[];
}

export async function getOrCreateActiveRidePolicy(): Promise<IRidePolicyVersion> {
  const existing = await RidePolicyVersionModel.findOne({ status: "active" }).sort({
    createdAt: -1,
  });
  if (existing) return existing;

  return RidePolicyVersionModel.findOneAndUpdate(
    { versionTag: "ride-policy-sim-v1.0" },
    {
      $setOnInsert: {
        versionTag: "ride-policy-sim-v1.0",
        status: "active",
        allowRealOperationalRides: false,
        commercialDispatchAuthorized: false,
        securityBlockersCleared: false,
        requestTtlSeconds: env.RIDE_REQUEST_TTL_SECONDS,
        offerTtlSeconds: env.RIDE_OFFER_TTL_SECONDS,
        pickupCodeTtlSeconds: env.RIDE_PICKUP_CODE_TTL_SECONDS,
        maxPickupAttempts: env.RIDE_MAX_PICKUP_ATTEMPTS,
        maxOfferRounds: 4,
        maxActiveRequestsPerPassenger: 1,
        chatGraceSeconds: env.RIDE_CHAT_GRACE_SECONDS,
        updateReason: "Initial fail-closed Phase 8 simulation ride coordination defaults.",
      },
    },
    { upsert: true, new: true }
  );
}

export async function evaluateRealRideGate(
  policyArg?: IRidePolicyVersion
): Promise<RealRideGateStatus> {
  const [policy, posGate, poolGate] = await Promise.all([
    policyArg ? Promise.resolve(policyArg) : getOrCreateActiveRidePolicy(),
    evaluateRealOperationalGate(),
    evaluateRealPoolingGate(),
  ]);

  const blockingReasons: string[] = [];
  if (!env.RIDES_ALLOW_REAL_OPERATIONAL) {
    blockingReasons.push("Environment lock RIDES_ALLOW_REAL_OPERATIONAL is false.");
  }
  if (!policy.allowRealOperationalRides) {
    blockingReasons.push("Active ride policy keeps allowRealOperationalRides disabled.");
  }
  if (!policy.commercialDispatchAuthorized) {
    blockingReasons.push(
      "Commercial dispatch authorization, fleet insurance, and statutory permit verification are incomplete."
    );
  }
  if (!policy.securityBlockersCleared) {
    blockingReasons.push(
      "Upstream production dependency advisories (mongodb SRV/timeoutMS, zod, react-router-dom) remain unresolved for public deployment."
    );
  }
  if (!posGate.realOperationalEnabled) {
    blockingReasons.push(
      `Phase 6 positioning real gate blocked (${posGate.blockingReasons[0] ?? "prerequisites unmet"})`
    );
  }
  if (!poolGate.realOperationalEnabled) {
    blockingReasons.push(
      `Phase 7 pooling real gate blocked (${poolGate.blockingReasons[0] ?? "prerequisites unmet"})`
    );
  }

  const realOperationalEnabled = blockingReasons.length === 0;
  return {
    realOperationalEnabled,
    effectiveMode: realOperationalEnabled ? "REAL" : "SIMULATED",
    envFlagEnabled: env.RIDES_ALLOW_REAL_OPERATIONAL,
    policyFlagEnabled: policy.allowRealOperationalRides,
    commercialDispatchAuthorized: policy.commercialDispatchAuthorized,
    securityBlockersCleared: policy.securityBlockersCleared,
    phase6RealEnabled: posGate.realOperationalEnabled,
    phase7RealEnabled: poolGate.realOperationalEnabled,
    blockingReasons,
  };
}

export async function updateAdminRidePolicy(
  adminUserId: string | mongoose.Types.ObjectId,
  updates: {
    allowRealOperationalRides?: boolean;
    commercialDispatchAuthorized?: boolean;
    securityBlockersCleared?: boolean;
    requestTtlSeconds?: number;
    offerTtlSeconds?: number;
    pickupCodeTtlSeconds?: number;
    maxOfferRounds?: number;
    reason: string;
  },
  correlationId?: string
) {
  const current = await getOrCreateActiveRidePolicy();

  if (updates.allowRealOperationalRides === true) {
    const simulatedGate = await evaluateRealRideGate({
      ...current.toObject(),
      allowRealOperationalRides: true,
      commercialDispatchAuthorized:
        updates.commercialDispatchAuthorized ?? current.commercialDispatchAuthorized,
      securityBlockersCleared:
        updates.securityBlockersCleared ?? current.securityBlockersCleared,
    } as IRidePolicyVersion);

    if (!simulatedGate.realOperationalEnabled) {
      throw new AppError(
        `Cannot enable REAL ride coordination: ${simulatedGate.blockingReasons.join(" ")}`,
        409,
        "REAL_PREREQUISITES_UNMET"
      );
    }
  }

  const count = await RidePolicyVersionModel.countDocuments();
  await RidePolicyVersionModel.updateMany(
    { status: "active" },
    { $set: { status: "archived" } }
  );
  const nextPolicy = await RidePolicyVersionModel.create({
    versionTag: `ride-policy-sim-v1.${count}`,
    status: "active",
    allowRealOperationalRides:
      updates.allowRealOperationalRides ?? current.allowRealOperationalRides,
    commercialDispatchAuthorized:
      updates.commercialDispatchAuthorized ?? current.commercialDispatchAuthorized,
    securityBlockersCleared:
      updates.securityBlockersCleared ?? current.securityBlockersCleared,
    requestTtlSeconds: updates.requestTtlSeconds ?? current.requestTtlSeconds,
    offerTtlSeconds: updates.offerTtlSeconds ?? current.offerTtlSeconds,
    pickupCodeTtlSeconds: updates.pickupCodeTtlSeconds ?? current.pickupCodeTtlSeconds,
    maxPickupAttempts: current.maxPickupAttempts,
    maxOfferRounds: updates.maxOfferRounds ?? current.maxOfferRounds,
    maxActiveRequestsPerPassenger: current.maxActiveRequestsPerPassenger,
    chatGraceSeconds: current.chatGraceSeconds,
    updatedByAdminId: adminUserId,
    updateReason: updates.reason,
  });

  await recordAuditLog({
    actorUserId: String(adminUserId),
    actorRole: "admin",
    actionType: "RIDE_POLICY_UPDATED",
    targetResource: "RidePolicyVersions",
    targetId: String(nextPolicy._id),
    safeMetadata: {
      versionTag: nextPolicy.versionTag,
      reason: updates.reason,
    },
    correlationId,
    result: "success",
  });

  return {
    policy: nextPolicy,
    gate: await evaluateRealRideGate(nextPolicy),
  };
}
