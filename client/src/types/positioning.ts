export type PositioningAvailabilityState =
  | "offline"
  | "available"
  | "repositioning"
  | "temporarily_unavailable";

export type PositioningDataMode = "SIMULATED" | "REAL";
export type PositioningHorizon = 5 | 15 | 30;
export type DriverLocationSource = "gps" | "manual_fallback" | "simulated";

export interface EligibilityChecklistItem {
  key: string;
  label: string;
  passed: boolean;
  blockingInSimulated: boolean;
  blockingInReal: boolean;
  detail: string;
}

export interface RealOperationalGateStatus {
  realOperationalEnabled: boolean;
  effectiveMode: PositioningDataMode;
  envFlagEnabled: boolean;
  policyFlagEnabled: boolean;
  mlMode: PositioningDataMode;
  realObservationsCount: number;
  fieldVerifiedActiveZonesCount: number;
  serviceRateValidatedForReal: boolean;
  blockingReasons: string[];
}

export interface PositioningPolicySummary {
  versionTag: string;
  heartbeatTtlSeconds: number;
  locationTtlSeconds: number;
  recommendationTtlSeconds: number;
  commitmentTtlSeconds: number;
  cooldownSeconds: number;
  maxDeadheadMeters: number;
}

export interface DriverAvailabilityRecord {
  id: string;
  status: PositioningAvailabilityState;
  dataMode: PositioningDataMode;
  activeVehicleId: string | null;
  declaredAvailableSeats: number;
  preferredStationCodes: string[];
  preferredZoneCodes: string[];
  maxDeadheadMeters: number;
  locationConsentGranted: boolean;
  onlineSinceUtc: string | null;
  lastHeartbeatUtc: string | null;
  expiresAtUtc: string | null;
  offlineReason: string | null;
  version: number;
}

export interface DriverLocationStatus {
  hasFreshLocation: boolean;
  source: DriverLocationSource | null;
  manualStationCode: string | null;
  accuracyMeters: number | null;
  isUncertain: boolean;
  qualityReason: string | null;
  capturedAtUtc: string | null;
  expiresAtUtc: string | null;
}

export interface PositioningCommitmentRecord {
  _id?: string;
  id?: string;
  recommendationId: string;
  stationCode: string;
  zoneCode: string;
  horizonMinutes: PositioningHorizon;
  status: "active" | "arrived" | "cancelled" | "expired";
  allocatedSeats: number;
  acceptedAtUtc: string;
  expiresAtUtc: string;
  cooldownUntilUtc: string;
  arrivalReportedAtUtc?: string | null;
  arrivalVerifiedNearZone?: boolean | null;
  dataMode: PositioningDataMode;
}

export interface RecommendationCandidate {
  rank: number;
  stationCode: string;
  stationName: string;
  zoneCode: string;
  zoneName: string;
  zoneReviewStatus: string;
  zoneOperationalStatus: string;
  zoneCapacity: number | null;
  effectiveCapacity: number;
  isSimulatedZoneFallback: boolean;
  score: number;
  scoreBreakdown: {
    demandGapComponent: number;
    zoneQualityComponent: number;
    headroomComponent: number;
    travelPenaltyComponent: number;
  };
  reasonCodes: string[];
  straightLineDistanceMeters: number;
  distanceType: "straight_line_geodesic";
  estimatedTravelSpeedNote: string;
  demandRequests: number | null;
  demandCategory: string;
  estimatedServiceCapacity: number | null;
  demandGapRequests: number | null;
  presentVehicles: number;
  incomingCommittedVehicles: number;
  zoneHeadroomRemaining: number;
}

export interface PositioningRecommendationRecord {
  _id: string;
  dataMode: PositioningDataMode;
  originUtc: string;
  horizonMinutes: PositioningHorizon;
  policyVersion: string;
  status: "offered" | "accepted" | "declined" | "expired" | "cancelled" | "superseded";
  stayPutRecommended: boolean;
  stayPutReason: string | null;
  candidates: RecommendationCandidate[];
  selectedStationCode?: string | null;
  selectedZoneCode?: string | null;
  waitEstimate: {
    available: boolean;
    minMinutes: number | null;
    maxMinutes: number | null;
    method: string | null;
    reason: string;
  };
  expiresAtUtc: string;
  respondedAtUtc?: string | null;
  declineReason?: string | null;
}

export interface DriverPositioningStatusResponse {
  gate: RealOperationalGateStatus;
  policy: PositioningPolicySummary;
  eligibility: {
    eligible: boolean;
    blockingReasons: string[];
    advisories: string[];
    checklist: EligibilityChecklistItem[];
    driverProfileId: string | null;
    activeVehicle: {
      id: string;
      registrationNumberMasked: string;
      vehicleCategory: string;
      seatingCapacity: number;
      verificationStatus: string;
      operationalStatus: string;
      commercialPermitDeclared: boolean;
    } | null;
  };
  availability: DriverAvailabilityRecord | null;
  locationStatus: DriverLocationStatus;
  activeCommitment: PositioningCommitmentRecord | null;
  cooldownUntilUtc: string | null;
  latestRecommendation: PositioningRecommendationRecord | null;
}

export interface StationSupplyDTO {
  stationId: string;
  stationCode: string;
  stationName: string;
  corridorOrder: number;
  location: { type: "Point"; coordinates: [number, number] };
  horizonMinutes: PositioningHorizon;
  windowStartUtc: string;
  asOfUtc: string;
  dataMode: PositioningDataMode;
  presentVehicles: number;
  presentSeats: number;
  incomingCommittedVehicles: number;
  incomingCommittedSeats: number;
  excludedStaleCount: number;
  excludedUnverifiedCount: number;
  excludedUncertainLocationCount: number;
  coverageStatus: "observed_population" | "partial" | "unknown";
  coverageNote: string;
  comparableDemandRequests: number | null;
  demandCategory: string;
  demandProvenance: string;
  assumedRequestsServedPerVehicle: number | null;
  estimatedRequestServingCapacity: number | null;
  demandGapRequests: number | null;
  unit: string;
  zoneSummary: {
    totalZones: number;
    fieldVerifiedActiveZones: number;
    activeCommitmentsByZone: Record<string, number>;
  };
}

export interface CorridorSupplyResponse {
  corridorId: string;
  horizonMinutes: PositioningHorizon;
  dataMode: PositioningDataMode;
  realOperationalEnabled: boolean;
  windowStartUtc: string;
  asOfUtc: string;
  forecastStatus: "ok" | "unavailable";
  forecastUnavailableReason: string | null;
  stations: StationSupplyDTO[];
}

export interface OperatorPositioningOverviewResponse {
  operator: {
    id: string;
    organizationName: string;
    verificationStatus: string;
    operationalStatus: string;
  };
  dataMode: PositioningDataMode;
  realOperationalEnabled: boolean;
  fleetSummary: {
    registeredVehiclesCount: number;
    approvedActiveVehiclesCount: number;
    affiliatedDriversCount: number;
    approvedDriversCount: number;
    liveOnlineCounts: {
      available: number;
      repositioning: number;
      temporarilyUnavailable: number;
    };
    totalDeclaredSeatsOnline: number;
  };
  orgIncomingByStation: Record<string, { vehicles: number; seats: number }>;
  corridorSupply: CorridorSupplyResponse;
  privacyNotice: string;
}

export interface AdminPositioningPolicyFull {
  _id: string;
  versionTag: string;
  status: "active" | "archived";
  allowRealOperationalPositioning: boolean;
  weights: {
    demandGap: number;
    zoneQuality: number;
    capacityHeadroom: number;
    travelPenalty: number;
    stayPutBias: number;
  };
  heartbeatTtlSeconds: number;
  locationTtlSeconds: number;
  recommendationTtlSeconds: number;
  commitmentTtlSeconds: number;
  cooldownSeconds: number;
  maxDeadheadMeters: number;
  stationCaptureRadiusMeters: number;
  assumedRequestsServedPerVehicle15m: number | null;
  validatedForRealOperations: boolean;
  simulatedZoneDefaultCapacity: number;
  maxZoneShareRatio: number;
  updateReason?: string | null;
  updatedAt: string;
}

export interface AdminPositioningDiagnosticsResponse {
  gate: RealOperationalGateStatus;
  policy: AdminPositioningPolicyFull;
  counts: {
    corridorStations: number;
    approvedDriversCount: number;
    approvedActiveVehiclesCount: number;
    freshLocationCounts: number;
    activeCommitmentsCount: number;
    realObsCount: number;
    simObsCount: number;
  };
  zoneStats: Array<{
    _id: {
      reviewStatus: string;
      operationalStatus: string;
      hasCapacity: boolean;
    };
    count: number;
  }>;
  activeAvailCounts: Array<{
    _id: { dataMode: PositioningDataMode; status: string };
    count: number;
  }>;
  recentSnapshotsCount: number;
}
