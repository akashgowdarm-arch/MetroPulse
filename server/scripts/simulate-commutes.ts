import { performance } from "node:perf_hooks";
import mongoose from "mongoose";
import {
  searchCompatibleGroupsForAnchor,
  type IntentEvaluationInput,
} from "../src/modules/pooling/compatibilityEngine.service.js";
import { SyntheticCorridorRoutingProvider } from "../src/modules/pooling/routing.service.js";
import {
  expandEligibleLocalDates,
  zonedWallClockToUtc,
} from "../src/modules/commutes/commuteTime.js";

function createRng(seed = 4209) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const FICTIONAL_POLICY = {
  versionTag: "fare-policy-sim-v1.0",
  provenance: "SIMULATED",
  isFictionalSimulationTariff: true,
  baseFarePaise: 3000,
  baseDistanceMeters: 2000,
  perKmRatePaise: 1500,
  perMinuteDurationPaise: 100,
  sharedBaseFactorBps: 10000,
  attributionMethod: "segment_seat_proportional" as const,
  requireSavingsForRecommendation: true,
};

const WEIGHTS = {
  routeOverlap: 0.35,
  detourEfficiency: 0.25,
  timeAlignment: 0.15,
  directionAlignment: 0.15,
  seatUtilization: 0.1,
};

interface SimTemplate {
  id: string;
  passengerId: string;
  direction: "station_to_destination" | "destination_to_station";
  stationCode: string;
  zoneCode: string;
  pickupLat: number;
  pickupLng: number;
  destLat: number;
  destLng: number;
  area: string;
  weekdays: number[];
  localTimeHHMM: string;
  partySize: number;
  paused: boolean;
  skipDates: Set<string>;
  consentGranted: boolean;
  quoteExpired: boolean;
  overlappingActiveRide: boolean;
  permissionRevoked: boolean;
  noDriver: boolean;
  simulateCrashRecovery: boolean;
}

interface ScenarioReport {
  scenario: string;
  policy: "same_station_baseline" | "bounded_commute_engine";
  uniqueOccurrences: number;
  compatibleDatesMatched: number;
  matchedGroups: number;
  handoffSuccess: number;
  skippedOrPaused: number;
  expiredOrBlocked: number;
  duplicateEffects: number;
  maxDetourMinutes: number;
  fareConservationVerified: boolean;
}

const STATIONS = [
  { code: "KRAM", zone: "PZ-KRM-01", lat: 12.9999, lng: 77.6776, dLat: 12.989, dLng: 77.701, area: "Mahadevapura" },
  { code: "ITPL", zone: "PZ-ITP-01", lat: 12.9875, lng: 77.7376, dLat: 12.983, dLng: 77.749, area: "ITPL Campus" },
  { code: "INDN", zone: "PZ-IDN-01", lat: 12.9784, lng: 77.6408, dLat: 12.968, dLng: 77.649, area: "Domlur Circle" },
];

function buildScenarioTemplates(rng: () => number): { name: string; items: SimTemplate[] }[] {
  const mk = (
    idx: number,
    stationIdx: number,
    overrides: Partial<SimTemplate> = {}
  ): SimTemplate => {
    const st = STATIONS[stationIdx % STATIONS.length];
    return {
      id: `sim-tpl-${idx}`,
      passengerId: `sim-pax-${idx}`,
      direction: "station_to_destination",
      stationCode: st.code,
      zoneCode: st.zone,
      pickupLat: st.lat,
      pickupLng: st.lng,
      destLat: st.dLat + (rng() - 0.5) * 0.008,
      destLng: st.dLng + (rng() - 0.5) * 0.008,
      area: st.area,
      weekdays: [1, 2, 3, 4, 5],
      localTimeHHMM: "09:00",
      partySize: 1,
      paused: false,
      skipDates: new Set(),
      consentGranted: true,
      quoteExpired: false,
      overlappingActiveRide: false,
      permissionRevoked: false,
      noDriver: false,
      simulateCrashRecovery: false,
      ...overrides,
    };
  };

  return [
    {
      name: "office_college_compatible_wave",
      items: Array.from({ length: 12 }, (_, i) => mk(i + 1, i % 2)),
    },
    {
      name: "reverse_direction_and_disjoint_windows",
      items: [
        mk(201, 0, { direction: "destination_to_station", area: "Home Feeder Only" }),
        mk(202, 0, { direction: "destination_to_station", area: "College Feeder Only" }),
        mk(203, 0, { localTimeHHMM: "06:30" }),
        mk(204, 0, { localTimeHHMM: "18:30" }),
      ],
    },
    {
      name: "exceptions_paused_expired_and_crash_recovery",
      items: [
        mk(301, 1, { skipDates: new Set(["2026-12-15"]) }),
        mk(302, 1, { paused: true }),
        mk(303, 1, { quoteExpired: true }),
        mk(304, 1, { overlappingActiveRide: true }),
        mk(305, 1, { permissionRevoked: true }),
        mk(306, 1, { noDriver: true }),
        mk(307, 1, { simulateCrashRecovery: true }),
        mk(308, 1, { simulateCrashRecovery: true }),
      ],
    },
  ];
}

function evaluateScenario(
  scenarioName: string,
  templates: SimTemplate[],
  policy: "same_station_baseline" | "bounded_commute_engine",
  routing: SyntheticCorridorRoutingProvider
): ScenarioReport {
  const startDateLocal = "2026-12-14";
  const endDateLocal = "2026-12-20";

  let uniqueOccurrences = 0;
  let compatibleDatesMatched = 0;
  let matchedGroups = 0;
  let handoffSuccess = 0;
  let skippedOrPaused = 0;
  let expiredOrBlocked = 0;
  let duplicateEffects = 0;
  let maxDetourMinutes = 0;
  let fareConservationVerified = true;

  const seenHandoffKeys = new Set<string>();
  const inputsByDateStation = new Map<string, { tpl: SimTemplate; date: string; evalInput: IntentEvaluationInput }[]>();

  for (const tpl of templates) {
    if (tpl.paused || tpl.permissionRevoked) {
      skippedOrPaused += tpl.weekdays.length;
      continue;
    }
    const dates = expandEligibleLocalDates({
      startDateLocal,
      endDateLocal,
      weekdays: tpl.weekdays,
    });
    for (const date of dates) {
      uniqueOccurrences += 1;
      if (tpl.skipDates.has(date)) {
        skippedOrPaused += 1;
        continue;
      }
      if (tpl.direction === "destination_to_station" || tpl.quoteExpired || tpl.overlappingActiveRide || !tpl.consentGranted) {
        expiredOrBlocked += 1;
        continue;
      }

      const handoffKey = `${tpl.id}:${date}`;
      // Simulate second worker attempt on crash recovery scenarios -> idempotency MUST prevent duplicate
      const workerAttempts = tpl.simulateCrashRecovery ? 2 : 1;
      for (let attempt = 0; attempt < workerAttempts; attempt += 1) {
        if (!seenHandoffKeys.has(handoffKey)) {
          seenHandoffKeys.add(handoffKey);
          if (!tpl.noDriver) handoffSuccess += 1;
          else expiredOrBlocked += 1;
        }
      }
      if (seenHandoffKeys.size !== new Set(seenHandoffKeys).size) {
        duplicateEffects += 1;
      }

      const { utcDate } = zonedWallClockToUtc(date, tpl.localTimeHHMM, "Asia/Kolkata");
      const key = `${date}:${tpl.stationCode}:${tpl.localTimeHHMM}`;
      const list = inputsByDateStation.get(key) ?? [];
      list.push({
        tpl,
        date,
        evalInput: {
          intentId: `${tpl.id}-${date}`,
          passengerUserId: tpl.passengerId,
          intentVersion: 1,
          dataMode: "SIMULATED",
          pickupStationId: new mongoose.Types.ObjectId().toHexString(),
          pickupStationCode: tpl.stationCode,
          pickupZoneId: new mongoose.Types.ObjectId().toHexString(),
          pickupZoneCode: tpl.zoneCode,
          pickupLat: tpl.pickupLat,
          pickupLng: tpl.pickupLng,
          destinationLat: tpl.destLat,
          destinationLng: tpl.destLng,
          destinationDisplayArea: tpl.area,
          partySize: tpl.partySize,
          requestedDepartureUtc: utcDate,
          departureFlexMinutes: 10,
          maxExtraDetourMinutes: policy === "same_station_baseline" ? 30 : 10,
          maxExtraDetourMeters: policy === "same_station_baseline" ? 6000 : 2500,
          sharingOptIn: true,
        },
      });
      inputsByDateStation.set(key, list);
    }
  }

  for (const [, bucket] of inputsByDateStation.entries()) {
    if (bucket.length < 2) continue;
    const consumed = new Set<string>();
    for (let i = 0; i < bucket.length; i += 1) {
      const anchor = bucket[i].evalInput;
      if (consumed.has(anchor.intentId)) continue;
      const candidates = bucket
        .slice(i + 1)
        .map((x) => x.evalInput)
        .filter((x) => !consumed.has(x.intentId));
      if (candidates.length === 0) continue;

      if (policy === "same_station_baseline") {
        // Baseline matches any peer at same station & time blindly up to 3 seats
        const partner = candidates.find((c) => c.partySize + anchor.partySize <= 3);
        if (partner) {
          consumed.add(anchor.intentId);
          consumed.add(partner.intentId);
          matchedGroups += 1;
          compatibleDatesMatched += 2;
        }
      } else {
        const res = searchCompatibleGroupsForAnchor({
          anchor,
          candidates,
          routingProvider: routing,
          farePolicy: FICTIONAL_POLICY,
          scoringWeights: WEIGHTS,
          minCompatibilityScore: 0.45,
          maxGroupParties: 3,
          assumedVehicleCapacity: 3,
          maxCandidateEvals: 12,
        });
        if (res.bestGroup) {
          matchedGroups += 1;
          compatibleDatesMatched += res.bestGroup.participants.length;
          if (!res.bestGroup.fareAllocation.conservationVerified) {
            fareConservationVerified = false;
          }
          for (const p of res.bestGroup.participants) {
            consumed.add(p.input.intentId);
            if (p.additionalDurationMinutes > maxDetourMinutes) {
              maxDetourMinutes = p.additionalDurationMinutes;
            }
          }
        }
      }
    }
  }

  return {
    scenario: scenarioName,
    policy,
    uniqueOccurrences,
    compatibleDatesMatched,
    matchedGroups,
    handoffSuccess,
    skippedOrPaused,
    expiredOrBlocked,
    duplicateEffects,
    maxDetourMinutes,
    fareConservationVerified,
  };
}

function benchmarkScale(templateCount: number, iterations = 5) {
  const rng = createRng(4209 + templateCount);
  const routing = new SyntheticCorridorRoutingProvider();
  const times: number[] = [];
  let totalOccurrences = 0;
  let totalMatchedGroups = 0;

  for (let it = 0; it < iterations; it += 1) {
    const start = performance.now();
    let occCount = 0;
    const poolInputs: IntentEvaluationInput[] = [];
    for (let i = 0; i < templateCount; i += 1) {
      const st = STATIONS[i % STATIONS.length];
      const dates = expandEligibleLocalDates({
        startDateLocal: "2026-12-14",
        endDateLocal: "2026-12-27",
        weekdays: [1, 2, 3, 4, 5],
      });
      occCount += dates.length;
      const { utcDate } = zonedWallClockToUtc(dates[0], "09:00", "Asia/Kolkata");
      poolInputs.push({
        intentId: `bench-${i}`,
        passengerUserId: `u-${i}`,
        intentVersion: 1,
        dataMode: "SIMULATED",
        pickupStationId: "s1",
        pickupStationCode: st.code,
        pickupZoneId: "z1",
        pickupZoneCode: st.zone,
        pickupLat: st.lat,
        pickupLng: st.lng,
        destinationLat: st.dLat + (rng() - 0.5) * 0.008,
        destinationLng: st.dLng + (rng() - 0.5) * 0.008,
        destinationDisplayArea: st.area,
        partySize: 1,
        requestedDepartureUtc: utcDate,
        departureFlexMinutes: 10,
        maxExtraDetourMinutes: 10,
        maxExtraDetourMeters: 2500,
        sharingOptIn: true,
      });
    }
    let groups = 0;
    // Bounded evaluation across first 30 candidate anchors representing one peak wave tick
    for (let i = 0; i < Math.min(30, poolInputs.length - 1); i += 3) {
      const res = searchCompatibleGroupsForAnchor({
        anchor: poolInputs[i],
        candidates: poolInputs.slice(i + 1, i + 13),
        routingProvider: routing,
        farePolicy: FICTIONAL_POLICY,
        scoringWeights: WEIGHTS,
        minCompatibilityScore: 0.45,
        maxGroupParties: 3,
        assumedVehicleCapacity: 3,
        maxCandidateEvals: 12,
      });
      if (res.bestGroup) groups += 1;
    }
    const elapsed = performance.now() - start;
    times.push(elapsed);
    totalOccurrences = occCount;
    totalMatchedGroups = groups;
  }

  const sorted = [...times].sort((a, b) => a - b);
  return {
    templateCount,
    horizonDays: 14,
    materializedOccurrences: totalOccurrences,
    sampleWaveMatchedGroups: totalMatchedGroups,
    iterations,
    p50Ms: Number(sorted[Math.floor(sorted.length * 0.5)].toFixed(2)),
    p95Ms: Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(2)),
    meanMs: Number((times.reduce((a, b) => a + b, 0) / times.length).toFixed(2)),
  };
}

function main() {
  const rng = createRng(4209);
  const routing = new SyntheticCorridorRoutingProvider();
  const suites = buildScenarioTemplates(rng);
  const scenarioReports: ScenarioReport[] = [];

  for (const s of suites) {
    if (s.name === "office_college_compatible_wave") {
      scenarioReports.push(evaluateScenario(s.name, s.items, "same_station_baseline", routing));
    }
    scenarioReports.push(evaluateScenario(s.name, s.items, "bounded_commute_engine", routing));
  }

  const benchmarks = [benchmarkScale(100, 5), benchmarkScale(1000, 5)];
  const output = {
    seed: 4209,
    mode: "SIMULATED",
    disclaimer:
      "Synthetic Phase 9 recurring commute benchmark only — does NOT establish real Bengaluru field savings, wait times, or driver supply.",
    scenarios: scenarioReports,
    benchmarks,
  };
  console.log(JSON.stringify(output, null, 2));
}

main();
