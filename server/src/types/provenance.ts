export type DataMode =
  | "LIVE"
  | "SCHEDULED"
  | "ESTIMATED"
  | "HISTORICAL"
  | "SIMULATED";

export type DataAvailabilityStatus =
  | "available"
  | "stale"
  | "unavailable"
  | "not_applicable"
  | "failed";

export type FreshnessStatus = "fresh" | "stale" | "expired" | "unknown";

export interface ProvenanceEnvelope {
  dataMode: DataMode;
  sourceType: "official_authority" | "community_derived_odbl" | "internal_derived" | "synthetic_simulation";
  authority: string;
  providerId: string;
  datasetVersion: string;
  sourceReference: string;
  observationTimestampUtc: string | null;
  ingestionTimestampUtc: string;
  effectiveServicePeriod: string | null;
  freshnessStatus: FreshnessStatus;
  expiresAtUtc: string | null;
  qualityFlags: string[];
  availabilityStatus: DataAvailabilityStatus;
  fallbackFromMode?: DataMode | null;
  fallbackReason?: string | null;
}

export const FRESHNESS_THRESHOLDS_SECONDS: Record<DataMode, number> = {
  LIVE: 120,
  SCHEDULED: 86_400 * 30,
  ESTIMATED: 300,
  HISTORICAL: 86_400 * 365,
  SIMULATED: 300,
};
