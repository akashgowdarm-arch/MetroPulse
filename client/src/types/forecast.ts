import type { DataMode, FreshnessStatus } from "@/types/metro";

export type DemandCategory = "low" | "moderate" | "high" | "surge" | "unknown";
export type ForecastDataQualityStatus =
  | "complete"
  | "partial_lags"
  | "cold_start"
  | "unavailable";

export interface StationForecastDTO {
  stationCode: string;
  stationName: string;
  corridorOrder: number;
  location: { type: "Point"; coordinates: [number, number] };
  horizonMinutes: 5 | 15 | 30;
  originUtc: string;
  targetWindowEndUtc: string;
  expectedRequests: number | null;
  lowerBound: number | null;
  upperBound: number | null;
  unit: "expected_new_ride_requests";
  demandCategory: DemandCategory;
  dataMode: DataMode;
  dataQualityStatus: ForecastDataQualityStatus;
  freshnessStatus: FreshnessStatus;
  modelVersion: string | null;
  algorithm: string | null;
  datasetId: string | null;
  featureSchemaVersion: string | null;
  sourceRefs: string[];
  explanationDrivers: string[];
  intervalAvailable: boolean;
  computedAtUtc: string | null;
  validUntilUtc: string | null;
  cached: boolean;
}

export interface CorridorForecastResponse {
  status: "available" | "stale" | "unavailable";
  corridorId: string;
  dataMode: DataMode;
  originUtc: string;
  asOfUtc: string;
  cached: boolean;
  staleFallback: boolean;
  unavailableReason: string | null;
  forecasts: StationForecastDTO[];
}

export interface StationForecastResponse {
  status: "available" | "stale" | "unavailable";
  stationCode: string;
  stationName: string;
  corridorOrder: number;
  dataMode: DataMode;
  originUtc: string;
  asOfUtc: string;
  cached: boolean;
  staleFallback: boolean;
  unavailableReason: string | null;
  forecasts: StationForecastDTO[];
}

export interface ForecastSystemStatusResponse {
  allowedDataMode: "SIMULATED" | "REAL";
  realOperationalActive: boolean;
  simulatedDemoActive: boolean;
  mlServiceReachable: boolean;
  mlReadiness: {
    ready: boolean;
    active_mode: "REAL" | "SIMULATED";
    real_model_loaded: boolean;
    simulated_model_loaded: boolean;
    active_model_version: string | null;
    active_algorithm: string | null;
    feature_schema_version: string;
    unavailable_reason: string | null;
  } | null;
  mlError: string | null;
  observations: { realCount: number; simulatedCount: number };
  cachedForecastRecords: number;
  registeredModelsCount: number;
  phase6ReadinessNote: string;
}

export interface AdminForecastModelRecord {
  _id: string;
  modelVersion: string;
  algorithm: string;
  dataMode: "SIMULATED" | "REAL";
  datasetId: string;
  featureSchemaVersion: string;
  artifactSha256: string;
  status: "candidate" | "validated" | "active" | "retired" | "failed";
  realOperationalEligible: boolean;
  metricsSummary: {
    selectionReason?: string;
    baselineAvgValidationMae?: number;
    selectedAvgValidationMae?: number;
    selectedTestByHorizon?: Record<
      string,
      {
        sampleCount: number;
        coverageRate: number;
        mae: number | null;
        rmse: number | null;
        wape: number | null;
        signedBias: number | null;
      }
    >;
    intervalCoverageByHorizon?: Record<
      string,
      {
        empiricalCoverage: number | null;
        meanIntervalWidth: number | null;
        targetNominalCoverage?: number;
      }
    >;
  };
  registeredAtUtc: string;
  activatedAtUtc?: string | null;
  activationReason?: string | null;
}

export interface AdminForecastDataQualityResponse {
  observationBreakdown: Array<{
    dataMode: DataMode;
    coverageState: string;
    count: number;
    earliestUtc: string | null;
    latestUtc: string | null;
  }>;
  cachedForecastBreakdown: Array<{
    dataMode: DataMode;
    freshnessStatus: string;
    count: number;
    latestComputedUtc: string | null;
  }>;
  recentForecastAudits: Array<{
    _id: string;
    actionType: string;
    targetResource: string;
    targetId?: string;
    result: string;
    timestampUtc: string;
    safeMetadata?: Record<string, unknown>;
  }>;
}
