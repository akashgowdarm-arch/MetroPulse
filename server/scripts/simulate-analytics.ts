import { performance } from "node:perf_hooks";
import {
  applyKAnonymityWithComplementarySuppression,
  computeBaselineComparison,
  reduceDriverAvailabilityAndUtilization,
  reduceEstimatedFareActivity,
  reduceForecastEvaluation,
  reduceReliabilityAndPoolingMetrics,
  splitWindowByIstDay,
} from "../src/modules/analytics/analyticsReducers.service.js";
import { ANALYTICS_DEFINITION_VERSION } from "../src/modules/analytics/metricDictionary.service.js";

function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function main() {
  const seed = 4211;
  const rng = createRng(seed);

  // 1. Golden hand-calculated fixture:
  // 60m online interval [10:00Z, 11:00Z)
  // 15m repositioning [10:00Z, 10:15Z)
  // 20m occupied pooled ride [10:15Z, 10:35Z) with 2 overlapping participants (3334+3334+3333 = 10001p)
  // 25m eligible idle [10:35Z, 11:00Z)
  const wStart = new Date("2026-12-09T09:00:00.000Z");
  const wEnd = new Date("2026-12-09T12:00:00.000Z");

  const goldenActivity = reduceDriverAvailabilityAndUtilization({
    segments: [
      {
        id: "seg-1",
        driverProfileId: "drv-1",
        status: "repositioning",
        dataMode: "SIMULATED",
        startedAtUtc: new Date("2026-12-09T10:00:00.000Z"),
        endedAtUtc: new Date("2026-12-09T10:15:00.000Z"),
      },
      {
        id: "seg-2",
        driverProfileId: "drv-1",
        status: "available",
        dataMode: "SIMULATED",
        startedAtUtc: new Date("2026-12-09T10:15:00.000Z"),
        endedAtUtc: new Date("2026-12-09T11:00:00.000Z"),
      },
      // Duplicate overlapping available segment must not double covered time
      {
        id: "seg-dup",
        driverProfileId: "drv-1",
        status: "available",
        dataMode: "SIMULATED",
        startedAtUtc: new Date("2026-12-09T10:20:00.000Z"),
        endedAtUtc: new Date("2026-12-09T10:40:00.000Z"),
      },
    ],
    rides: [
      {
        id: "ride-10001",
        rideRequestId: "req-10001",
        driverProfileId: "drv-1",
        dataMode: "SIMULATED",
        rideType: "pooled",
        pickupStationCode: "IDN",
        status: "completed",
        requiredSeats: 3,
        vehicleSeatingCapacity: 3,
        totalEstimatedFarePaise: 10001,
        farePolicyVersionTag: "fare-v1",
        assignedAtUtc: new Date("2026-12-09T10:12:00.000Z"),
        startedAtUtc: new Date("2026-12-09T10:15:00.000Z"),
        completedAtUtc: new Date("2026-12-09T10:35:00.000Z"),
      },
    ],
    participants: [
      {
        id: "p1",
        rideId: "ride-10001",
        rideRequestId: "req-10001",
        passengerUserId: "u1",
        dataMode: "SIMULATED",
        partySize: 1,
        estimatedFarePaise: 3334,
        soloComparablePaise: 4200,
        status: "dropped_off",
        confirmedAtUtc: new Date("2026-12-09T10:10:00.000Z"),
        boardedAtUtc: new Date("2026-12-09T10:15:00.000Z"),
        droppedOffAtUtc: new Date("2026-12-09T10:32:00.000Z"),
      },
      {
        id: "p2",
        rideId: "ride-10001",
        rideRequestId: "req-10001",
        passengerUserId: "u2",
        dataMode: "SIMULATED",
        partySize: 1,
        estimatedFarePaise: 3334,
        soloComparablePaise: 4200,
        status: "dropped_off",
        confirmedAtUtc: new Date("2026-12-09T10:10:00.000Z"),
        boardedAtUtc: new Date("2026-12-09T10:16:00.000Z"),
        droppedOffAtUtc: new Date("2026-12-09T10:35:00.000Z"),
      },
      {
        id: "p3",
        rideId: "ride-10001",
        rideRequestId: "req-10001",
        passengerUserId: "u3",
        dataMode: "SIMULATED",
        partySize: 1,
        estimatedFarePaise: 3333,
        soloComparablePaise: 4100,
        status: "dropped_off",
        confirmedAtUtc: new Date("2026-12-09T10:11:00.000Z"),
        boardedAtUtc: new Date("2026-12-09T10:17:00.000Z"),
        droppedOffAtUtc: new Date("2026-12-09T10:35:00.000Z"),
      },
    ],
    windowStartUtc: wStart,
    windowEndUtc: wEnd,
    cutoffUtc: new Date("2026-12-09T12:00:00.000Z"),
  });

  const goldenFare = reduceEstimatedFareActivity({
    rides: [
      {
        id: "ride-10001",
        rideRequestId: "req-10001",
        driverProfileId: "drv-1",
        dataMode: "SIMULATED",
        rideType: "pooled",
        pickupStationCode: "IDN",
        status: "completed",
        requiredSeats: 3,
        vehicleSeatingCapacity: 3,
        totalEstimatedFarePaise: 10001,
        farePolicyVersionTag: "fare-v1",
        assignedAtUtc: new Date("2026-12-09T10:12:00.000Z"),
        completedAtUtc: new Date("2026-12-09T10:35:00.000Z"),
      },
    ],
    coveredOnlineSeconds: goldenActivity.coveredOnlineSeconds,
    windowStartUtc: wStart,
    windowEndUtc: wEnd,
  });

  // 2. IST Midnight crossing check: 23:50 IST (18:20Z) -> 00:10 IST next day (18:40Z)
  const midStart = new Date("2026-12-09T18:00:00.000Z");
  const midEnd = new Date("2026-12-09T19:00:00.000Z");
  const istDays = splitWindowByIstDay(midStart, midEnd);
  const midnightSplitSeconds = istDays.map((b) =>
    reduceDriverAvailabilityAndUtilization({
      segments: [
        {
          id: "seg-mid",
          driverProfileId: "drv-mid",
          status: "available",
          dataMode: "SIMULATED",
          startedAtUtc: new Date("2026-12-09T18:20:00.000Z"),
          endedAtUtc: new Date("2026-12-09T18:40:00.000Z"),
        },
      ],
      rides: [],
      participants: [],
      windowStartUtc: b.startUtc,
      windowEndUtc: b.endUtc,
      cutoffUtc: new Date("2026-12-09T20:00:00.000Z"),
    }).coveredOnlineSeconds
  );

  // 3. K-anonymity + complementary suppression
  const suppressedBuckets = applyKAnonymityWithComplementarySuppression(
    [
      { key: "IDN", distinctSubjectsCount: 3, payload: 10 },
      { key: "BYPH", distinctSubjectsCount: 5, payload: 22 },
      { key: "WHTM", distinctSubjectsCount: 8, payload: 35 },
    ],
    5
  );

  // 4. Forecast evaluation + future contamination guard + zero baseline diff check
  const fcstEval = reduceForecastEvaluation([
    {
      stationCode: "IDN",
      horizonMinutes: 15,
      dataMode: "SIMULATED",
      originUtc: new Date("2026-12-09T08:00:00.000Z"),
      targetWindowEndUtc: new Date("2026-12-09T08:15:00.000Z"),
      forecastComputedAtUtc: new Date("2026-12-09T08:00:00.000Z"),
      expectedRequests: 10,
      lowerBound: 7,
      upperBound: 13,
      intervalAvailable: true,
      actualRideRequestsCount: 8,
    },
    {
      stationCode: "IDN",
      horizonMinutes: 15,
      dataMode: "SIMULATED",
      originUtc: new Date("2026-12-09T08:15:00.000Z"),
      targetWindowEndUtc: new Date("2026-12-09T08:30:00.000Z"),
      forecastComputedAtUtc: new Date("2026-12-09T08:20:00.000Z"), // Issued mid-window -> excluded
      expectedRequests: 99,
      lowerBound: 90,
      upperBound: 105,
      intervalAvailable: true,
      actualRideRequestsCount: 10,
    },
  ]);

  const zeroBaselineDiff = computeBaselineComparison({
    metricId: "completed_ride_estimated_fare_total_paise",
    metricVersion: ANALYTICS_DEFINITION_VERSION,
    dataMode: "SIMULATED",
    baselineValue: 0,
    comparisonValue: 10001,
    baselineSamples: 0,
    comparisonSamples: 1,
  });

  // 5. Scale benchmark (100 drivers / 2,000 events and 1,000 drivers / 20,000 events)
  const runScale = (driverCount: number, eventCount: number, iterations: number) => {
    const segs = Array.from({ length: eventCount }, (_, idx) => {
      const startMin = Math.floor(rng() * 600);
      return {
        id: `seg-${idx}`,
        driverProfileId: `drv-${idx % driverCount}`,
        status: (idx % 4 === 0 ? "repositioning" : "available") as "available" | "repositioning",
        dataMode: "SIMULATED" as const,
        startedAtUtc: new Date(wStart.getTime() + startMin * 60_000),
        endedAtUtc: new Date(wStart.getTime() + (startMin + 25) * 60_000),
      };
    });
    const rides = Array.from({ length: Math.floor(eventCount / 2) }, (_, idx) => ({
      id: `r-${idx}`,
      rideRequestId: `rq-${idx}`,
      driverProfileId: `drv-${idx % driverCount}`,
      dataMode: "SIMULATED" as const,
      rideType: (idx % 3 === 0 ? "pooled" : "solo") as "solo" | "pooled",
      pickupStationCode: "IDN",
      status: "completed" as const,
      requiredSeats: 1,
      vehicleSeatingCapacity: 3,
      totalEstimatedFarePaise: 3200 + (idx % 500),
      farePolicyVersionTag: "fare-v1",
      assignedAtUtc: new Date(wStart.getTime() + (idx % 500) * 60_000),
      startedAtUtc: new Date(wStart.getTime() + (idx % 500) * 60_000),
      completedAtUtc: new Date(wStart.getTime() + ((idx % 500) + 12) * 60_000),
    }));

    const durationsMs: number[] = [];
    for (let it = 0; it < iterations; it += 1) {
      const t0 = performance.now();
      reduceDriverAvailabilityAndUtilization({
        segments: segs,
        rides,
        participants: [],
        windowStartUtc: wStart,
        windowEndUtc: new Date(wStart.getTime() + 12 * 3600_000),
        cutoffUtc: new Date(wStart.getTime() + 12 * 3600_000),
      });
      reduceEstimatedFareActivity({
        rides,
        coveredOnlineSeconds: 3600,
        windowStartUtc: wStart,
        windowEndUtc: new Date(wStart.getTime() + 12 * 3600_000),
      });
      reduceReliabilityAndPoolingMetrics({
        requests: [],
        rides,
        participants: [],
        offers: [],
        intents: [],
        windowStartUtc: wStart,
        windowEndUtc: new Date(wStart.getTime() + 12 * 3600_000),
      });
      durationsMs.push(performance.now() - t0);
    }
    return {
      drivers: driverCount,
      events: eventCount,
      iterations,
      p50Ms: percentile(durationsMs, 0.5),
      p95Ms: percentile(durationsMs, 0.95),
    };
  };

  const report = {
    seed,
    definitionVersion: ANALYTICS_DEFINITION_VERSION,
    dataMode: "SIMULATED",
    warning: "SYNTHETIC GOLDEN HARNESS ONLY — NOT BENGALURU FIELD PERFORMANCE OR REVENUE",
    goldenFixture: {
      coveredOnlineSeconds: goldenActivity.coveredOnlineSeconds,
      occupiedSeconds: goldenActivity.occupiedSeconds,
      repositioningSeconds: goldenActivity.repositioningSeconds,
      idleSeconds: goldenActivity.idleSeconds,
      utilizationRate: goldenActivity.utilizationRate,
      idleShare: goldenActivity.idleShare,
      paise10001CountedOnce: goldenFare.completedRideEstimatedFareTotalPaise === 10001,
      paiseSplitConservationVerified: 3334 + 3334 + 3333 === goldenFare.completedRideEstimatedFareTotalPaise,
    },
    istMidnightSplitSeconds: midnightSplitSeconds,
    kAnonymityComplementarySuppression: suppressedBuckets.map((b) => ({
      key: b.key,
      suppressed: b.suppressed,
      reason: b.suppressionReason,
    })),
    forecastEvaluation: fcstEval,
    zeroBaselineDiff,
    pureReducerBenchmarks: [
      runScale(100, 2000, 5),
      runScale(1000, 20000, 5),
    ],
  };

  console.log(JSON.stringify(report, null, 2));
}

main();
