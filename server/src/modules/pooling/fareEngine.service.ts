import crypto from "node:crypto";
import type { FareAttributionMethod } from "../../models/FarePolicyVersion.model.js";
import type { MultiStopSegment } from "./routing.service.js";

export interface FarePolicyParams {
  versionTag: string;
  provenance: string;
  isFictionalSimulationTariff: boolean;
  baseFarePaise: number;
  baseDistanceMeters: number;
  perKmRatePaise: number;
  perMinuteDurationPaise: number;
  sharedBaseFactorBps: number;
  attributionMethod: FareAttributionMethod;
}

export interface SoloFareComputation {
  totalPaise: number;
  baseComponentPaise: number;
  distanceComponentPaise: number;
  durationComponentPaise: number;
}

export interface GroupFarePartyInput {
  intentIndex: number;
  partySize: number;
  pickupStopIndex: number;
  dropOffStopIndex: number;
  soloComparablePaise: number;
}

export interface GroupFarePartyAllocation {
  intentIndex: number;
  partySize: number;
  baseSharePaise: number;
  segmentDistanceSharePaise: number;
  durationSharePaise: number;
  remainderAdjustedPaise: number;
  partyTotalPaise: number;
  perSeatPaise: number;
  soloComparablePaise: number;
  estimatedSavingsPaise: number;
  savingsAvailable: boolean;
}

export interface GroupFareAllocationResult {
  currency: "INR";
  groupTotalPaise: number;
  baseComponentPaise: number;
  distanceComponentPaise: number;
  durationComponentPaise: number;
  sumParticipantPaise: number;
  conservationVerified: boolean;
  anyPartyMoreExpensiveThanSolo: boolean;
  participantAllocations: GroupFarePartyAllocation[];
  quoteHash: string;
}

function assertNonNegativeInt(val: number, name: string): void {
  if (!Number.isInteger(val) || val < 0 || val > 50_000_000) {
    throw new Error(`Invalid fare integer parameter '${name}': ${val}`);
  }
}

export function computeSoloFareEstimatePaise(params: {
  distanceMeters: number;
  durationMinutes: number;
  policy: FarePolicyParams;
}): SoloFareComputation {
  const { distanceMeters, durationMinutes, policy } = params;
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
    throw new Error("Invalid distanceMeters for solo fare calculation.");
  }
  if (!Number.isFinite(durationMinutes) || durationMinutes < 0) {
    throw new Error("Invalid durationMinutes for solo fare calculation.");
  }

  const baseComponentPaise = policy.baseFarePaise;
  const billableMeters = Math.max(0, distanceMeters - policy.baseDistanceMeters);
  const distanceComponentPaise = Math.round(
    (billableMeters * policy.perKmRatePaise) / 1000
  );
  const durationComponentPaise = Math.round(
    durationMinutes * policy.perMinuteDurationPaise
  );
  const totalPaise =
    baseComponentPaise + distanceComponentPaise + durationComponentPaise;

  assertNonNegativeInt(baseComponentPaise, "baseComponentPaise");
  assertNonNegativeInt(distanceComponentPaise, "distanceComponentPaise");
  assertNonNegativeInt(durationComponentPaise, "durationComponentPaise");
  assertNonNegativeInt(totalPaise, "soloTotalPaise");

  return {
    totalPaise,
    baseComponentPaise,
    distanceComponentPaise,
    durationComponentPaise,
  };
}

/**
 * Largest-remainder (Hamilton) integer apportionment guaranteeing sum(outputs) === totalPaise.
 * Deterministic tie-breaking on lowest intentIndex first.
 */
function distributeByWeightsExact(
  totalPaise: number,
  weights: Array<{ intentIndex: number; numerator: number }>
): Map<number, { floorShare: number; remainderAdded: number; finalShare: number }> {
  assertNonNegativeInt(totalPaise, "totalPaise");
  const result = new Map<
    number,
    { floorShare: number; remainderAdded: number; finalShare: number }
  >();
  if (weights.length === 0) return result;

  const scaledWeights = weights.map((w) => ({
    intentIndex: w.intentIndex,
    rawNum: Math.max(0, w.numerator),
    scaledInt: Math.max(0, Math.round(w.numerator * 1_000_000)),
  }));
  const scaledSum = scaledWeights.reduce((acc, w) => acc + w.scaledInt, 0);
  if (scaledSum <= 0) {
    const equalFloor = Math.floor(totalPaise / weights.length);
    let rem = totalPaise - equalFloor * weights.length;
    for (const w of weights) {
      const add = rem > 0 ? 1 : 0;
      if (rem > 0) rem -= 1;
      result.set(w.intentIndex, {
        floorShare: equalFloor,
        remainderAdded: add,
        finalShare: equalFloor + add,
      });
    }
    return result;
  }

  const totalBig = BigInt(totalPaise);
  const denomBig = BigInt(scaledSum);
  const items = scaledWeights.map((w) => {
    const numBig = totalBig * BigInt(w.scaledInt);
    const floorVal = Number(numBig / denomBig);
    const fractionalRemainder = Number(numBig % denomBig) / scaledSum;
    return {
      intentIndex: w.intentIndex,
      floorVal,
      fractionalRemainder,
    };
  });

  const currentSum = items.reduce((acc, item) => acc + item.floorVal, 0);
  let residual = totalPaise - currentSum;

  const sortedForRemainder = [...items].sort((a, b) => {
    if (Math.abs(b.fractionalRemainder - a.fractionalRemainder) > 1e-12) {
      return b.fractionalRemainder - a.fractionalRemainder;
    }
    return a.intentIndex - b.intentIndex;
  });

  const extraMap = new Map<number, number>();
  // Adjust +/-1 paise cleanly in case BigInt integer rounding left residual != 0
  let idx = 0;
  while (residual > 0 && idx < sortedForRemainder.length) {
    const target = sortedForRemainder[idx];
    extraMap.set(target.intentIndex, (extraMap.get(target.intentIndex) ?? 0) + 1);
    residual -= 1;
    idx = (idx + 1) % sortedForRemainder.length;
  }
  while (residual < 0 && sortedForRemainder.length > 0) {
    const target = sortedForRemainder[sortedForRemainder.length - 1 - (idx % sortedForRemainder.length)];
    if (target.floorVal + (extraMap.get(target.intentIndex) ?? 0) > 0) {
      extraMap.set(target.intentIndex, (extraMap.get(target.intentIndex) ?? 0) - 1);
      residual += 1;
    }
    idx += 1;
  }

  for (const item of items) {
    const add = extraMap.get(item.intentIndex) ?? 0;
    result.set(item.intentIndex, {
      floorShare: item.floorVal,
      remainderAdded: add,
      finalShare: item.floorVal + add,
    });
  }
  return result;
}

export function computeGroupFareAllocation(params: {
  totalRouteDistanceMeters: number;
  totalRouteDurationMinutes: number;
  segments: MultiStopSegment[];
  parties: GroupFarePartyInput[];
  policy: FarePolicyParams;
}): GroupFareAllocationResult {
  if (params.parties.length === 0) {
    throw new Error("At least one party is required to compute group fare allocation.");
  }

  const baseComponentPaise = params.policy.baseFarePaise;
  const billableMeters = Math.max(
    0,
    params.totalRouteDistanceMeters - params.policy.baseDistanceMeters
  );
  const distanceComponentPaise = Math.round(
    (billableMeters * params.policy.perKmRatePaise) / 1000
  );
  const durationComponentPaise = Math.round(
    params.totalRouteDurationMinutes * params.policy.perMinuteDurationPaise
  );
  const groupTotalPaise =
    baseComponentPaise + distanceComponentPaise + durationComponentPaise;

  // Compute exact rational weights per party depending on attribution policy
  const partyDistWeights = new Map<number, number>();
  const partyBaseWeights = new Map<number, number>();

  for (const p of params.parties) {
    partyDistWeights.set(p.intentIndex, 0);
    partyBaseWeights.set(
      p.intentIndex,
      params.policy.attributionMethod === "equal_party_split" ? 1 : p.partySize
    );
  }

  if (params.policy.attributionMethod === "equal_party_split") {
    for (const p of params.parties) {
      partyDistWeights.set(p.intentIndex, 1);
    }
  } else {
    // Attributable segment-seat proportional split across occupied segments
    for (const seg of params.segments) {
      const onboard = params.parties.filter(
        (p) => p.pickupStopIndex <= seg.fromIndex && p.dropOffStopIndex >= seg.toIndex
      );
      const onboardSeats = onboard.reduce((acc, p) => acc + p.partySize, 0);
      if (onboardSeats <= 0) continue;
      for (const p of onboard) {
        const segWeight = (seg.distanceMeters * p.partySize) / onboardSeats;
        partyDistWeights.set(
          p.intentIndex,
          (partyDistWeights.get(p.intentIndex) ?? 0) + segWeight
        );
      }
    }
  }

  const baseSplit = distributeByWeightsExact(
    baseComponentPaise,
    params.parties.map((p) => ({
      intentIndex: p.intentIndex,
      numerator: partyBaseWeights.get(p.intentIndex) ?? p.partySize,
    }))
  );
  const distSplit = distributeByWeightsExact(
    distanceComponentPaise,
    params.parties.map((p) => ({
      intentIndex: p.intentIndex,
      numerator: partyDistWeights.get(p.intentIndex) ?? p.partySize,
    }))
  );
  const durSplit = distributeByWeightsExact(
    durationComponentPaise,
    params.parties.map((p) => ({
      intentIndex: p.intentIndex,
      numerator: partyDistWeights.get(p.intentIndex) ?? p.partySize,
    }))
  );

  const participantAllocations: GroupFarePartyAllocation[] = params.parties.map((p) => {
    const b = baseSplit.get(p.intentIndex)!;
    const d = distSplit.get(p.intentIndex)!;
    const t = durSplit.get(p.intentIndex)!;
    const partyTotalPaise = b.finalShare + d.finalShare + t.finalShare;
    const remainderAdjustedPaise =
      b.remainderAdded + d.remainderAdded + t.remainderAdded;
    const perSeatPaise = Math.round(partyTotalPaise / Math.max(1, p.partySize));
    const estimatedSavingsPaise = p.soloComparablePaise - partyTotalPaise;

    assertNonNegativeInt(partyTotalPaise, "partyTotalPaise");
    return {
      intentIndex: p.intentIndex,
      partySize: p.partySize,
      baseSharePaise: b.floorShare,
      segmentDistanceSharePaise: d.floorShare,
      durationSharePaise: t.floorShare,
      remainderAdjustedPaise,
      partyTotalPaise,
      perSeatPaise,
      soloComparablePaise: p.soloComparablePaise,
      estimatedSavingsPaise,
      savingsAvailable: partyTotalPaise < p.soloComparablePaise,
    };
  });

  const sumParticipantPaise = participantAllocations.reduce(
    (acc, a) => acc + a.partyTotalPaise,
    0
  );
  const conservationVerified = sumParticipantPaise === groupTotalPaise;
  if (!conservationVerified) {
    throw new Error(
      `Integer paise conservation invariant violated: sum=${sumParticipantPaise} !== total=${groupTotalPaise}`
    );
  }

  const anyPartyMoreExpensiveThanSolo = participantAllocations.some(
    (a) => !a.savingsAvailable
  );

  const quoteHash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        policy: params.policy.versionTag,
        groupTotalPaise,
        shares: participantAllocations.map((a) => ({
          i: a.intentIndex,
          total: a.partyTotalPaise,
        })),
      })
    )
    .digest("hex");

  return {
    currency: "INR",
    groupTotalPaise,
    baseComponentPaise,
    distanceComponentPaise,
    durationComponentPaise,
    sumParticipantPaise,
    conservationVerified,
    anyPartyMoreExpensiveThanSolo,
    participantAllocations,
    quoteHash,
  };
}
