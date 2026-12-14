import { performance } from "node:perf_hooks";
import { haversineDistanceMeters } from "../src/services/geospatial.service.js";
import { computeGroupFareAllocation, computeSoloFareEstimatePaise } from "../src/modules/pooling/fareEngine.service.js";

interface SimDriver {
  id: string;
  vehicleId: string;
  seats: number;
  lat: number;
  lng: number;
  eligible: boolean;
  committedStation: string;
  busy: boolean;
}

interface SimRequest {
  id: string;
  station: string;
  zoneLat: number;
  zoneLng: number;
  requiredSeats: number;
  type: "individual" | "pooled";
  validHold: boolean;
  hasRoute: boolean;
}

function createMulberry32(seed: number) {
  let a = seed;
  return () => {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rankDriverCandidates(
  req: SimRequest,
  drivers: SimDriver[],
  policy: "nearest_baseline" | "weighted_phase8"
): SimDriver | null {
  const maxDeadhead = 5500;
  const eligible = drivers.filter(
    (d) =>
      d.eligible &&
      !d.busy &&
      d.seats >= req.requiredSeats &&
      haversineDistanceMeters(d.lat, d.lng, req.zoneLat, req.zoneLng) <= maxDeadhead
  );
  if (eligible.length === 0) return null;

  if (policy === "nearest_baseline") {
    eligible.sort(
      (a, b) =>
        haversineDistanceMeters(a.lat, a.lng, req.zoneLat, req.zoneLng) -
        haversineDistanceMeters(b.lat, b.lng, req.zoneLat, req.zoneLng)
    );
    return eligible[0];
  }

  eligible.sort((a, b) => {
    const da = haversineDistanceMeters(a.lat, a.lng, req.zoneLat, req.zoneLng);
    const db = haversineDistanceMeters(b.lat, b.lng, req.zoneLat, req.zoneLng);
    const scoreA =
      (1 - da / maxDeadhead) * 0.6 +
      (1 - (a.seats - req.requiredSeats) / 6) * 0.25 +
      (a.committedStation === req.station ? 0.15 : 0.05);
    const scoreB =
      (1 - db / maxDeadhead) * 0.6 +
      (1 - (b.seats - req.requiredSeats) / 6) * 0.25 +
      (b.committedStation === req.station ? 0.15 : 0.05);
    if (scoreB !== scoreA) return scoreB - scoreA;
    return da - db;
  });
  return eligible[0];
}

function runScenarioBatch(
  name: string,
  requests: SimRequest[],
  driversTemplate: SimDriver[],
  policy: "nearest_baseline" | "weighted_phase8"
) {
  const drivers = driversTemplate.map((d) => ({ ...d, busy: false }));
  const assignedDriverIds = new Set<string>();
  const assignedVehicleIds = new Set<string>();
  let matchedCount = 0;
  let totalDeadheadMeters = 0;
  let totalUtilizationRatio = 0;
  let doubleLockViolations = 0;

  for (const r of requests) {
    if (!r.validHold || !r.hasRoute) continue;
    const picked = rankDriverCandidates(r, drivers, policy);
    if (!picked) continue;
    if (assignedDriverIds.has(picked.id) || assignedVehicleIds.has(picked.vehicleId)) {
      doubleLockViolations += 1;
      continue;
    }
    picked.busy = true;
    assignedDriverIds.add(picked.id);
    assignedVehicleIds.add(picked.vehicleId);
    matchedCount += 1;
    totalDeadheadMeters += Math.round(
      haversineDistanceMeters(picked.lat, picked.lng, r.zoneLat, r.zoneLng)
    );
    totalUtilizationRatio += r.requiredSeats / Math.max(1, picked.seats);
  }

  return {
    scenario: name,
    policy,
    totalRequests: requests.length,
    matchedCount,
    matchRate: requests.length > 0 ? Number((matchedCount / requests.length).toFixed(3)) : 0,
    avgDeadheadMeters: matchedCount > 0 ? Math.round(totalDeadheadMeters / matchedCount) : 0,
    avgSeatUtilization:
      matchedCount > 0 ? Number((totalUtilizationRatio / matchedCount).toFixed(3)) : 0,
    doubleLockViolations,
  };
}

export function runRideSimulationSuite(seed = 4208) {
  const rand = createMulberry32(seed);
  const makeCorridorDrivers = (count: number, eligibleRatio = 0.85): SimDriver[] =>
    Array.from({ length: count }, (_, i) => ({
      id: `drv-${i}`,
      vehicleId: `veh-${i}`,
      seats: i % 4 === 0 ? 5 : 3,
      lat: 12.978 + rand() * 0.02,
      lng: 77.638 + rand() * 0.11,
      eligible: rand() < eligibleRatio,
      committedStation: i % 2 === 0 ? "IDN" : "WHTM",
      busy: false,
    }));

  const makeRequests = (count: number, opts?: { validHold?: boolean; hasRoute?: boolean }): SimRequest[] =>
    Array.from({ length: count }, (_, i) => ({
      id: `req-${i}`,
      station: i % 2 === 0 ? "IDN" : "WHTM",
      zoneLat: 12.9783 + (i % 4) * 0.004,
      zoneLng: 77.6386 + (i % 4) * 0.02,
      requiredSeats: (i % 2) + 1,
      type: i % 3 === 0 ? "pooled" : "individual",
      validHold: opts?.validHold ?? true,
      hasRoute: opts?.hasRoute ?? true,
    }));

  const drivers30 = makeCorridorDrivers(30);
  const reqs24 = makeRequests(24);
  const soloFareCheck = computeSoloFareEstimatePaise({
    distanceMeters: 4500,
    durationMinutes: 15,
    policy: {
      versionTag: "sim",
      provenance: "SIMULATED",
      isFictionalSimulationTariff: true,
      baseFarePaise: 3000,
      baseDistanceMeters: 1500,
      perKmRatePaise: 1500,
      perMinuteDurationPaise: 0,
      sharedBaseFactorBps: 10000,
      attributionMethod: "segment_seat_proportional",
    },
  });
  const poolFareCheck = computeGroupFareAllocation({
    totalRouteDistanceMeters: 5200,
    totalRouteDurationMinutes: 18,
    policy: {
      versionTag: "sim",
      provenance: "SIMULATED",
      isFictionalSimulationTariff: true,
      baseFarePaise: 3000,
      baseDistanceMeters: 1500,
      perKmRatePaise: 1500,
      perMinuteDurationPaise: 0,
      sharedBaseFactorBps: 10000,
      attributionMethod: "segment_seat_proportional",
    },
    segments: [
      { fromIndex: 0, toIndex: 1, distanceMeters: 4200, durationMinutes: 14 },
      { fromIndex: 1, toIndex: 2, distanceMeters: 1000, durationMinutes: 4 },
    ],
    parties: [
      { intentIndex: 0, partySize: 1, pickupStopIndex: 0, dropOffStopIndex: 1, soloComparablePaise: 7050 },
      { intentIndex: 1, partySize: 1, pickupStopIndex: 0, dropOffStopIndex: 2, soloComparablePaise: 8550 },
    ],
  });

  const scenarios = [
    runScenarioBatch("corridor_mixed_wave", reqs24, drivers30, "nearest_baseline"),
    runScenarioBatch("corridor_mixed_wave", reqs24, drivers30, "weighted_phase8"),
    runScenarioBatch("driver_scarcity_contention", makeRequests(40), makeCorridorDrivers(12), "weighted_phase8"),
    runScenarioBatch("stale_pool_hold_fail_closed", makeRequests(12, { validHold: false }), drivers30, "weighted_phase8"),
    runScenarioBatch("missing_route_fail_closed", makeRequests(12, { hasRoute: false }), drivers30, "weighted_phase8"),
    runScenarioBatch("no_eligible_drivers_fail_closed", makeRequests(10), makeCorridorDrivers(10, 0), "weighted_phase8"),
  ];

  const benchmarkWorkload = (n: number) => {
    const dPool = makeCorridorDrivers(n);
    const rPool = makeRequests(Math.min(n, 200));
    const samples: number[] = [];
    for (let it = 0; it < 5; it++) {
      const t0 = performance.now();
      runScenarioBatch(`bench_${n}`, rPool, dPool, "weighted_phase8");
      samples.push(Number((performance.now() - t0).toFixed(2)));
    }
    const sorted = [...samples].sort((a, b) => a - b);
    const meanMs = Number((samples.reduce((a, b) => a + b, 0) / samples.length).toFixed(2));
    return {
      fleetSize: n,
      requestWave: rPool.length,
      iterations: 5,
      p50Ms: sorted[Math.floor(sorted.length * 0.5)],
      p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
      meanMs,
    };
  };

  return {
    seed,
    mode: "SIMULATED",
    disclaimer:
      "Synthetic Phase 8 dispatch benchmark only — measures server assignment invariants and CPU timing, not Bengaluru field outcomes.",
    fareConservationVerified:
      poolFareCheck.conservationVerified &&
      poolFareCheck.sumParticipantPaise === poolFareCheck.groupTotalPaise &&
      soloFareCheck.totalPaise === 7500,
    scenarios,
    benchmarks: [benchmarkWorkload(100), benchmarkWorkload(1000)],
  };
}

if (process.argv[1]?.includes("simulate-rides")) {
  const report = runRideSimulationSuite(4208);
  console.log(JSON.stringify(report, null, 2));
}
