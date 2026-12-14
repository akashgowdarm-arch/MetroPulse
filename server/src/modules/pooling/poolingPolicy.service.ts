import { env } from "../../config/env.js";
import type { PositioningDataMode } from "../../models/DriverAvailability.model.js";
import {
  FarePolicyVersionModel,
  type IFarePolicyVersion,
} from "../../models/FarePolicyVersion.model.js";
import {
  PoolingPolicyVersionModel,
  type IPoolingPolicyVersion,
} from "../../models/PoolingPolicyVersion.model.js";
import { evaluateRealOperationalGate } from "../positioning/policy.service.js";

export interface RealPoolingGateStatus {
  realOperationalEnabled: boolean;
  effectiveMode: PositioningDataMode;
  envFlagEnabled: boolean;
  policyFlagEnabled: boolean;
  regulatoryApprovalVerified: boolean;
  routingAuthorizedForReal: boolean;
  phase6RealPositioningEnabled: boolean;
  realFarePolicyConfigured: boolean;
  blockingReasons: string[];
}

export const DEFAULT_POOLING_POLICY_TAG = "pooling-policy-sim-v1.0";
export const DEFAULT_FARE_POLICY_TAG = "fare-policy-sim-v1.0";

export async function getOrCreateActivePoolingPolicy(): Promise<IPoolingPolicyVersion> {
  const existing = await PoolingPolicyVersionModel.findOne({ status: "active" }).sort({
    updatedAt: -1,
  });
  if (existing) return existing;

  try {
    return await PoolingPolicyVersionModel.create({
      versionTag: DEFAULT_POOLING_POLICY_TAG,
      status: "active",
      allowRealOperationalPooling: false,
      regulatoryApprovalVerified: false,
      weights: {
        routeOverlap: 0.3,
        detourEfficiency: 0.25,
        timeAlignment: 0.2,
        directionAlignment: 0.15,
        seatUtilization: 0.1,
      },
      minCompatibilityScore: 45,
      maxGroupParties: env.POOLING_MAX_GROUP_SIZE,
      maxVehiclePassengerSeats: 3,
      maxCandidateSearchLimit: env.POOLING_MAX_CANDIDATE_EVALS,
      intentTtlSeconds: env.POOLING_INTENT_TTL_SECONDS,
      proposalTtlSeconds: env.POOLING_PROPOSAL_TTL_SECONDS,
      defaultMaxDetourMinutes: 10,
      defaultMaxDetourMeters: 2500,
      simulatedPoolSeatsPerZoneWindow: 9,
      updateReason:
        "Initial Phase 7 baseline pooling policy (real operational pooling fail-closed).",
    });
  } catch (err) {
    if ((err as { code?: number } | null)?.code === 11000) {
      const raced = await PoolingPolicyVersionModel.findOne({ status: "active" }).sort({
        updatedAt: -1,
      });
      if (raced) return raced;
    }
    throw err;
  }
}

export async function getOrCreateActiveFarePolicy(
  dataMode: PositioningDataMode = "SIMULATED"
): Promise<IFarePolicyVersion | null> {
  const existing = await FarePolicyVersionModel.findOne({
    dataMode,
    status: "active",
  }).sort({ updatedAt: -1 });
  if (existing) return existing;

  // Never auto-create a REAL fare policy; real operations require explicit verified regulatory tariffs.
  if (dataMode === "REAL") {
    return null;
  }

  try {
    return await FarePolicyVersionModel.create({
      versionTag: DEFAULT_FARE_POLICY_TAG,
      status: "active",
      dataMode: "SIMULATED",
      provenance: "SIMULATED",
      isFictionalSimulationTariff: true,
      currency: "INR",
      vehicleCategory: "auto_rickshaw",
      baseFarePaise: 3000, // ₹30.00 fictional dev simulation baseline
      baseDistanceMeters: 2000,
      perKmRatePaise: 1500, // ₹15.00/km fictional dev simulation rate
      perMinuteDurationPaise: 0,
      sharedBaseFactorBps: 7500,
      attributionMethod: "segment_seat_proportional",
      requireSavingsForRecommendation: true,
      assumptions: [
        "FICTIONAL SIMULATION TARIFF ONLY — not regulated BMRCL/RTO Karnataka auto meter rates.",
        "Integer INR paise arithmetic with deterministic largest-remainder conservation.",
        "Zero surge pricing, zero hidden commission, and no actual payment settlement.",
      ],
      updateReason:
        "Initial Phase 7 fictional simulation fare policy (strictly non-production).",
    });
  } catch (err) {
    if ((err as { code?: number } | null)?.code === 11000) {
      const raced = await FarePolicyVersionModel.findOne({
        dataMode: "SIMULATED",
        status: "active",
      }).sort({ updatedAt: -1 });
      if (raced) return raced;
    }
    throw err;
  }
}

export async function evaluateRealPoolingGate(
  poolingPolicyArg?: IPoolingPolicyVersion
): Promise<RealPoolingGateStatus> {
  const poolingPolicy =
    poolingPolicyArg ?? (await getOrCreateActivePoolingPolicy());
  const [phase6Gate, realFarePolicy] = await Promise.all([
    evaluateRealOperationalGate(),
    FarePolicyVersionModel.findOne({
      dataMode: "REAL",
      status: "active",
      provenance: "AUTHORIZED_ESTIMATE",
    }).lean(),
  ]);

  const routingAuthorizedForReal = false; // Synthetic circuity provider only in Phase 7
  const blockingReasons: string[] = [];

  if (!env.POOLING_ALLOW_REAL_OPERATIONAL) {
    blockingReasons.push(
      "Environment lock POOLING_ALLOW_REAL_OPERATIONAL is false."
    );
  }
  if (!poolingPolicy.allowRealOperationalPooling) {
    blockingReasons.push(
      "Active pooling policy keeps allowRealOperationalPooling disabled."
    );
  }
  if (!poolingPolicy.regulatoryApprovalVerified) {
    blockingReasons.push(
      "Commercial shared-carriage / aggregator regulatory approval is not verified."
    );
  }
  if (!phase6Gate.realOperationalEnabled) {
    blockingReasons.push(
      `Phase 6 real positioning gate blocked (${phase6Gate.blockingReasons[0] ?? "prerequisites unmet"}).`
    );
  }
  if (!routingAuthorizedForReal) {
    blockingReasons.push(
      "Authorized production road-routing provider is not configured (synthetic corridor approximation only)."
    );
  }
  if (!realFarePolicy) {
    blockingReasons.push(
      "No authorized REAL FarePolicyVersion exists."
    );
  }

  const realOperationalEnabled = blockingReasons.length === 0;
  return {
    realOperationalEnabled,
    effectiveMode: realOperationalEnabled ? "REAL" : "SIMULATED",
    envFlagEnabled: env.POOLING_ALLOW_REAL_OPERATIONAL,
    policyFlagEnabled: poolingPolicy.allowRealOperationalPooling,
    regulatoryApprovalVerified: poolingPolicy.regulatoryApprovalVerified,
    routingAuthorizedForReal,
    phase6RealPositioningEnabled: phase6Gate.realOperationalEnabled,
    realFarePolicyConfigured: Boolean(realFarePolicy),
    blockingReasons,
  };
}
