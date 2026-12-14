export type CommuteLegLabel = "morning" | "evening" | "custom";
export type CommuteDirection = "station_to_destination" | "destination_to_station";
export type CommuteRidePreference = "solo" | "shared" | "either";
export type CommuteTemplateStatus = "active" | "paused" | "archived";
export type CommuteOccurrenceStatus =
  | "planned"
  | "review_available"
  | "consented"
  | "handoff_pending"
  | "handed_off"
  | "fulfilled"
  | "skipped"
  | "expired"
  | "blocked"
  | "cancelled";

export interface CommuteStatusResponse {
  dataMode: "SIMULATED" | "REAL";
  realOperationalEnabled: boolean;
  blockingReasons: string[];
  policyVersion: string;
  reverseDirectionMode: "planning_only" | "full_dispatch";
  defaultHorizonDays: number;
  maxTemplateValidityDays: number;
  matchingLeadMinutes: number;
  dispatchLeadMinutes: number;
  serverTimestampUtc: string;
}

export interface ScheduledCommuteDTO {
  id: string;
  commuteCode: string;
  nickname: string;
  legLabel: CommuteLegLabel;
  direction: CommuteDirection;
  dispatchSupported: boolean;
  dataMode: "SIMULATED" | "REAL";
  isSimulated: boolean;
  status: CommuteTemplateStatus;
  templateVersion: number;
  timezone: string;
  weekdays: number[];
  localTimeHHMM: string;
  startDateLocal: string;
  endDateLocal: string;
  departureFlexMinutes: number;
  stationCode: string;
  pickupZoneCode: string;
  destinationDisplayArea: string;
  partySize: number;
  ridePreference: CommuteRidePreference;
  maxExtraDetourMinutes: number;
  maxExtraDetourMeters: number;
  maxEstimatedFarePaise: number | null;
  preferredVehicleCategory: string | null;
  accessibilityRequired: boolean;
  remindersEnabled: boolean;
  reminderLeadMinutes: number;
  pauseUntilDateLocal: string | null;
  institutionLabel: string | null;
  policyVersionTag: string;
  createdAt: string;
  updatedAt: string;
  disclaimer: string;
}

export interface CommuteOccurrenceDTO {
  id: string;
  occurrenceCode: string;
  scheduledCommuteId: string;
  templateVersionGenerated: number;
  legLabel: CommuteLegLabel;
  direction: CommuteDirection;
  dispatchSupported: boolean;
  dataMode: "SIMULATED" | "REAL";
  isSimulated: boolean;
  timezone: string;
  localDate: string;
  serviceDateIst: string;
  localTimeHHMM: string;
  desiredDepartureUtc: string;
  windowStartUtc: string;
  windowEndUtc: string;
  matchWindowOpensUtc: string;
  dispatchWindowOpensUtc: string;
  expiresAtUtc: string;
  stationCode: string;
  pickupZoneCode: string;
  destinationDisplayArea: string;
  partySize: number;
  ridePreference: CommuteRidePreference;
  maxExtraDetourMinutes: number;
  maxExtraDetourMeters: number;
  maxEstimatedFarePaise: number | null;
  remindersEnabled: boolean;
  reminderSentAtUtc: string | null;
  hasDateOverride: boolean;
  reviewSnapshot: {
    computedAtUtc: string;
    validUntilUtc: string;
    routeDistanceMeters: number;
    routeDurationMinutes: number;
    soloEstimatedPaise: number;
    sharedEstimatedPaise: number | null;
    farePolicyVersionTag: string;
    routingProviderId: string;
    provenance: string;
    quoteHash: string;
    blockedReason: string | null;
  } | null;
  perOccurrenceConsentGranted: boolean;
  consentedAtUtc: string | null;
  consentedOption: "solo" | "shared" | null;
  poolingIntentId: string | null;
  poolingProposalId: string | null;
  poolingQuoteVersion: number | null;
  rideRequestId: string | null;
  rideId: string | null;
  status: CommuteOccurrenceStatus;
  active: boolean;
  version: number;
  closedReason: string | null;
  lastErrorCode: string | null;
  disclaimer: string;
}

export interface RecurringMatchSuggestionDTO {
  suggestionKey: string;
  stationCode: string;
  pickupZoneCode: string;
  localTimeWindow: string;
  compatibleDatesCount: number;
  sampleDates: string[];
  estimatedSharedPaisePerSeat: number | null;
  soloComparablePaise: number | null;
  estimatedSavingsPaise: number | null;
  compatibilityScore: number;
  coarsePeerCorridorSummary: string;
  disclaimer: string;
}

export interface CommuteDemandSignalResponse {
  dataMode: "SIMULATED" | "REAL";
  isSimulated: boolean;
  provenance: string;
  targetDemandUnit: string;
  generatedAtUtc: string;
  horizonHours: number;
  totalUpcomingOccurrences: number;
  buckets: Array<{
    stationCode: string;
    pickupZoneCode: string;
    direction: CommuteDirection;
    windowStartUtc: string;
    cohortPrivacyStatus: "aggregated" | "low_cohort_suppressed";
    uniqueOccurrenceCount: number | null;
    totalPartySeatsRequested: number | null;
    consentedOccurrenceCount: number | null;
    sharingOptInCount: number | null;
    waitEstimateAvailable: false;
    waitEstimateSeconds: null;
  }>;
  disclaimer: string;
  earningsNotice?: string;
  notice?: string;
}

export interface AdminCommuteDiagnosticsDTO {
  policy: {
    versionTag: string;
    dataMode: "SIMULATED" | "REAL";
    allowRealOperationalCommutes: boolean;
    defaultHorizonDays: number;
    maxTemplateValidityDays: number;
    matchingLeadMinutes: number;
    dispatchLeadMinutes: number;
    occurrenceReviewTtlMinutes: number;
    reminderLeadMinutes: number;
    maxWorkerRetries: number;
    workerBatchSize: number;
    reverseDirectionMode: string;
  };
  gate: {
    effectiveMode: "SIMULATED" | "REAL";
    realOperationalEnabled: boolean;
    blockingReasons: string[];
  };
  schedulerHealth: {
    workerIntervalSeconds: number;
    workerActiveInCurrentEnv: boolean;
    lease: {
      status: string;
      attemptCount: number;
      lastRunAtUtc: string | null;
      lastSuccessAtUtc: string | null;
      lastResultSummary: {
        materialized: number;
        remindersSent: number;
        reviewsOpened: number;
        expired: number;
        handoffsAttempted: number;
        errors: number;
      } | null;
      lastErrorCode: string | null;
    } | null;
  };
  templateBreakdown: Array<{ status: string; direction: string; count: number }>;
  occurrenceBreakdown: Array<{ status: string; count: number }>;
  recentErrors: Array<{
    occurrenceCode: string;
    stationCode: string;
    status: string;
    retryCount: number;
    lastErrorCode: string | null;
    lastErrorNote: string | null;
    updatedAt: string;
  }>;
  upcomingSignalSummary: {
    totalUpcomingOccurrences: number;
    bucketCount: number;
  };
}
