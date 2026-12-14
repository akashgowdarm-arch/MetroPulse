export type AnalyticsDataMode = "SIMULATED" | "REAL";

export interface AnalyticsWindowDto {
  windowStartUtc: string;
  windowEndUtc: string;
  granularity: "day" | "week";
  days: number;
  startDateIst: string;
  endDateIst: string;
  timezone: "Asia/Kolkata";
}

export interface MetricDto {
  metricId: string;
  label: string;
  definitionVersion: string;
  unit: string;
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  sampleCount: number;
  coverage: string;
  windowStart: string;
  windowEnd: string;
  timezone: "Asia/Kolkata";
  mode: AnalyticsDataMode;
  provenance: string;
  status: "available" | "partial" | "unavailable" | "suppressed" | "stale";
  computedAt: string;
  qualityReason: string | null;
}

export interface DriverAnalyticsSummaryDto {
  scope: "driver";
  driverVerificationStatus: string;
  definitionVersion: string;
  dataMode: AnalyticsDataMode;
  provenance: string;
  window: AnalyticsWindowDto;
  computedAtUtc: string;
  disclaimer: string;
  waitEstimateAvailable: boolean;
  emptyStateMessage: string | null;
  activity: {
    coveredOnlineSeconds: number;
    occupiedSeconds: number;
    repositioningSeconds: number;
    idleSeconds: number;
    idleEpisodesCount: number;
    avgIdleEpisodeSeconds: number | null;
    utilizationRate: number | null;
    idleShare: number | null;
    availabilityCoverage: "covered" | "partial" | "unavailable";
  };
  fareActivity: {
    title: string;
    currency: "INR";
    realMoneySettledStatus: string;
    completedRideEstimatedFareTotalPaise: number;
    completedRidesCount: number;
    completedRidesWithValidFareCount: number;
    completedRideEstimatedFareAvgPaise: number | null;
    estimatedFarePerCoveredOnlineHourPaise: number | null;
    quotedCancelledOrInterruptedPaise: number;
    quotedPendingActivePaise: number;
    policyVersionTags: string[];
    excludedMissingFareCount: number;
  };
  reliability: {
    uniqueRideRequestsCount: number;
    completedRidesCount: number;
    cancelledRidesCount: number;
    interruptedRidesCount: number;
    completedParticipantJourneysCount: number;
    rideCompletionRate: number | null;
    rideCancellationRate: number | null;
    pickupWaitMedianSeconds: number | null;
    pickupWaitP90Seconds: number | null;
    pickupWaitSampleCount: number;
    driverOffersTotal: number;
    driverOffersAccepted: number;
    completedPooledRidesCount: number;
    pooledRideShare: number | null;
  };
  positioningSummary: {
    recommendationsIssued: number;
    recommendationsAccepted: number;
    acceptanceRate: number | null;
    arrivalsRecorded: number;
    distanceLabel: string;
  };
  kpis: MetricDto[];
  comparison: Array<{
    metricId: string;
    status: "available" | "unavailable";
    baselineValue: number | null;
    comparisonValue: number | null;
    absoluteDiff: number | null;
    relativeChangePct: number | null;
    baselineSamples: number;
    comparisonSamples: number;
  }> | null;
  qualityWarnings: string[];
}

export interface AnalyticsTrendPoint {
  dateIst: string;
  coveredOnlineSeconds?: number;
  occupiedSeconds?: number;
  idleSeconds?: number;
  utilizationRate?: number | null;
  ridesAssignedCount?: number;
  completedRidesCount: number;
  estimatedFareTotalPaise: number;
}

export interface OperatorAnalyticsSummaryDto {
  scope: "operator";
  operatorId: string;
  organizationName: string;
  definitionVersion: string;
  dataMode: AnalyticsDataMode;
  provenance: string;
  window: AnalyticsWindowDto;
  computedAtUtc: string;
  attributionPolicy: string;
  privacyNotice: string;
  fleetSize: number;
  activeDriversInWindow: number;
  fleetAggregateSuppressed: boolean;
  activity: DriverAnalyticsSummaryDto["activity"] & {
    suppressionNote?: string;
  };
  fareActivity: {
    title: string;
    currency: "INR";
    completedRideEstimatedFareTotalPaise: number;
    completedRidesCount: number;
    completedRideEstimatedFareAvgPaise: number | null;
    estimatedFarePerCoveredOnlineHourPaise: number | null;
  };
  reliability: DriverAnalyticsSummaryDto["reliability"];
  commutes: {
    scheduledDispatchEligibleCount: number;
    fulfilledCount: number;
    planningOnlyReverseCount: number;
    fulfillmentRate: number | null;
  };
  disruptions: {
    uniqueIncidentsCount: number;
    affectedJourneysCount: number;
    liveFeedAvailable: boolean;
    realFeedNote: string;
  };
}

export interface OperatorStationBreakdownDto {
  definitionVersion: string;
  operatorId: string;
  dataMode: AnalyticsDataMode;
  kAnonymityMin: number;
  stations: Array<{
    stationCode: string;
    distinctDriversCount: number | null;
    suppressed: boolean;
    suppressionReason: string | null;
    metrics: {
      stationCode: string;
      assignedRides: number;
      completedRides: number;
      estimatedFareTotalPaise: number;
    } | null;
  }>;
}

export interface AdminAnalyticsOverviewDto {
  scope: "system";
  definitionVersion: string;
  dataMode: AnalyticsDataMode;
  provenance: string;
  disclaimer: string;
  window: AnalyticsWindowDto;
  gate: {
    flagEnabled: boolean;
    realCommercialEnabled: boolean;
    realObservationsCount: number;
    fieldVerifiedZonesCount: number;
    kAnonymityMin: number;
    maxQueryDays: number;
    blockers: string[];
  };
  activity: DriverAnalyticsSummaryDto["activity"];
  fareActivity: {
    currency: "INR";
    realMoneySettledStatus: string;
    completedRideEstimatedFareTotalPaise: number;
    completedRidesCount: number;
  };
  reliability: DriverAnalyticsSummaryDto["reliability"];
  forecastEvaluation: {
    matchedEvaluationRows: number;
    mae: number | null;
    rmse: number | null;
    signedBias: number | null;
    wape: number | null;
    interval80Coverage: number | null;
    excludedContaminatedCount: number;
    status: "available" | "unavailable";
    note: string;
  };
  positioning: {
    recommendationsIssued: number;
    commitmentsRecorded: number;
    overAllocatedZonesCount: number;
    zoneCapacityNote: string;
  };
  commutes: OperatorAnalyticsSummaryDto["commutes"];
  disruptions: OperatorAnalyticsSummaryDto["disruptions"];
  reconciliation: {
    latestRun: {
      runCode: string;
      triggerType: string;
      status: string;
      bucketsScanned: number;
      bucketsRecomputed: number;
      durationMs: number;
      createdAtUtc: string;
    } | null;
    openQualityIssuesCount: number;
  };
}

export interface AdminPilotReadinessDto {
  definitionVersion: string;
  generatedAtUtc: string;
  pilotReadyForRealOperations: boolean;
  evaluatedCorridor: string;
  caveat: string;
  checklist: Array<{
    key: string;
    label: string;
    ready: boolean;
    blocker: string;
  }>;
}

export interface AdminDataQualityDto {
  definitionVersion: string;
  dataMode: AnalyticsDataMode;
  realObservationsCount: number;
  issues: Array<{
    dedupKey: string;
    issueType: string;
    severity: string;
    sourceCollection: string;
    sampleCount: number;
    summary: string;
    lastSeenAtUtc: string;
  }>;
  recentReconciliationRuns: Array<{
    runCode: string;
    triggerType: string;
    dataMode: string;
    bucketsScanned: number;
    bucketsRecomputed: number;
    staleSkipped: number;
    durationMs: number;
    status: string;
    createdAtUtc: string;
  }>;
}
