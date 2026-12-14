export type DisruptionIncidentType =
  | "delay"
  | "reduced_frequency"
  | "partial_suspension"
  | "station_closed"
  | "segment_closed"
  | "entrance_restricted"
  | "planned_maintenance"
  | "service_resumed"
  | "unknown";

export type DisruptionLifecycleState =
  | "draft"
  | "pending_review"
  | "published"
  | "resolved"
  | "expired"
  | "withdrawn"
  | "superseded";

export type DisruptionImpactStatus =
  | "affected"
  | "possibly_affected"
  | "unaffected_within_known_scope"
  | "unknown";

export interface DisruptionNoticeDTO {
  _id?: string;
  disruptionCode: string;
  dataMode: "SIMULATED" | "REAL";
  isSimulated: boolean;
  provenance: string;
  verificationStatus: string;
  lifecycleState?: DisruptionLifecycleState;
  incidentType: DisruptionIncidentType;
  estimatedImpactLevel: string;
  affectedStationCodes: string[];
  affectedSegments?: Array<{
    fromStationCode: string;
    toStationCode: string;
    direction: string;
  }>;
  restrictedPickupZoneCodes: string[];
  title: string;
  summaryPlainText: string;
  uncertaintyNote?: string | null;
  publisher: string;
  publishedAtUtc: string;
  effectiveStartUtc: string;
  effectiveEndUtc?: string | null;
  delayMinutesReported?: number | null;
  scenarioKey?: string | null;
  conflictFlag?: boolean;
  conflictReason?: string | null;
  version?: number;
  readOnlyInformational?: boolean;
}

export interface CorridorDisruptionOverviewDTO {
  corridorId: string;
  asOfUtc: string;
  policyVersion: string;
  realFeedStatus: {
    corridorKnowledgeStatus:
      | "unknown"
      | "reported_advisory_present"
      | "no_active_feed_alerts";
    liveFeedAuthorizedAndHealthy: boolean;
    explanation: string;
    expiredUnconfirmedCount: number;
  };
  informationalRealNotices: DisruptionNoticeDTO[];
  simulatedActiveDisruptions: DisruptionNoticeDTO[];
  sources: Array<{
    sourceKey: string;
    adapterType: string;
    publisher: string;
    authorityLevel: string;
    defaultDataMode: string;
    enabled: boolean;
    pollingEnabled: boolean;
    lastPollOutcome: string;
    lastPollMessage?: string | null;
    limitations: string[];
  }>;
}

export interface DisruptionAssessmentDTO {
  _id?: string;
  assessmentCode: string;
  dataMode: "SIMULATED" | "REAL";
  isSimulated: boolean;
  contextType: string;
  originStationCode?: string | null;
  originZoneCode?: string | null;
  status: DisruptionImpactStatus;
  explanation: string;
  uncertaintyReasons: string[];
  disruptionCodes: string[];
  disruptionRevisionDigest: string;
  affectedStationCodes: string[];
  affectedZoneCodes: string[];
  evaluatedAtUtc: string;
  expiresAtUtc: string;
}

export interface DisruptionAlternativeOptionDTO {
  rank: number;
  optionType:
    | "alternative_station_pickup"
    | "same_station_alternate_zone"
    | "planning_only_notice";
  candidateStationCode: string;
  candidateStationName: string;
  candidateZoneCode: string;
  candidateZoneName: string;
  zoneReviewStatus: string;
  distanceFromOriginalMeters: number;
  distanceBasis: "route_estimate" | "straight_line_fallback";
  lastMileDistanceMeters: number | null;
  lastMileDistanceBasis: "route_estimate" | "straight_line_fallback" | "unavailable";
  estimatedTravelMinutes: number | null;
  estimatedFarePaise: number | null;
  fareProvenance: string;
  supplyCoverageStatus: string;
  presentEligibleVehicles: number | null;
  score: number;
  scoreFactors: string[];
  safetyDisclaimer: string;
  quoteHash: string;
}

export interface DisruptionAlternativeResponseDTO {
  alternative: {
    _id: string;
    alternativeCode: string;
    assessmentCode: string;
    dataMode: "SIMULATED" | "REAL";
    isSimulated: boolean;
    originStationCode: string;
    originZoneCode?: string | null;
    reviewOnly: boolean;
    waitEstimateAvailable: boolean;
    exclusionsApplied: string[];
    options: DisruptionAlternativeOptionDTO[];
    selectedRank?: number | null;
    expiresAtUtc: string;
    version: number;
  };
  assessment: DisruptionAssessmentDTO;
  realOperationalGate: {
    allowed: boolean;
    effectiveMode: "SIMULATED" | "REAL";
    blockers: string[];
    policyVersion: string;
  };
}

export interface AdminDisruptionDiagnosticsDTO {
  asOfUtc: string;
  gate: {
    allowed: boolean;
    effectiveMode: "SIMULATED" | "REAL";
    blockers: string[];
    flagEnabled: boolean;
    policyAllowReal: boolean;
    policyVersion: string;
  };
  activePolicy: {
    versionTag: string;
    allowRealOperational: boolean;
    maxAlternativesPerQuery: number;
    staleNoticeMinutes: number;
    notes?: string | null;
  };
  sources: CorridorDisruptionOverviewDTO["sources"];
  lifecycleBreakdown: Record<string, number>;
  conflictCount: number;
  disruptions: DisruptionNoticeDTO[];
  recentDeliveries: Array<{
    _id: string;
    targetType: string;
    actionTaken: string;
    status: string;
    deliveredAtUtc?: string | null;
  }>;
}
