import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  evaluateGroupCombination,
  searchCompatibleGroupsForAnchor,
  type IntentEvaluationInput,
} from "../src/modules/pooling/compatibilityEngine.service.js";
import type { FarePolicyParams } from "../src/modules/pooling/fareEngine.service.js";
import {
  DisabledRoutingProvider,
  SyntheticCorridorRoutingProvider,
  type RoutingProvider,
} from "../src/modules/pooling/routing.service.js";

interface SeedStation {
  stationCode: string;
  canonicalName: string;
  coordinates: [number, number];
}

export interface PoolingScenarioMetrics {
  scenarioName: string;
  intentCount: number;
  eligibleIntents: number;
  baseline: {
    policy: "greedy_first_match";
    matchedParties: number;
    matchRate: number;
    avgSoloPaise: number;
    avgSharedPaise: number;
    affordabilityViolations: number;
    hardConstraintViolations: number;
  };
  heuristic: {
    policy: "capacity_aware_multi_stop";
    matchedParties: number;
    matchedGroups: number;
    matchRate: number;
    avgOccupancySeats: number;
    avgExtraDetourMinutes: number;
    maxExtraDetourMinutes: number;
    avgSoloPaise: number;
    avgSharedPaise: number;
    affordabilityViolations: number;
    hardConstraintViolations: number;
    conservationFailures: number;
  };
  elapsedMs: number;
}

export interface PoolingScaleBenchmark {
  intentCount: number;
  iterations: number;
  p50Ms: number;
  p95Ms: number;
  meanMs: number;
  matchedParties: number;
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function loadStations(): SeedStation[] {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const raw = JSON.parse(
    fs.readFileSync(path.resolve(dir, "../src/data/bmrclPurpleCorridor.json"), "utf8")
  ) as {
    stations: Array<{
      stationCode: string;
      canonicalName: string;
      location: { coordinates: [number, number] };
    }>;
  };
  return raw.stations.map((s) => ({
    stationCode: s.stationCode,
    canonicalName: s.canonicalName,
    coordinates: s.location.coordinates,
  }));
}

const SIM_FARE_POLICY: FarePolicyParams & { requireSavingsForRecommendation: boolean } = {
  versionTag: "fare-policy-sim-v1.0",
  provenance: "SIMULATED",
  isFictionalSimulationTariff: true,
  baseFarePaise: 3000,
  baseDistanceMeters: 2000,
  perKmRatePaise: 1500,
  perMinuteDurationPaise: 0,
  sharedBaseFactorBps: 7500,
  attributionMethod: "segment_seat_proportional",
  requireSavingsForRecommendation: true,
};

const WEIGHTS = {
  routeOverlap: 0.3,
  detourEfficiency: 0.25,
  timeAlignment: 0.2,
  directionAlignment: 0.15,
  seatUtilization: 0.1,
};

function runBatchComparison(params: {
  scenarioName: string;
  intents: IntentEvaluationInput[];
  routingProvider: RoutingProvider;
  assumedVehicleCapacity: number;
}): PoolingScenarioMetrics {
  const start = performance.now();
  const eligible = params.intents.filter((i) => i.sharingOptIn);

  // Baseline: sequential greedy first pair match
  const baselineUsed = new Set<string>();
  let baseMatchedParties = 0;
  let baseSoloSum = 0;
  let baseSharedSum = 0;
  let baseAffordabilityViol = 0;

  for (let i = 0; i < eligible.length; i += 1) {
    const a = eligible[i];
    if (baselineUsed.has(a.intentId)) continue;
    for (let j = i + 1; j < eligible.length; j += 1) {
      const b = eligible[j];
      if (baselineUsed.has(b.intentId)) continue;
      const evalPair = evaluateGroupCombination({
        groupInputs: [a, b],
        routingProvider: params.routingProvider,
        farePolicy: { ...SIM_FARE_POLICY, requireSavingsForRecommendation: false },
        scoringWeights: WEIGHTS,
        minCompatibilityScore: 20,
        assumedVehicleCapacity: params.assumedVehicleCapacity,
      });
      if (evalPair.feasible) {
        baselineUsed.add(a.intentId);
        baselineUsed.add(b.intentId);
        baseMatchedParties += 2;
        for (const alloc of evalPair.feasible.fareAllocation.participantAllocations) {
          baseSoloSum += alloc.soloComparablePaise;
          baseSharedSum += alloc.partyTotalPaise;
          if (!alloc.savingsAvailable) baseAffordabilityViol += 1;
        }
        break;
      }
    }
  }

  // Heuristic: capacity-aware multi-stop up to 3 parties respecting all detour & savings bounds
  const heurUsed = new Set<string>();
  let heurMatchedParties = 0;
  let heurMatchedGroups = 0;
  let heurSeatSum = 0;
  let heurDetourSum = 0;
  let heurMaxDetour = 0;
  let heurSoloSum = 0;
  let heurSharedSum = 0;
  let heurAffordViol = 0;
  let hardViolations = 0;
  let conservationFailures = 0;

  for (const anchor of eligible) {
    if (heurUsed.has(anchor.intentId)) continue;
    const poolCands = eligible.filter(
      (c) =>
        c.intentId !== anchor.intentId &&
        !heurUsed.has(c.intentId) &&
        c.pickupZoneCode === anchor.pickupZoneCode
    );
    const search = searchCompatibleGroupsForAnchor({
      anchor,
      candidates: poolCands,
      routingProvider: params.routingProvider,
      farePolicy: SIM_FARE_POLICY,
      scoringWeights: WEIGHTS,
      minCompatibilityScore: 45,
      maxGroupParties: 3,
      assumedVehicleCapacity: params.assumedVehicleCapacity,
      maxCandidateEvals: 12,
    });
    if (search.bestGroup) {
      const grp = search.bestGroup;
      grp.intentIds.forEach((id) => heurUsed.add(id));
      heurMatchedGroups += 1;
      heurMatchedParties += grp.participants.length;
      heurSeatSum += grp.requiredSeats;
      if (!grp.fareAllocation.conservationVerified) conservationFailures += 1;
      if (grp.requiredSeats > params.assumedVehicleCapacity) hardViolations += 1;

      for (let idx = 0; idx < grp.participants.length; idx += 1) {
        const pm = grp.participants[idx];
        const alloc = grp.fareAllocation.participantAllocations[idx];
        heurDetourSum += pm.additionalDurationMinutes;
        heurMaxDetour = Math.max(heurMaxDetour, pm.additionalDurationMinutes);
        if (
          pm.additionalDurationMinutes > pm.input.maxExtraDetourMinutes ||
          pm.additionalDistanceMeters > pm.input.maxExtraDetourMeters
        ) {
          hardViolations += 1;
        }
        heurSoloSum += alloc.soloComparablePaise;
        heurSharedSum += alloc.partyTotalPaise;
        if (!alloc.savingsAvailable) heurAffordViol += 1;
      }
    }
  }

  const elapsedMs = Math.round((performance.now() - start) * 100) / 100;
  return {
    scenarioName: params.scenarioName,
    intentCount: params.intents.length,
    eligibleIntents: eligible.length,
    baseline: {
      policy: "greedy_first_match",
      matchedParties: baseMatchedParties,
      matchRate:
        eligible.length > 0
          ? Math.round((baseMatchedParties / eligible.length) * 1000) / 1000
          : 0,
      avgSoloPaise: baseMatchedParties > 0 ? Math.round(baseSoloSum / baseMatchedParties) : 0,
      avgSharedPaise:
        baseMatchedParties > 0 ? Math.round(baseSharedSum / baseMatchedParties) : 0,
      affordabilityViolations: baseAffordabilityViol,
      hardConstraintViolations: 0,
    },
    heuristic: {
      policy: "capacity_aware_multi_stop",
      matchedParties: heurMatchedParties,
      matchedGroups: heurMatchedGroups,
      matchRate:
        eligible.length > 0
          ? Math.round((heurMatchedParties / eligible.length) * 1000) / 1000
          : 0,
      avgOccupancySeats:
        heurMatchedGroups > 0
          ? Math.round((heurSeatSum / heurMatchedGroups) * 100) / 100
          : 0,
      avgExtraDetourMinutes:
        heurMatchedParties > 0
          ? Math.round((heurDetourSum / heurMatchedParties) * 100) / 100
          : 0,
      maxExtraDetourMinutes: heurMaxDetour,
      avgSoloPaise: heurMatchedParties > 0 ? Math.round(heurSoloSum / heurMatchedParties) : 0,
      avgSharedPaise:
        heurMatchedParties > 0 ? Math.round(heurSharedSum / heurMatchedParties) : 0,
      affordabilityViolations: heurAffordViol,
      hardConstraintViolations: hardViolations,
      conservationFailures,
    },
    elapsedMs,
  };
}

function buildSyntheticIntents(
  stations: SeedStation[],
  count: number,
  seed: number,
  options?: { conflictingDirections?: boolean; disjointTimes?: boolean; strictDetour?: boolean }
): IntentEvaluationInput[] {
  const rng = createMulberry32(seed);
  const baseTime = new Date("2026-12-09T09:00:00.000Z").getTime();

  return Array.from({ length: count }, (_, idx) => {
    const st = stations[idx % Math.min(4, stations.length)];
    const clusterAngle = options?.conflictingDirections
      ? (idx % 4) * (Math.PI / 2)
      : (idx % 2 === 0 ? 0.45 : 0.65) + (rng() - 0.5) * 0.25;
    const distDeg = 0.02 + rng() * 0.025;
    const depOffsetMs = options?.disjointTimes
      ? idx * 25 * 60_000
      : Math.floor(rng() * 8) * 60_000;

    return {
      intentId: `sim-intent-${idx + 1}`,
      passengerUserId: `sim-user-${idx + 1}`,
      intentVersion: 1,
      dataMode: "SIMULATED",
      pickupStationId: `st-${st.stationCode}`,
      pickupStationCode: st.stationCode,
      pickupZoneId: `zone-${st.stationCode}-1`,
      pickupZoneCode: `${st.stationCode}-PZ1`,
      pickupLat: st.coordinates[1],
      pickupLng: st.coordinates[0],
      destinationLat: st.coordinates[1] + Math.sin(clusterAngle) * distDeg,
      destinationLng: st.coordinates[0] + Math.cos(clusterAngle) * distDeg,
      destinationDisplayArea: `Corridor Cluster ${(idx % 4) + 1}`,
      partySize: idx % 5 === 0 ? 2 : 1,
      requestedDepartureUtc: new Date(baseTime + depOffsetMs),
      departureFlexMinutes: 10,
      maxExtraDetourMinutes: options?.strictDetour ? 1 : 10,
      maxExtraDetourMeters: options?.strictDetour ? 200 : 2500,
      sharingOptIn: true,
    };
  });
}

function benchmarkWorkload(
  stations: SeedStation[],
  intentCount: number,
  seed: number
): PoolingScaleBenchmark {
  const intents = buildSyntheticIntents(stations, intentCount, seed);
  const routing = new SyntheticCorridorRoutingProvider();
  const durations: number[] = [];
  let lastMatched = 0;

  const iterations = 5;
  for (let it = 0; it < iterations; it += 1) {
    const t0 = performance.now();
    const res = runBatchComparison({
      scenarioName: `bench-${intentCount}`,
      intents,
      routingProvider: routing,
      assumedVehicleCapacity: 3,
    });
    durations.push(performance.now() - t0);
    lastMatched = res.heuristic.matchedParties;
  }

  durations.sort((a, b) => a - b);
  return {
    intentCount,
    iterations,
    p50Ms: Math.round(durations[Math.floor(durations.length * 0.5)] * 100) / 100,
    p95Ms:
      Math.round(
        durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))] * 100
      ) / 100,
    meanMs:
      Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 100) / 100,
    matchedParties: lastMatched,
  };
}

export function runPoolingSimulationSuite(seed = 4207): {
  seed: number;
  scenarios: PoolingScenarioMetrics[];
  benchmarks: PoolingScaleBenchmark[];
} {
  const stations = loadStations();
  const routing = new SyntheticCorridorRoutingProvider();
  const disabledRouting = new DisabledRoutingProvider();

  const scenarios: PoolingScenarioMetrics[] = [
    runBatchComparison({
      scenarioName: "compatible_corridor_wave",
      intents: buildSyntheticIntents(stations, 24, seed),
      routingProvider: routing,
      assumedVehicleCapacity: 3,
    }),
    runBatchComparison({
      scenarioName: "conflicting_directions",
      intents: buildSyntheticIntents(stations, 16, seed + 1, {
        conflictingDirections: true,
      }),
      routingProvider: routing,
      assumedVehicleCapacity: 3,
    }),
    runBatchComparison({
      scenarioName: "disjoint_departure_windows",
      intents: buildSyntheticIntents(stations, 12, seed + 2, { disjointTimes: true }),
      routingProvider: routing,
      assumedVehicleCapacity: 3,
    }),
    runBatchComparison({
      scenarioName: "strict_detour_caps",
      intents: buildSyntheticIntents(stations, 16, seed + 3, { strictDetour: true }),
      routingProvider: routing,
      assumedVehicleCapacity: 3,
    }),
    runBatchComparison({
      scenarioName: "missing_routing_fail_closed",
      intents: buildSyntheticIntents(stations, 12, seed + 4),
      routingProvider: disabledRouting,
      assumedVehicleCapacity: 3,
    }),
    runBatchComparison({
      scenarioName: "zero_vehicle_capacity_fail_closed",
      intents: buildSyntheticIntents(stations, 12, seed + 5),
      routingProvider: routing,
      assumedVehicleCapacity: 0,
    }),
  ];

  const benchmarks: PoolingScaleBenchmark[] = [
    benchmarkWorkload(stations, 100, seed + 10),
    benchmarkWorkload(stations, 1000, seed + 11),
  ];

  return { seed, scenarios, benchmarks };
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  console.log(JSON.stringify(runPoolingSimulationSuite(4207), null, 2));
}
