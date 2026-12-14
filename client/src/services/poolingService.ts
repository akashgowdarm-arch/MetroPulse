import { apiClient } from "./apiClient";
import type {
  AdminPoolingDiagnosticsResponse,
  DriverPoolingContextResponse,
  OperatorPoolingOverviewResponse,
  PoolingIntentRecord,
  PoolingPolicySummaryResponse,
  PoolingProposalView,
  RealPoolingGateStatus,
} from "@/types/pooling";

export async function fetchActivePoolingPolicy(): Promise<PoolingPolicySummaryResponse> {
  const res = await apiClient.get<PoolingPolicySummaryResponse>(
    "/pooling/policies/active"
  );
  return res.data;
}

export async function fetchMyPoolingIntents(): Promise<{
  intents: PoolingIntentRecord[];
  gate: RealPoolingGateStatus;
}> {
  const res = await apiClient.get("/pooling/intents/me");
  return res.data;
}

export async function createPoolingIntent(payload: {
  pickupStationCode: string;
  pickupZoneCode: string;
  destinationLat: number;
  destinationLng: number;
  destinationDisplayArea: string;
  partySize: number;
  requestedDepartureUtc: string;
  departureFlexMinutes: number;
  maxExtraDetourMinutes: number;
  maxExtraDetourMeters: number;
  sharingOptIn: boolean;
  preferredVehicleCategory?: "auto_rickshaw" | "electric_auto" | "shared_shuttle" | null;
  idempotencyKey?: string;
}): Promise<{
  intent: PoolingIntentRecord;
  gate: RealPoolingGateStatus;
  disclosure: string;
}> {
  const res = await apiClient.post("/pooling/intents", payload);
  return res.data;
}

export async function cancelPoolingIntent(
  intentId: string,
  reason?: string
): Promise<{ intent: PoolingIntentRecord }> {
  const res = await apiClient.post(`/pooling/intents/${intentId}/cancel`, reason ? { reason } : {});
  return res.data;
}

export async function generatePoolingMatches(
  intentId: string,
  idempotencyKey?: string
): Promise<{
  matched: boolean;
  proposal: PoolingProposalView | null;
  noMatchReasons: string[];
  evaluatedCandidatesCount: number;
  disclosure?: string;
}> {
  const res = await apiClient.post(
    `/pooling/intents/${intentId}/matches`,
    idempotencyKey ? { idempotencyKey } : {}
  );
  return res.data;
}

export async function fetchMyPoolingProposals(): Promise<{
  proposals: PoolingProposalView[];
}> {
  const res = await apiClient.get("/pooling/proposals/me");
  return res.data;
}

export async function acceptPoolingProposal(
  proposalId: string,
  payload: { quoteVersion: number; idempotencyKey?: string }
): Promise<{ committed: boolean; proposal: PoolingProposalView; idempotentReplay: boolean }> {
  const res = await apiClient.post(`/pooling/proposals/${proposalId}/accept`, payload);
  return res.data;
}

export async function declinePoolingProposal(
  proposalId: string,
  reason?: string
): Promise<{ proposal: PoolingProposalView }> {
  const res = await apiClient.post(
    `/pooling/proposals/${proposalId}/decline`,
    reason ? { reason } : {}
  );
  return res.data;
}

export async function cancelPoolingProposal(
  proposalId: string,
  reason?: string
): Promise<{ proposal: PoolingProposalView }> {
  const res = await apiClient.post(
    `/pooling/proposals/${proposalId}/cancel`,
    reason ? { reason } : {}
  );
  return res.data;
}

export async function fetchDriverPoolingContext(): Promise<DriverPoolingContextResponse> {
  const res = await apiClient.get<DriverPoolingContextResponse>(
    "/drivers/me/pooling-context"
  );
  return res.data;
}

export async function fetchOperatorPoolingOverview(
  operatorId: string
): Promise<OperatorPoolingOverviewResponse> {
  const res = await apiClient.get<OperatorPoolingOverviewResponse>(
    `/operators/${operatorId}/pooling/overview`
  );
  return res.data;
}

export async function fetchAdminPoolingDiagnostics(): Promise<AdminPoolingDiagnosticsResponse> {
  const res = await apiClient.get<AdminPoolingDiagnosticsResponse>(
    "/admin/pooling/diagnostics"
  );
  return res.data;
}

export async function updateAdminPoolingPolicy(payload: {
  minCompatibilityScore?: number;
  simulatedPoolSeatsPerZoneWindow?: number;
  baseFarePaise?: number;
  perKmRatePaise?: number;
  attributionMethod?: "segment_seat_proportional" | "equal_party_split";
  allowRealOperationalPooling?: boolean;
  reason: string;
}): Promise<unknown> {
  const res = await apiClient.patch("/admin/pooling/policies", payload);
  return res.data;
}

export async function reconcileAdminPooling(): Promise<{
  reconciled: {
    expiredProposals: number;
    expiredIntents: number;
    releasedHolds: number;
  };
}> {
  const res = await apiClient.post("/admin/pooling/reconcile");
  return res.data;
}
