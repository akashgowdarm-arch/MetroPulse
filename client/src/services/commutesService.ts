import { apiClient } from "./apiClient";
import type {
  AdminCommuteDiagnosticsDTO,
  CommuteDemandSignalResponse,
  CommuteDirection,
  CommuteLegLabel,
  CommuteOccurrenceDTO,
  CommuteRidePreference,
  CommuteStatusResponse,
  RecurringMatchSuggestionDTO,
  ScheduledCommuteDTO,
} from "@/types/commutes";

export async function fetchCommuteStatus(): Promise<CommuteStatusResponse> {
  const res = await apiClient.get("/commutes/status");
  return res.data;
}

export async function previewCommuteDates(payload: {
  startDateLocal: string;
  endDateLocal: string;
  weekdays: number[];
  localTimeHHMM: string;
  timezone?: string;
}): Promise<{
  timezone: string;
  horizonDays: number;
  previewDates: Array<{
    localDate: string;
    serviceDateIst: string;
    desiredDepartureUtc: string;
  }>;
}> {
  const res = await apiClient.post("/commutes/preview", payload);
  return res.data;
}

export async function fetchMyCommutes(): Promise<{ commutes: ScheduledCommuteDTO[] }> {
  const res = await apiClient.get("/commutes");
  return res.data;
}

export async function createScheduledCommute(payload: {
  nickname: string;
  legLabel: CommuteLegLabel;
  direction: CommuteDirection;
  timezone?: string;
  weekdays: number[];
  localTimeHHMM: string;
  startDateLocal: string;
  endDateLocal?: string;
  departureFlexMinutes?: number;
  stationCode: string;
  pickupZoneCode: string;
  destinationLat: number;
  destinationLng: number;
  destinationDisplayArea: string;
  partySize: number;
  ridePreference: CommuteRidePreference;
  maxExtraDetourMinutes?: number;
  maxExtraDetourMeters?: number;
  maxEstimatedFarePaise?: number | null;
  remindersEnabled?: boolean;
  reminderLeadMinutes?: number;
  planningConsentGranted: boolean;
  institutionLabel?: string | null;
  idempotencyKey?: string;
}): Promise<{ commute: ScheduledCommuteDTO; materializedCount: number }> {
  const res = await apiClient.post("/commutes", payload);
  return res.data;
}

export async function updateScheduledCommute(
  commuteId: string,
  payload: {
    expectedVersion: number;
    nickname?: string;
    weekdays?: number[];
    localTimeHHMM?: string;
    endDateLocal?: string;
    departureFlexMinutes?: number;
    ridePreference?: CommuteRidePreference;
    maxEstimatedFarePaise?: number | null;
    remindersEnabled?: boolean;
  }
): Promise<{ commute: ScheduledCommuteDTO }> {
  const res = await apiClient.patch(`/commutes/${commuteId}`, payload);
  return res.data;
}

export async function duplicateScheduledCommute(
  commuteId: string,
  payload: { nickname?: string; legLabel?: CommuteLegLabel; localTimeHHMM?: string } = {}
): Promise<{ commute: ScheduledCommuteDTO; materializedCount: number }> {
  const res = await apiClient.post(`/commutes/${commuteId}/duplicate`, payload);
  return res.data;
}

export async function pauseScheduledCommute(
  commuteId: string,
  pauseUntilDateLocal?: string | null
): Promise<{ commute: ScheduledCommuteDTO }> {
  const res = await apiClient.post(`/commutes/${commuteId}/pause`, {
    pauseUntilDateLocal: pauseUntilDateLocal ?? null,
  });
  return res.data;
}

export async function resumeScheduledCommute(
  commuteId: string
): Promise<{ commute: ScheduledCommuteDTO }> {
  const res = await apiClient.post(`/commutes/${commuteId}/resume`, {});
  return res.data;
}

export async function archiveScheduledCommute(commuteId: string): Promise<{
  commute: ScheduledCommuteDTO;
  liveRidesPreservedCount: number;
  notice: string;
}> {
  const res = await apiClient.post(`/commutes/${commuteId}/archive`, {});
  return res.data;
}

export async function fetchUpcomingOccurrences(
  commuteId?: string
): Promise<{ occurrences: CommuteOccurrenceDTO[] }> {
  const url = commuteId
    ? `/commutes/${commuteId}/occurrences`
    : "/commutes/occurrences/upcoming";
  const res = await apiClient.get(url);
  return res.data;
}

export async function fetchMatchSuggestions(commuteId: string): Promise<{
  suggestions: RecurringMatchSuggestionDTO[];
  noMatchReasons: string[];
  evaluatedDates: number;
}> {
  const res = await apiClient.get(`/commutes/${commuteId}/suggestions`);
  return res.data;
}

export async function skipCommuteOccurrence(
  occurrenceId: string,
  reason?: string
): Promise<{ occurrence: CommuteOccurrenceDTO }> {
  const res = await apiClient.post(`/commutes/occurrences/${occurrenceId}/skip`, {
    reason,
  });
  return res.data;
}

export async function overrideCommuteOccurrence(
  occurrenceId: string,
  payload: {
    expectedVersion: number;
    localTimeHHMM?: string;
    departureFlexMinutes?: number;
    ridePreference?: CommuteRidePreference;
    reason?: string;
  }
): Promise<{ occurrence: CommuteOccurrenceDTO }> {
  const res = await apiClient.post(`/commutes/occurrences/${occurrenceId}/override`, payload);
  return res.data;
}

export async function reviewCommuteOccurrence(
  occurrenceId: string
): Promise<{ occurrence: CommuteOccurrenceDTO }> {
  const res = await apiClient.post(`/commutes/occurrences/${occurrenceId}/review`, {});
  return res.data;
}

export async function prepareOccurrencePool(occurrenceId: string): Promise<{
  occurrence: CommuteOccurrenceDTO;
  poolingMatch: Record<string, unknown>;
}> {
  const res = await apiClient.post(`/commutes/occurrences/${occurrenceId}/prepare-pool`, {});
  return res.data;
}

export async function confirmCommuteOccurrence(
  occurrenceId: string,
  payload: {
    expectedVersion: number;
    expectedQuoteHash: string;
    choice: "solo" | "shared";
    perOccurrenceConsentGranted: boolean;
    dispatchNow?: boolean;
  }
): Promise<{
  occurrence: CommuteOccurrenceDTO;
  handedOff: boolean;
  rideRequest: Record<string, unknown> | null;
  notice?: string;
}> {
  const res = await apiClient.post(`/commutes/occurrences/${occurrenceId}/confirm`, payload);
  return res.data;
}

export async function fetchDriverCommuteDemand(
  stationCode?: string
): Promise<CommuteDemandSignalResponse> {
  const res = await apiClient.get("/drivers/me/commute-demand", {
    params: stationCode ? { stationCode } : undefined,
  });
  return res.data;
}

export async function fetchOperatorCommuteOverview(
  operatorId: string
): Promise<CommuteDemandSignalResponse> {
  const res = await apiClient.get(`/operators/${operatorId}/commutes/overview`);
  return res.data;
}

export async function fetchAdminCommuteDiagnostics(): Promise<AdminCommuteDiagnosticsDTO> {
  const res = await apiClient.get("/admin/commutes/diagnostics");
  return res.data;
}

export async function adminReconcileCommutes(payload: {
  reason: string;
  dryRun?: boolean;
}): Promise<{
  dryRun: boolean;
  summary: Record<string, unknown>;
}> {
  const res = await apiClient.post("/admin/commutes/reconcile", payload);
  return res.data;
}

export async function adminUpdateCommutePolicy(payload: {
  defaultHorizonDays?: number;
  matchingLeadMinutes?: number;
  dispatchLeadMinutes?: number;
  occurrenceReviewTtlMinutes?: number;
  allowRealOperationalCommutes?: boolean;
  reason: string;
}): Promise<{
  policy: AdminCommuteDiagnosticsDTO["policy"];
  gate: AdminCommuteDiagnosticsDTO["gate"];
  notice: string;
}> {
  const res = await apiClient.patch("/admin/commutes/policies", payload);
  return res.data;
}
