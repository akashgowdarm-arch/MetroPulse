export type RideRequestStatus =
  | "awaiting_dispatch_consent"
  | "searching"
  | "offer_pending"
  | "assigned"
  | "cancelled"
  | "expired"
  | "no_driver";

export type RideStatus =
  | "assigned"
  | "driver_en_route"
  | "driver_arrived"
  | "boarding"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "interrupted";

export type RideParticipantStatus =
  | "expected"
  | "boarded"
  | "dropped_off"
  | "cancelled"
  | "no_show";

export interface RealRideGateStatus {
  realOperationalEnabled: boolean;
  effectiveMode: "SIMULATED" | "REAL";
  envFlagEnabled: boolean;
  policyFlagEnabled: boolean;
  commercialDispatchAuthorized: boolean;
  securityBlockersCleared: boolean;
  phase6RealEnabled: boolean;
  phase7RealEnabled: boolean;
  blockingReasons: string[];
}

export interface RideRequestDTO {
  id: string;
  requestCode: string;
  dataMode: "SIMULATED" | "REAL";
  requestType: "individual" | "pooled";
  sourceProposalId: string | null;
  corridorId: string;
  pickupStationCode: string;
  pickupZoneCode: string;
  pickupZoneReviewStatus: string;
  isSimulatedZoneFallback: boolean;
  requiredSeats: number;
  vehicleCategory: string;
  status: RideRequestStatus;
  active: boolean;
  version: number;
  requestedDepartureUtc: string;
  expiresAtUtc: string;
  assignedRideId: string | null;
  closedReason: string | null;
  fareSnapshot: {
    currency: "INR";
    totalEstimatedPaise: number;
    farePolicyVersionTag: string;
    quoteHash: string;
    provenance: string;
    isFictionalSimulationTariff: boolean;
    routingProviderId: string;
    routingProvenance: string;
    routingDisclaimer: string;
    totalDistanceMeters: number;
    totalDurationMinutes: number;
    itineraryStops: Array<{
      stopIndex: number;
      action: "pickup" | "drop_off";
      displayLabel: string;
      distanceFromPrevMeters: number;
      onboardSeatsAfter: number;
    }>;
  };
  selfParty: {
    partySize: number;
    coarseDestinationLabel: string;
    soloEstimatedPaise: number | null;
    acceptedSharePaise: number;
    dispatchConsentGranted: boolean;
    dispatchConsentedAtUtc: string | null;
  } | null;
  coPartiesSummary: Array<{
    coRiderLabel: string;
    partySize: number;
    coarseDestinationLabel: string;
    dispatchConsentGranted: boolean;
  }>;
  consentedPartiesCount: number;
  totalPartiesCount: number;
  disclaimer: string;
}

export interface RideDTO {
  id: string;
  rideCode: string;
  rideRequestId: string;
  dataMode: "SIMULATED" | "REAL";
  rideType: "solo" | "pooled";
  corridorId: string;
  pickupStationCode: string;
  pickupZoneCode: string;
  pickupZoneReviewStatus: string;
  isSimulatedZoneFallback: boolean;
  driverDisplayName: string;
  vehicleCategory: string;
  vehicleRegistrationDisplay: string;
  vehicleSeatingCapacity: number;
  requiredSeats: number;
  status: RideStatus;
  active: boolean;
  aggregateVersion: number;
  itineraryStops: Array<{
    stopIndex: number;
    action: "pickup" | "drop_off";
    displayLabel: string;
    distanceFromPrevMeters: number;
    onboardSeatsAfter: number;
    status: "pending" | "reached" | "skipped";
    reachedAtUtc: string | null;
  }>;
  totalEstimatedFarePaise: number | null;
  currency: "INR";
  farePolicyVersionTag: string;
  isFictionalSimulationTariff: boolean;
  routingProviderId: string;
  routingProvenance: string;
  routingDisclaimer: string;
  totalDistanceMeters: number;
  totalDurationMinutes: number;
  latestDriverLocation: {
    source: string;
    stationCode?: string | null;
    displayLabel: string;
    updatedAtUtc?: string | null;
    isSimulated: boolean;
  } | null;
  assignedAtUtc: string;
  enRouteAtUtc: string | null;
  arrivedAtUtc: string | null;
  boardingStartedAtUtc: string | null;
  startedAtUtc: string | null;
  completedAtUtc: string | null;
  cancelledAtUtc: string | null;
  interruptedAtUtc: string | null;
  terminalReasonCode: string | null;
  terminalReasonNote: string | null;
  pickupConfirmationMeta: {
    issued: boolean;
    consumed: boolean;
    expiresAtUtc: string | null;
    attemptCount: number;
    maxAttempts: number;
    lockedOut: boolean;
  } | null;
  participants: Array<{
    id: string;
    isSelf: boolean;
    passengerLabel: string;
    partySize: number;
    coarseDestinationLabel: string;
    dropoffStopIndex: number;
    estimatedFarePaise: number | null;
    status: RideParticipantStatus;
    boardedAtUtc: string | null;
    droppedOffAtUtc: string | null;
    terminalReason: string | null;
  }>;
  disclaimer: string;
}

export interface DriverRideOfferDTO {
  id: string;
  offerCode: string;
  rideRequestId: string;
  dataMode: "SIMULATED" | "REAL";
  requestType: "individual" | "pooled";
  pickupStationCode: string;
  pickupZoneCode: string;
  requiredSeats: number;
  roundNumber: number;
  score: number;
  scoreBreakdown: {
    proximityComponent: number;
    seatFitComponent: number;
    commitmentAlignmentComponent: number;
  };
  reasonCodes: string[];
  straightLineDistanceMeters: number | null;
  expiresAtUtc: string;
  estimatedTotalFarePaise: number;
  isFictionalSimulationTariff: boolean;
  routingProvenance: string;
  totalDistanceMeters: number;
  totalDurationMinutes: number;
  itinerarySummary: Array<{
    stopIndex: number;
    action: "pickup" | "drop_off";
    displayLabel: string;
  }>;
}

export interface RideEventDTO {
  id: string;
  sequence: number;
  eventType: string;
  aggregateVersion: number;
  stationCode: string;
  zoneCode: string;
  reasonCode: string | null;
  safeSummary: string;
  provenance: string;
  occurredAtUtc: string;
}

export interface RideChatResponse {
  thread: {
    id: string;
    rideId: string;
    passengerUserId: string;
    status: "open" | "closed";
    closedAtUtc: string | null;
  } | null;
  availablePartyThreads: Array<{
    passengerUserId: string;
    label: string;
    status: "open" | "closed";
  }>;
  messages: Array<{
    id: string;
    senderRole: "passenger" | "driver";
    senderIsSelf: boolean;
    messageType: "text" | "preset";
    body: string;
    sentAtUtc: string;
  }>;
}

export interface NotificationItemDTO {
  id: string;
  category: "ride" | "offer" | "safety" | "system";
  dataMode: "SIMULATED" | "REAL";
  isSimulated: boolean;
  title: string;
  body: string;
  deepLink: string | null;
  rideId: string | null;
  readAtUtc: string | null;
  createdAt: string;
}

export interface OperatorRidesOverviewDTO {
  operatorId: string;
  dataMode: "SIMULATED" | "REAL";
  realOperationalEnabled: boolean;
  eligibleOrgDriversCount: number;
  activeOffersCount: number;
  ridesByStatus: Array<{ status: string; count: number; totalSeats: number }>;
  recentOrgRidesSummary: Array<{
    rideCode: string;
    rideType: string;
    pickupStationCode: string;
    pickupZoneCode: string;
    requiredSeats: number;
    status: string;
    assignedAtUtc: string;
    completedAtUtc: string | null;
    terminalReasonCode: string | null;
  }>;
  privacyNotice: string;
  earningsNotice: string;
}

export interface AdminRidesDiagnosticsDTO {
  gate: RealRideGateStatus;
  policy: {
    versionTag: string;
    allowRealOperationalRides: boolean;
    commercialDispatchAuthorized: boolean;
    securityBlockersCleared: boolean;
    requestTtlSeconds: number;
    offerTtlSeconds: number;
    pickupCodeTtlSeconds: number;
    maxOfferRounds: number;
    updatedAt: string;
  };
  reconciled: {
    expiredOffers: number;
    expiredRequests: number;
    closedChatThreads: number;
  };
  requestCounts: Array<{ _id: { dataMode: string; status: string }; count: number }>;
  rideCounts: Array<{ _id: { dataMode: string; status: string }; count: number }>;
  activeOffers: Array<{
    id: string;
    offerCode: string;
    pickupStationCode: string;
    pickupZoneCode: string;
    roundNumber: number;
    expiresAtUtc: string;
  }>;
  activeRequests: Array<{
    id: string;
    requestCode: string;
    requestType: string;
    dataMode: string;
    pickupStationCode: string;
    pickupZoneCode: string;
    requiredSeats: number;
    status: string;
    expiresAtUtc: string;
  }>;
  recentRides: Array<{
    id: string;
    rideCode: string;
    rideType: string;
    dataMode: string;
    pickupStationCode: string;
    pickupZoneCode: string;
    requiredSeats: number;
    status: string;
    aggregateVersion: number;
    assignedAtUtc: string;
    completedAtUtc: string | null;
    terminalReasonCode: string | null;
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
