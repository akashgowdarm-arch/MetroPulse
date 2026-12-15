import { apiClient } from "./apiClient";
import type {
  AdminRidesDiagnosticsDTO,
  DriverRideOfferDTO,
  NotificationItemDTO,
  OperatorRidesOverviewDTO,
  RealRideGateStatus,
  RideChatResponse,
  RideDTO,
  RideEventDTO,
  RideRequestDTO,
} from "@/types/rides";

export async function fetchRideDataStatus(): Promise<{
  dataMode: "SIMULATED" | "REAL";
  realOperationalEnabled: boolean;
  policyVersion: string;
  blockingReasons: string[];
}> {
  const res = await apiClient.get("/rides/data-status");
  return res.data;
}

export async function bookStationAuto(payload: {
  pickupStationCode: string;
  idempotencyKey: string;
}): Promise<{ rideRequest: RideRequestDTO }> {
  const res = await apiClient.post("/rides/requests/station-auto", payload);
  return res.data;
}

export async function createIndividualRideRequest(payload: {
  pickupStationCode: string;
  pickupZoneCode: string;
  destinationLat: number;
  destinationLng: number;
  destinationDisplayArea: string;
  partySize: number;
  requestedDepartureUtc: string;
  vehicleCategory?: "auto_rickshaw" | "electric_auto" | "shared_shuttle";
  simulationConsentGranted: boolean;
  idempotencyKey?: string;
}): Promise<{ rideRequest: RideRequestDTO; gate: RealRideGateStatus }> {
  const res = await apiClient.post("/rides/requests", payload);
  return res.data;
}

export async function convertPoolingProposalToRideRequest(payload: {
  proposalId: string;
  quoteVersion: number;
  confirmDispatchNow?: boolean;
  idempotencyKey?: string;
}): Promise<{ rideRequest: RideRequestDTO; alreadyConverted: boolean }> {
  const res = await apiClient.post("/rides/requests/from-pooling", payload);
  return res.data;
}

export async function fetchMyRideRequests(): Promise<{ requests: RideRequestDTO[] }> {
  const res = await apiClient.get("/rides/requests/me");
  return res.data;
}

export async function confirmRideRequestDispatch(
  requestId: string,
  idempotencyKey?: string
): Promise<{
  rideRequest: RideRequestDTO;
  allConsented: boolean;
  offerDispatched: boolean;
}> {
  const res = await apiClient.post(
    `/rides/requests/${requestId}/confirm`,
    idempotencyKey ? { idempotencyKey } : {}
  );
  return res.data;
}

export async function cancelRideRequest(
  requestId: string,
  reason?: string
): Promise<{ rideRequest: RideRequestDTO }> {
  const res = await apiClient.post(
    `/rides/requests/${requestId}/cancel`,
    reason ? { reason } : {}
  );
  return res.data;
}

export async function fetchMyRides(): Promise<{ rides: RideDTO[] }> {
  const res = await apiClient.get("/rides/me");
  return res.data;
}

export async function fetchRideEvents(
  rideId: string,
  afterSequence = 0
): Promise<{ events: RideEventDTO[] }> {
  const res = await apiClient.get(`/rides/${rideId}/events`, {
    params: { afterSequence },
  });
  return res.data;
}

export async function issuePickupCode(rideId: string): Promise<{
  pickupCode: string;
  expiresAtUtc: string;
  maxAttempts: number;
  disclosure: string;
}> {
  const res = await apiClient.post(`/rides/${rideId}/pickup-confirmation`, {});
  return res.data;
}

export async function cancelRide(
  rideId: string,
  reason?: string
): Promise<{ ride: RideDTO }> {
  const res = await apiClient.post(`/rides/${rideId}/cancel`, reason ? { reason } : {});
  return res.data;
}

export async function interruptRide(
  rideId: string,
  reason?: string
): Promise<{ ride: RideDTO }> {
  const res = await apiClient.post(`/rides/${rideId}/interrupt`, reason ? { reason } : {});
  return res.data;
}

// Driver offer & trip execution calls
export async function fetchDriverRideOffers(): Promise<{ offers: DriverRideOfferDTO[] }> {
  const res = await apiClient.get("/drivers/me/ride-offers");
  return res.data;
}

export async function acceptDriverRideOffer(
  offerId: string,
  idempotencyKey?: string
): Promise<{ ride: RideDTO }> {
  const res = await apiClient.post(
    `/drivers/me/ride-offers/${offerId}/accept`,
    idempotencyKey ? { idempotencyKey } : {}
  );
  return res.data;
}

export async function declineDriverRideOffer(
  offerId: string,
  reason?: string
): Promise<{ declined: boolean }> {
  const res = await apiClient.post(
    `/drivers/me/ride-offers/${offerId}/decline`,
    reason ? { reason } : {}
  );
  return res.data;
}

export async function fetchDriverActiveRide(): Promise<{ ride: RideDTO | null }> {
  const res = await apiClient.get("/drivers/me/active-ride");
  return res.data;
}

export async function transitionDriverRide(
  rideId: string,
  action: "en-route" | "arrive" | "boarding-start" | "start" | "complete",
  expectedVersion?: number
): Promise<{ ride: RideDTO }> {
  const res = await apiClient.post(
    `/rides/${rideId}/${action}`,
    expectedVersion ? { expectedVersion } : {}
  );
  return res.data;
}

export async function verifyAndBoardParticipant(
  rideId: string,
  payload: { participantId: string; pickupCode: string }
): Promise<{ ride: RideDTO }> {
  const res = await apiClient.post(`/rides/${rideId}/board`, payload);
  return res.data;
}

export async function markParticipantNoShow(
  rideId: string,
  payload: { participantId: string; reason: string }
): Promise<{ ride: RideDTO }> {
  const res = await apiClient.post(`/rides/${rideId}/no-show`, payload);
  return res.data;
}

export async function dropOffParticipant(
  rideId: string,
  participantId: string
): Promise<{ ride: RideDTO }> {
  const res = await apiClient.post(`/rides/${rideId}/drop-off`, { participantId });
  return res.data;
}

export async function updateRideLocationProgress(
  rideId: string,
  stationCode: string
): Promise<{ ride: RideDTO }> {
  const res = await apiClient.post(`/rides/${rideId}/location`, { stationCode });
  return res.data;
}

// Scoped Private Chat & Notifications
export async function fetchRideChat(
  rideId: string,
  passengerPartyUserId?: string
): Promise<RideChatResponse> {
  const res = await apiClient.get(`/rides/${rideId}/messages`, {
    params: passengerPartyUserId ? { passengerPartyUserId } : undefined,
  });
  return res.data;
}

export async function sendRideChat(
  rideId: string,
  payload: {
    body: string;
    messageType?: "text" | "preset";
    passengerPartyUserId?: string;
    clientMessageId?: string;
  }
): Promise<{ message: RideChatResponse["messages"][number] }> {
  const res = await apiClient.post(`/rides/${rideId}/messages`, payload);
  return res.data;
}

export async function fetchMyNotifications(): Promise<{
  unreadCount: number;
  notifications: NotificationItemDTO[];
}> {
  const res = await apiClient.get("/notifications");
  return res.data;
}

export async function markNotificationRead(id: string): Promise<void> {
  await apiClient.patch(`/notifications/${id}/read`);
}

export async function markAllNotificationsRead(): Promise<void> {
  await apiClient.post("/notifications/read-all");
}

// Operator & Admin endpoints
export async function fetchOperatorRidesOverview(
  operatorId: string
): Promise<OperatorRidesOverviewDTO> {
  const res = await apiClient.get(`/operators/${operatorId}/rides/overview`);
  return res.data;
}

export async function fetchAdminRidesDiagnostics(): Promise<AdminRidesDiagnosticsDTO> {
  const res = await apiClient.get("/admin/rides/diagnostics");
  return res.data;
}

export async function reconcileAdminRides(): Promise<{
  reconciled: {
    expiredOffers: number;
    expiredRequests: number;
    closedChatThreads: number;
  };
}> {
  const res = await apiClient.post("/admin/rides/reconcile");
  return res.data;
}

export async function updateAdminRidePolicy(payload: {
  requestTtlSeconds?: number;
  offerTtlSeconds?: number;
  pickupCodeTtlSeconds?: number;
  maxOfferRounds?: number;
  reason: string;
}): Promise<{ gate: RealRideGateStatus }> {
  const res = await apiClient.patch("/admin/rides/policies", payload);
  return res.data;
}

export async function adminCancelRideRequest(
  requestId: string,
  reason: string
): Promise<void> {
  await apiClient.post(`/admin/rides/requests/${requestId}/cancel`, { reason });
}

export async function adminExpireRideOffer(
  offerId: string,
  reason: string
): Promise<void> {
  await apiClient.post(`/admin/rides/offers/${offerId}/expire`, { reason });
}

export async function adminFlagRideSupport(
  rideId: string,
  payload: { reason: string; markInterrupted?: boolean }
): Promise<void> {
  await apiClient.post(`/admin/rides/${rideId}/flag`, payload);
}
