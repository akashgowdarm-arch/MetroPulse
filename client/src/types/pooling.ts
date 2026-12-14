export type PoolingIntentState =
  | "open"
  | "proposed"
  | "committed"
  | "cancelled"
  | "expired";

export type PoolingProposalState =
  | "pending_consent"
  | "accepted_by_all"
  | "cancelled"
  | "declined"
  | "expired"
  | "superseded"
  | "ready_for_phase8_handoff";

export type ParticipantConsentStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "withdrawn";

export interface RealPoolingGateStatus {
  realOperationalEnabled: boolean;
  effectiveMode: "SIMULATED" | "REAL";
  envFlagEnabled: boolean;
  policyFlagEnabled: boolean;
  regulatoryApprovalVerified: boolean;
  routingAuthorizedForReal: boolean;
  phase6RealPositioningEnabled: boolean;
  realFarePolicyConfigured: boolean;
  blockingReasons: string[];
}

export interface PoolingPolicySummaryResponse {
  gate: RealPoolingGateStatus;
  poolingPolicy: {
    versionTag: string;
    maxGroupParties: number;
    maxVehiclePassengerSeats: number;
    intentTtlSeconds: number;
    proposalTtlSeconds: number;
    defaultMaxDetourMinutes: number;
    defaultMaxDetourMeters: number;
    minCompatibilityScore: number;
  };
  farePolicy: {
    versionTag: string;
    currency: "INR";
    provenance: "SIMULATED" | "AUTHORIZED_ESTIMATE";
    isFictionalSimulationTariff: boolean;
    baseFarePaise: number;
    baseDistanceMeters: number;
    perKmRatePaise: number;
    perMinuteDurationPaise: number;
    attributionMethod: "segment_seat_proportional" | "equal_party_split";
    assumptions: string[];
  } | null;
}

export interface PoolingIntentRecord {
  _id: string;
  passengerUserId: string;
  dataMode: "SIMULATED" | "REAL";
  corridorId: string;
  pickupStationCode: string;
  pickupZoneCode: string;
  destinationDisplayArea: string;
  partySize: number;
  requestedDepartureUtc: string;
  departureFlexMinutes: number;
  maxExtraDetourMinutes: number;
  maxExtraDetourMeters: number;
  sharingOptIn: boolean;
  preferredVehicleCategory?: string | null;
  soloBaselineEstimate: {
    totalPaise: number | null;
    distanceMeters: number | null;
    durationMinutes: number | null;
    provenance: string;
    unavailableReason: string | null;
  };
  state: PoolingIntentState;
  active: boolean;
  intentVersion: number;
  expiresAtUtc: string;
  createdAt: string;
}

export interface PoolingRouteStopView {
  stopIndex: number;
  action: "pickup" | "drop_off";
  displayLabel: string;
  distanceFromPrevMeters: number;
  onboardSeatsAfter: number;
}

export interface PoolingProposalView {
  id: string;
  proposalCode: string;
  dataMode: "SIMULATED" | "REAL";
  corridorId: string;
  pickupStationCode: string;
  pickupZoneCode: string;
  pickupZoneReviewStatus: string;
  pickupZoneOperationalStatus: string;
  isSimulatedZoneFallback: boolean;
  quoteVersion: number;
  state: PoolingProposalState;
  active: boolean;
  requiredSeats: number;
  vehicleCategory: string;
  assumedVehicleCapacity: number;
  compatibilityScore: number;
  scoreBreakdown: {
    routeOverlapComponent: number;
    detourEfficiencyComponent: number;
    timeAlignmentComponent: number;
    directionAlignmentComponent: number;
    seatUtilizationComponent: number;
  };
  reasonCodes: string[];
  routeSummary: {
    routingProviderId: string;
    routingProvenance: "SIMULATED" | "ESTIMATED";
    routingDisclaimer: string;
    totalDistanceMeters: number;
    totalDurationMinutes: number;
    segmentOccupancyMaxSeats: number;
    stops: PoolingRouteStopView[];
  };
  fareSummary: {
    currency: "INR";
    totalGroupPaise: number;
    sumParticipantPaise: number;
    farePolicyVersionTag: string;
    attributionMethod: string;
    provenance: string;
    quoteHash: string;
    isFictionalSimulationTariff: boolean;
  };
  poolingPolicyVersionTag: string;
  consentDeadlineUtc: string;
  committedAtUtc: string | null;
  closedReason: string | null;
  participantCount: number;
  acceptedCount: number;
  selfQuote: {
    intentId: string;
    partySize: number;
    coarseDestinationLabel: string;
    soloDistanceMeters: number;
    soloDurationMinutes: number;
    inVehicleDistanceMeters: number;
    inVehicleDurationMinutes: number;
    additionalDistanceMeters: number;
    additionalDurationMinutes: number;
    pickupDelayMinutes: number;
    soloEstimatedPaise: number | null;
    sharedEstimatedPaise: number | null;
    perSeatPaise: number | null;
    estimatedSavingsPaise: number | null;
    savingsAvailable: boolean;
    consentStatus: ParticipantConsentStatus;
    respondedAtUtc: string | null;
  } | null;
  coParticipantsSummary: Array<{
    coRiderLabel: string;
    partySize: number;
    coarseDestinationLabel: string;
    consentStatus: ParticipantConsentStatus;
  }>;
  disclaimer: string;
}

export interface DriverPoolingContextResponse {
  driverUserId: string;
  dataMode: "SIMULATED" | "REAL";
  realOperationalEnabled: boolean;
  farePolicySummary: {
    versionTag: string;
    isFictionalSimulationTariff: boolean;
    attributionMethod: string;
  } | null;
  zonePlanningAggregates: Array<{
    stationCode: string;
    zoneCode: string;
    proposalState: string;
    groupCount: number;
    totalRequiredSeats: number;
    avgEstimatedGroupFarePaise: number;
  }>;
  privacyNotice: string;
  earningsDisabledNotice: string;
}

export interface OperatorPoolingOverviewResponse {
  operatorId: string;
  dataMode: "SIMULATED" | "REAL";
  realOperationalEnabled: boolean;
  zoneHolds: Array<{
    _id: string;
    holdsCount: number;
    seatsReserved: number;
  }>;
  openIntentsByStation: Array<{
    _id: string;
    intentCount: number;
    requestedSeats: number;
  }>;
  privacyNotice: string;
}

export interface AdminPoolingDiagnosticsResponse {
  gate: RealPoolingGateStatus;
  reconciled: {
    expiredProposals: number;
    expiredIntents: number;
    releasedHolds: number;
  };
  activePoolingPolicy: {
    versionTag: string;
    allowRealOperationalPooling: boolean;
    regulatoryApprovalVerified: boolean;
    minCompatibilityScore: number;
    maxGroupParties: number;
    maxVehiclePassengerSeats: number;
    simulatedPoolSeatsPerZoneWindow: number;
    updateReason?: string | null;
    updatedAt: string;
  };
  activeSimFarePolicy: {
    versionTag: string;
    baseFarePaise: number;
    baseDistanceMeters: number;
    perKmRatePaise: number;
    attributionMethod: "segment_seat_proportional" | "equal_party_split";
    isFictionalSimulationTariff: boolean;
    updatedAt: string;
  } | null;
  intentCounts: Array<{ _id: { dataMode: string; state: string }; count: number }>;
  proposalCounts: Array<{ _id: { dataMode: string; state: string }; count: number }>;
  activeHoldsCount: number;
  poolCounters: Array<{
    poolKey: string;
    pickupZoneCode: string;
    dataMode: string;
    activeReservedSeats: number;
  }>;
  recentAudits: Array<{
    _id: string;
    actionType: string;
    targetResource: string;
    result: string;
    timestampUtc: string;
    safeMetadata: Record<string, unknown>;
  }>;
}
