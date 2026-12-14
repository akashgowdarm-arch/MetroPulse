import { apiClient } from "./apiClient";
import type {
  AdminPositioningDiagnosticsResponse,
  AdminPositioningPolicyFull,
  CorridorSupplyResponse,
  DriverLocationSource,
  DriverPositioningStatusResponse,
  OperatorPositioningOverviewResponse,
  PositioningAvailabilityState,
  PositioningCommitmentRecord,
  PositioningHorizon,
  PositioningRecommendationRecord,
  RealOperationalGateStatus,
} from "@/types/positioning";

export async function fetchDriverPositioningStatus(): Promise<DriverPositioningStatusResponse> {
  const res = await apiClient.get<DriverPositioningStatusResponse>(
    "/positioning/me/status"
  );
  return res.data;
}

export async function updateDriverAvailability(payload: {
  status?: PositioningAvailabilityState;
  declaredAvailableSeats?: number;
  selectedVehicleId?: string | null;
  preferredStationCodes?: string[];
  maxDeadheadMeters?: number;
  locationConsentGranted?: boolean;
  expectedVersion?: number;
}): Promise<DriverPositioningStatusResponse> {
  const res = await apiClient.patch<DriverPositioningStatusResponse>(
    "/drivers/me/availability",
    payload
  );
  return res.data;
}

export async function sendDriverHeartbeat(): Promise<{
  acknowledged: boolean;
  status: PositioningAvailabilityState;
  lastHeartbeatUtc: string;
  expiresAtUtc: string;
}> {
  const res = await apiClient.post("/drivers/me/availability/heartbeat");
  return res.data;
}

export async function submitDriverLocation(payload: {
  source: DriverLocationSource;
  lat?: number;
  lng?: number;
  accuracyMeters?: number | null;
  manualStationCode?: string | null;
  capturedAtUtc?: string;
}): Promise<DriverPositioningStatusResponse> {
  const res = await apiClient.post<DriverPositioningStatusResponse>(
    "/drivers/me/location",
    payload
  );
  return res.data;
}

export async function deleteDriverLocation(
  revokeConsent = false
): Promise<DriverPositioningStatusResponse> {
  const res = await apiClient.delete<DriverPositioningStatusResponse>(
    `/drivers/me/location?revokeConsent=${revokeConsent ? "true" : "false"}`
  );
  return res.data;
}

export async function refreshDriverRecommendations(
  horizon: PositioningHorizon = 15
): Promise<{
  recommendation: PositioningRecommendationRecord;
  forecastStatus: string;
  forecastUnavailableReason: string | null;
}> {
  const res = await apiClient.post(
    `/positioning/me/recommendations/refresh?horizon=${horizon}`
  );
  return res.data;
}

export async function acceptPositioningRecommendation(
  recommendationId: string,
  payload: { stationCode?: string; zoneCode?: string; idempotencyKey?: string }
): Promise<{
  commitment: PositioningCommitmentRecord;
  recommendation: PositioningRecommendationRecord;
  idempotentReplay: boolean;
}> {
  const res = await apiClient.post(
    `/positioning/me/recommendations/${recommendationId}/accept`,
    payload
  );
  return res.data;
}

export async function declinePositioningRecommendation(
  recommendationId: string,
  reason?: string
): Promise<{ recommendation: PositioningRecommendationRecord }> {
  const res = await apiClient.post(
    `/positioning/me/recommendations/${recommendationId}/decline`,
    reason ? { reason } : {}
  );
  return res.data;
}

export async function cancelPositioningCommitment(
  commitmentId: string,
  reason?: string
): Promise<unknown> {
  const res = await apiClient.post(
    `/positioning/me/commitments/${commitmentId}/cancel`,
    reason ? { reason } : {}
  );
  return res.data;
}

export async function reportCommitmentArrival(
  commitmentId: string
): Promise<{ commitment: PositioningCommitmentRecord }> {
  const res = await apiClient.post(
    `/positioning/me/commitments/${commitmentId}/arrival`
  );
  return res.data;
}

export async function fetchDriverPositioningHistory(): Promise<{
  recommendations: PositioningRecommendationRecord[];
  commitments: PositioningCommitmentRecord[];
}> {
  const res = await apiClient.get("/positioning/me/history");
  return res.data;
}

export async function fetchCorridorSupply(
  corridorId = "purple-indiranagar-whitefield",
  horizon: PositioningHorizon = 15
): Promise<CorridorSupplyResponse> {
  const res = await apiClient.get<CorridorSupplyResponse>(
    `/positioning/corridors/${corridorId}/supply?horizon=${horizon}`
  );
  return res.data;
}

export async function fetchOperatorPositioningOverview(
  operatorId: string,
  horizon: PositioningHorizon = 15
): Promise<OperatorPositioningOverviewResponse> {
  const res = await apiClient.get<OperatorPositioningOverviewResponse>(
    `/operators/${operatorId}/positioning/overview?horizon=${horizon}`
  );
  return res.data;
}

export async function fetchAdminPositioningDiagnostics(): Promise<AdminPositioningDiagnosticsResponse> {
  const res = await apiClient.get<AdminPositioningDiagnosticsResponse>(
    "/admin/positioning/diagnostics"
  );
  return res.data;
}

export async function fetchAdminPositioningPolicies(): Promise<{
  activePolicy: AdminPositioningPolicyFull;
  policies: AdminPositioningPolicyFull[];
}> {
  const res = await apiClient.get("/admin/positioning/policies");
  return res.data;
}

export async function updateAdminPositioningPolicy(payload: {
  allowRealOperationalPositioning?: boolean;
  validatedForRealOperations?: boolean;
  cooldownSeconds?: number;
  maxDeadheadMeters?: number;
  simulatedZoneDefaultCapacity?: number;
  reason: string;
}): Promise<{
  policy: AdminPositioningPolicyFull;
  gate: RealOperationalGateStatus;
}> {
  const res = await apiClient.patch("/admin/positioning/policies", payload);
  return res.data;
}
