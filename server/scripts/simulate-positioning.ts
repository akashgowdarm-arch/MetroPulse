import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import type { IPositioningPolicyWeights } from "../src/models/PositioningPolicyVersion.model.js";
import {
  scoreCandidateZones,
  type ZoneScoringInput,
} from "../src/modules/positioning/positioningScoring.service.js";
import type { StationSupplyDTO } from "../src/modules/positioning/supplySnapshot.service.js";
import { haversineDistanceMeters } from "../src/services/geospatial.service.js";

interface SeedStation {
  stationCode: string;
  canonicalName: string;
  corridorOrder: number;
  coordinates: [number, number];
}

interface SyntheticDriver {
  driverId: string;
  lat: number;
  lng: number;
  seats: number;
  fresh: boolean;
  uncertain: boolean;
}

export interface ScenarioEvaluationResult {
  scenarioName: string;
  dataMode: "SIMULATED" | "REAL";
  driverCount: number;
  eligibleFreshCount: number;
  baseline: {
    policy: "nearest_station_greedy";
    assignedDrivers: number;
    overAllocatedZoneEvents: number;
    totalDeadheadKm: number;
    maxZoneConcentrationShare: number;
    stationShortageProxyRequests: number;
  };
  heuristic: {
    policy: "capacity_aware_heuristic";
    assignedDrivers: number;
    stayPutDrivers: number;
    overAllocatedZoneEvents: number;
    totalDeadheadKm: number;
    maxZoneConcentrationShare: number;
    stationShortageProxyRequests: number;
  };
  elapsedMs: number;
}

export interface BenchmarkScaleResult {
  driverCount: number;
  iterations: number;
  p50Ms: number;
  p95Ms: number;
  meanMs: number;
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

function loadCorridorStations(): SeedStation[] {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  const jsonPath = path.resolve(
    thisDir,
    "../src/data/bmrclPurpleCorridor.json"
  );
  const raw = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as {
    stations: Array<{
      stationCode: string;
      canonicalName: string;
      corridorOrder: number;
      location: { type: "Point"; coordinates: [number, number] };
    }>;
  };
  return raw.stations.map((s) => ({
    stationCode: s.stationCode,
    canonicalName: s.canonicalName,
    corridorOrder: s.corridorOrder,
    coordinates: s.location.coordinates,
  }));
}

function buildZonesFromStations(
  stations: SeedStation[],
  capacityPerZone: number,
  reviewStatus: "candidate" | "field_verified" = "candidate"
): ZoneScoringInput[] {
  return stations.map((s, idx) => ({
    _id: `zone-${idx + 1}`,
    zoneCode: `${s.stationCode}-PZ1`,
    stationId: `station-${idx + 1}`,
    stationCode: s.stationCode,
    name: `${s.canonicalName} Feeder Bay`,
    location: {
      type: "Point",
      coordinates: [s.coordinates[0] + 0.0008, s.coordinates[1] + 0.0005],
    },
    vehicleSuitability: ["auto_rickshaw", "electric_auto", "shared_shuttle"],
    capacity: reviewStatus === "field_verified" ? capacityPerZone : null,
    parkingPermissions: reviewStatus === "field_verified" ? "Verified feeder bay" : null,
    reviewStatus,
    operationalStatus: reviewStatus === "field_verified" ? "active" : "candidate",
  }));
}

const DEFAULT_WEIGHTS: IPositioningPolicyWeights = {
  demandGap: 0.45,
  zoneQuality: 0.2,
  capacityHeadroom: 0.2,
  travelPenalty: 0.15,
  stayPutBias: 0.08,
};

function computeSupplySnapshotsInMemory(params: {
  stations: SeedStation[];
  drivers: SyntheticDriver[];
  demandRequestsByStation: Map<string, number | null>;
  activeCommitmentsByZone: Map<string, number>;
  dataMode: "SIMULATED" | "REAL";
  serviceRate15m: number | null;
}): StationSupplyDTO[] {
  const presentVehiclesByStation = new Map<string, number>();
  const presentSeatsByStation = new Map<string, number>();

  for (const drv of params.drivers) {
    if (!drv.fresh || drv.uncertain) continue;
    let bestCode: string | null = null;
    let bestDist = Infinity;
    for (const st of params.stations) {
      const dist = haversineDistanceMeters(
        drv.lat,
        drv.lng,
        st.coordinates[1],
        st.coordinates[0]
      );
      if (dist <= 1500 && dist < bestDist) {
        bestDist = dist;
        bestCode = st.stationCode;
      }
    }
    if (bestCode) {
      presentVehiclesByStation.set(
        bestCode,
        (presentVehiclesByStation.get(bestCode) ?? 0) + 1
      );
      presentSeatsByStation.set(
        bestCode,
        (presentSeatsByStation.get(bestCode) ?? 0) + drv.seats
      );
    }
  }

  return params.stations.map((st, idx) => {
    const presentVehicles = presentVehiclesByStation.get(st.stationCode) ?? 0;
    const presentSeats = presentSeatsByStation.get(st.stationCode) ?? 0;
    const zoneCode = `${st.stationCode}-PZ1`;
    const incoming = params.activeCommitmentsByZone.get(zoneCode) ?? 0;
    const demand = params.demandRequestsByStation.get(st.stationCode) ?? null;
    const estServiceCap =
      params.serviceRate15m !== null
        ? Math.round((presentVehicles + incoming) * params.serviceRate15m * 100) / 100
        : null;
    const gap =
      demand !== null && estServiceCap !== null
        ? Math.round((demand - estServiceCap) * 100) / 100
        : null;
    return {
      stationId: `station-${idx + 1}`,
      stationCode: st.stationCode,
      stationName: st.canonicalName,
      corridorOrder: st.corridorOrder,
      location: { type: "Point", coordinates: st.coordinates },
      horizonMinutes: 15,
      windowStartUtc: "2026-12-08T09:00:00.000Z",
      asOfUtc: "2026-12-08T09:00:00.000Z",
      dataMode: params.dataMode,
      presentVehicles,
      presentSeats,
      incomingCommittedVehicles: incoming,
      incomingCommittedSeats: incoming * 3,
      excludedStaleCount: 0,
      excludedUnverifiedCount: 0,
      excludedUncertainLocationCount: 0,
      coverageStatus: params.dataMode === "SIMULATED" ? "observed_population" : "unknown",
      coverageNote: "Synthetic scenario benchmark",
      comparableDemandRequests: demand,
      demandPredictionInterval: null,
      demandCategory: demand === null ? "unavailable" : demand >= 12 ? "high" : "moderate",
      demandProvenance: params.dataMode,
      assumedRequestsServedPerVehicle: params.serviceRate15m,
      estimatedRequestServingCapacity: estServiceCap,
      demandGapRequests: gap,
      unit: "requests_vs_estimated_service_capacity",
      zoneSummary: {
        totalZones: 1,
        fieldVerifiedActiveZones: 0,
        activeCommitmentsByZone: incoming > 0 ? { [zoneCode]: incoming } : {},
      },
    };
  });
}

function evaluateScenario(params: {
  scenarioName: string;
  stations: SeedStation[];
  zones: ZoneScoringInput[];
  drivers: SyntheticDriver[];
  demandByStation: Map<string, number | null>;
  dataMode: "SIMULATED" | "REAL";
  simulatedZoneDefaultCapacity: number;
  serviceRate15m: number | null;
}): ScenarioEvaluationResult {
  const start = performance.now();
  const freshDrivers = params.drivers.filter((d) => d.fresh && !d.uncertain);

  // Baseline: greedy nearest station within 4500m, ignoring capacity headroom and oversupply
  const baselineZoneCounts = new Map<string, number>();
  let baselineOverAllocated = 0;
  let baselineDeadheadMeters = 0;
  let baselineAssigned = 0;

  for (const drv of freshDrivers) {
    let nearestZone: ZoneScoringInput | null = null;
    let nearestDist = Infinity;
    for (const z of params.zones) {
      const dist = haversineDistanceMeters(
        drv.lat,
        drv.lng,
        z.location.coordinates[1],
        z.location.coordinates[0]
      );
      if (dist <= 4500 && dist < nearestDist) {
        nearestDist = dist;
        nearestZone = z;
      }
    }
    if (nearestZone) {
      baselineAssigned += 1;
      baselineDeadheadMeters += nearestDist;
      const nextCount = (baselineZoneCounts.get(nearestZone.zoneCode) ?? 0) + 1;
      baselineZoneCounts.set(nearestZone.zoneCode, nextCount);
      const effCap = nearestZone.capacity ?? params.simulatedZoneDefaultCapacity;
      if (nextCount > effCap) {
        baselineOverAllocated += 1;
      }
    }
  }

  // Heuristic: capacity-aware sequential coordination matching live Phase 6 algorithm
  const heuristicZoneCounts = new Map<string, number>();
  let heuristicOverAllocated = 0;
  let heuristicDeadheadMeters = 0;
  let heuristicAssigned = 0;
  let stayPutDrivers = 0;

  for (const drv of freshDrivers) {
    const supply = computeSupplySnapshotsInMemory({
      stations: params.stations,
      drivers: params.drivers,
      demandRequestsByStation: params.demandByStation,
      activeCommitmentsByZone: heuristicZoneCounts,
      dataMode: params.dataMode,
      serviceRate15m: params.serviceRate15m,
    });
    const scoring = scoreCandidateZones({
      dataMode: params.dataMode,
      horizonMinutes: 15,
      driverLat: drv.lat,
      driverLng: drv.lng,
      vehicleCategory: "auto_rickshaw",
      preferredStationCodes: [],
      preferredZoneCodes: [],
      maxDeadheadMeters: 4500,
      simulatedZoneDefaultCapacity: params.simulatedZoneDefaultCapacity,
      weights: DEFAULT_WEIGHTS,
      stationsSupply: supply,
      zones: params.zones,
      activeZoneCommitments: heuristicZoneCounts,
    });
    if (scoring.stayPutRecommended || scoring.candidates.length === 0) {
      stayPutDrivers += 1;
      continue;
    }
    const chosen = scoring.candidates[0];
    heuristicAssigned += 1;
    heuristicDeadheadMeters += chosen.straightLineDistanceMeters;
    const nextCount = (heuristicZoneCounts.get(chosen.zoneCode) ?? 0) + 1;
    heuristicZoneCounts.set(chosen.zoneCode, nextCount);
    if (nextCount > chosen.effectiveCapacity) {
      heuristicOverAllocated += 1;
    }
  }

  const calcShortage = (zoneCounts: Map<string, number>) => {
    const rate = params.serviceRate15m ?? 2.5;
    let totalShortage = 0;
    for (const st of params.stations) {
      const demand = params.demandByStation.get(st.stationCode);
      if (demand === null || demand === undefined) continue;
      const vehicles = zoneCounts.get(`${st.stationCode}-PZ1`) ?? 0;
      totalShortage += Math.max(0, demand - vehicles * rate);
    }
    return Math.round(totalShortage * 100) / 100;
  };

  const maxShare = (zoneCounts: Map<string, number>, total: number) => {
    if (total === 0) return 0;
    let maxVal = 0;
    for (const cnt of zoneCounts.values()) {
      if (cnt > maxVal) maxVal = cnt;
    }
    return Math.round((maxVal / total) * 1000) / 1000;
  };

  const elapsedMs = Math.round((performance.now() - start) * 100) / 100;

  return {
    scenarioName: params.scenarioName,
    dataMode: params.dataMode,
    driverCount: params.drivers.length,
    eligibleFreshCount: freshDrivers.length,
    baseline: {
      policy: "nearest_station_greedy",
      assignedDrivers: baselineAssigned,
      overAllocatedZoneEvents: baselineOverAllocated,
      totalDeadheadKm: Math.round((baselineDeadheadMeters / 1000) * 100) / 100,
      maxZoneConcentrationShare: maxShare(baselineZoneCounts, baselineAssigned),
      stationShortageProxyRequests: calcShortage(baselineZoneCounts),
    },
    heuristic: {
      policy: "capacity_aware_heuristic",
      assignedDrivers: heuristicAssigned,
      stayPutDrivers,
      overAllocatedZoneEvents: heuristicOverAllocated,
      totalDeadheadKm: Math.round((heuristicDeadheadMeters / 1000) * 100) / 100,
      maxZoneConcentrationShare: maxShare(heuristicZoneCounts, heuristicAssigned),
      stationShortageProxyRequests: calcShortage(heuristicZoneCounts),
    },
    elapsedMs,
  };
}

function benchmarkScale(
  stations: SeedStation[],
  zones: ZoneScoringInput[],
  driverCount: number,
  seed: number
): BenchmarkScaleResult {
  const rng = createMulberry32(seed);
  const drivers: SyntheticDriver[] = Array.from({ length: driverCount }, (_, i) => {
    const st = stations[i % stations.length];
    return {
      driverId: `bench-${i}`,
      lat: st.coordinates[1] + (rng() - 0.5) * 0.02,
      lng: st.coordinates[0] + (rng() - 0.5) * 0.02,
      seats: 3,
      fresh: true,
      uncertain: false,
    };
  });
  const demandByStation = new Map<string, number | null>(
    stations.map((s) => [s.stationCode, Math.round(6 + rng() * 14)])
  );
  const activeZones = new Map<string, number>();

  const durations: number[] = [];
  const iterations = 15;
  for (let iter = 0; iter < iterations; iter += 1) {
    const t0 = performance.now();
    const supply = computeSupplySnapshotsInMemory({
      stations,
      drivers,
      demandRequestsByStation: demandByStation,
      activeCommitmentsByZone: activeZones,
      dataMode: "SIMULATED",
      serviceRate15m: 2.5,
    });
    scoreCandidateZones({
      dataMode: "SIMULATED",
      horizonMinutes: 15,
      driverLat: drivers[0].lat,
      driverLng: drivers[0].lng,
      vehicleCategory: "auto_rickshaw",
      preferredStationCodes: [],
      preferredZoneCodes: [],
      maxDeadheadMeters: 4500,
      simulatedZoneDefaultCapacity: 6,
      weights: DEFAULT_WEIGHTS,
      stationsSupply: supply,
      zones,
      activeZoneCommitments: activeZones,
    });
    durations.push(performance.now() - t0);
  }

  durations.sort((a, b) => a - b);
  const p50Ms = Math.round(durations[Math.floor(durations.length * 0.5)] * 100) / 100;
  const p95Ms =
    Math.round(
      durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))] * 100
    ) / 100;
  const meanMs =
    Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 100) / 100;
  return { driverCount, iterations, p50Ms, p95Ms, meanMs };
}

export function runPositioningSimulationSuite(seed = 4206): {
  seed: number;
  scenarios: ScenarioEvaluationResult[];
  benchmarks: BenchmarkScaleResult[];
} {
  const stations = loadCorridorStations();
  const rng = createMulberry32(seed);
  const candidateZones = buildZonesFromStations(stations, 4, "candidate");

  // 1. Morning Peak Imbalance (excess drivers near Indiranagar/Halasuru, high demand eastbound KR Puram..Whitefield)
  const peakDemand = new Map<string, number | null>(
    stations.map((s) => [
      s.stationCode,
      s.corridorOrder >= 8 ? 14 : s.corridorOrder <= 4 ? 5 : 9,
    ])
  );
  const peakDrivers: SyntheticDriver[] = Array.from({ length: 24 }, (_, i) => {
    const anchor = stations[i < 16 ? i % 5 : 5 + (i % 6)];
    return {
      driverId: `peak-${i}`,
      lat: anchor.coordinates[1] + (rng() - 0.5) * 0.015,
      lng: anchor.coordinates[0] + (rng() - 0.5) * 0.015,
      seats: 3,
      fresh: true,
      uncertain: false,
    };
  });

  // 2. Sparse Supply (only 4 active drivers corridor-wide)
  const sparseDrivers: SyntheticDriver[] = [0, 5, 10, 15].map((idx, i) => ({
    driverId: `sparse-${i}`,
    lat: stations[idx].coordinates[1] + 0.002,
    lng: stations[idx].coordinates[0] + 0.002,
    seats: 3,
    fresh: true,
    uncertain: false,
  }));

  // 3. Crowded Station Herding (18 drivers clustered around Indiranagar with tight cap=4)
  const idn = stations[0];
  const crowdingDrivers: SyntheticDriver[] = Array.from({ length: 18 }, (_, i) => ({
    driverId: `herd-${i}`,
    lat: idn.coordinates[1] + (rng() - 0.5) * 0.008,
    lng: idn.coordinates[0] + (rng() - 0.5) * 0.008,
    seats: 3,
    fresh: true,
    uncertain: false,
  }));

  // 4. Stale GPS & Offline Churn
  const churnDrivers: SyntheticDriver[] = Array.from({ length: 12 }, (_, i) => ({
    driverId: `churn-${i}`,
    lat: stations[i % stations.length].coordinates[1],
    lng: stations[i % stations.length].coordinates[0],
    seats: 3,
    fresh: i % 2 === 0,
    uncertain: i % 3 === 0,
  }));

  // 5. Missing Forecast Fallback
  const missingDemand = new Map<string, number | null>(
    stations.map((s) => [s.stationCode, null])
  );

  const scenarios: ScenarioEvaluationResult[] = [
    evaluateScenario({
      scenarioName: "morning_peak_imbalance",
      stations,
      zones: candidateZones,
      drivers: peakDrivers,
      demandByStation: peakDemand,
      dataMode: "SIMULATED",
      simulatedZoneDefaultCapacity: 4,
      serviceRate15m: 2.5,
    }),
    evaluateScenario({
      scenarioName: "sparse_supply",
      stations,
      zones: candidateZones,
      drivers: sparseDrivers,
      demandByStation: peakDemand,
      dataMode: "SIMULATED",
      simulatedZoneDefaultCapacity: 4,
      serviceRate15m: 2.5,
    }),
    evaluateScenario({
      scenarioName: "crowded_station_herding",
      stations,
      zones: candidateZones,
      drivers: crowdingDrivers,
      demandByStation: peakDemand,
      dataMode: "SIMULATED",
      simulatedZoneDefaultCapacity: 4,
      serviceRate15m: 2.5,
    }),
    evaluateScenario({
      scenarioName: "stale_gps_and_offline_churn",
      stations,
      zones: candidateZones,
      drivers: churnDrivers,
      demandByStation: peakDemand,
      dataMode: "SIMULATED",
      simulatedZoneDefaultCapacity: 4,
      serviceRate15m: 2.5,
    }),
    evaluateScenario({
      scenarioName: "unverified_zones_real_mode",
      stations,
      zones: candidateZones,
      drivers: crowdingDrivers,
      demandByStation: peakDemand,
      dataMode: "REAL",
      simulatedZoneDefaultCapacity: 4,
      serviceRate15m: null,
    }),
    evaluateScenario({
      scenarioName: "missing_forecast_fallback",
      stations,
      zones: candidateZones,
      drivers: peakDrivers,
      demandByStation: missingDemand,
      dataMode: "SIMULATED",
      simulatedZoneDefaultCapacity: 4,
      serviceRate15m: 2.5,
    }),
  ];

  const benchmarks: BenchmarkScaleResult[] = [
    benchmarkScale(stations, candidateZones, 100, seed + 1),
    benchmarkScale(stations, candidateZones, 1000, seed + 2),
  ];

  return { seed, scenarios, benchmarks };
}

const isCliEntry =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCliEntry) {
  const report = runPositioningSimulationSuite(4206);
  console.log(JSON.stringify(report, null, 2));
}
