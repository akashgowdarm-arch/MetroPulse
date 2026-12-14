import { apiClient } from "@/services/apiClient";
import type {
  AdminDisruptionDiagnosticsDTO,
  CorridorDisruptionOverviewDTO,
  DisruptionAlternativeResponseDTO,
  DisruptionAssessmentDTO,
  DisruptionLifecycleState,
} from "@/types/disruptions";

export async function fetchCorridorDisruptionOverview(mode?: "SIMULATED" | "REAL") {
  const qs = mode ? `?mode=${mode}` : "";
  const { data } = await apiClient.get<CorridorDisruptionOverviewDTO>(
    `/disruptions/overview${qs}`
  );
  return data;
}

export async function assessDisruptionImpact(payload: {
  dataMode?: "SIMULATED" | "REAL";
  contextType?: string;
  stationCode?: string;
  pickupZoneCode?: string;
  direction?:
    | "eastbound_whitefield"
    | "westbound_challaghatta"
    | "station_to_destination"
    | "destination_to_station";
}) {
  const { data } = await apiClient.post<{
    assessment: DisruptionAssessmentDTO;
    digest: string;
    matchingCount: number;
  }>("/disruptions/assess", payload);
  return data;
}

export async function recommendDisruptionAlternatives(payload: {
  dataMode?: "SIMULATED" | "REAL";
  stationCode: string;
  pickupZoneCode?: string;
  destinationLat?: number;
  destinationLng?: number;
  destinationDisplayArea?: string;
  partySize?: number;
  direction?: "station_to_destination" | "destination_to_station";
}) {
  const { data } = await apiClient.post<DisruptionAlternativeResponseDTO>(
    "/disruptions/alternatives",
    payload
  );
  return data;
}

export async function selectDisruptionAlternative(
  alternativeId: string,
  payload: { selectedRank: number; expectedQuoteHash: string }
) {
  const { data } = await apiClient.post<{
    chosenOption: { candidateStationCode: string; candidateZoneCode: string };
    nextStepGuidance: string;
  }>(`/disruptions/alternatives/${alternativeId}/select`, payload);
  return data;
}

export async function fetchDriverDisruptionAdvisories() {
  const { data } = await apiClient.get<{
    dataMode: string;
    isSimulated: boolean;
    activeCommitmentAdvisory: {
      commitmentId: string;
      stationCode: string;
      zoneCode: string;
      impactedBySimulatedDisruption: boolean;
      penaltyFreeCancelAvailable: boolean;
    } | null;
    impactedPendingOffersCount: number;
    simulatedActiveDisruptions: CorridorDisruptionOverviewDTO["simulatedActiveDisruptions"];
    informationalRealNotices: CorridorDisruptionOverviewDTO["informationalRealNotices"];
    realFeedStatus: CorridorDisruptionOverviewDTO["realFeedStatus"];
    disclaimer: string;
  }>("/drivers/me/disruption-advisories");
  return data;
}

export async function fetchOperatorDisruptionOverview(operatorId: string) {
  const { data } = await apiClient.get<{
    operatorId: string;
    organizationName: string;
    dataMode: string;
    fleetActiveVehicles: number;
    activeSimulatedCommitments: number;
    commitmentsAtDisruptedStations: number;
    waitEstimateAvailable: boolean;
    simulatedActiveDisruptions: CorridorDisruptionOverviewDTO["simulatedActiveDisruptions"];
    informationalRealNotices: CorridorDisruptionOverviewDTO["informationalRealNotices"];
    realFeedStatus: CorridorDisruptionOverviewDTO["realFeedStatus"];
    note: string;
  }>(`/operators/${operatorId}/disruptions/overview`);
  return data;
}

export async function fetchAdminDisruptionDiagnostics() {
  const { data } = await apiClient.get<AdminDisruptionDiagnosticsDTO>(
    "/admin/disruptions/diagnostics"
  );
  return data;
}

export async function triggerAdminSimulatedScenarios(payload: {
  scenarioKeys: Array<
    | "sim_segment_byph_kram"
    | "sim_station_closed_whtm"
    | "sim_reduced_freq_corridor"
    | "sim_zone_restricted_kdhl"
  >;
  publishImmediately?: boolean;
}) {
  const { data } = await apiClient.post("/admin/disruptions/simulate", payload);
  return data;
}

export async function createAdminManualDisruptionNotice(payload: {
  dataMode: "SIMULATED" | "REAL";
  incidentType: string;
  affectedStationCodes: string[];
  restrictedPickupZoneCodes?: string[];
  title: string;
  summaryPlainText: string;
  uncertaintyNote?: string;
  effectiveStartUtc: string;
  effectiveEndUtc?: string | null;
  delayMinutesReported?: number | null;
  evidenceUrl?: string;
  publishImmediately?: boolean;
}) {
  const { data } = await apiClient.post("/admin/disruptions/manual-notices", payload);
  return data;
}

export async function transitionAdminDisruption(
  disruptionId: string,
  payload: {
    targetState: DisruptionLifecycleState;
    expectedVersion?: number;
    reviewNote: string;
    resolveConflict?: boolean;
  }
) {
  const { data } = await apiClient.post(
    `/admin/disruptions/${disruptionId}/transition`,
    payload
  );
  return data;
}

export async function reconcileAdminDisruptions(pollExternalFeed = false) {
  const { data } = await apiClient.post<{
    summary: {
      acquiredLease: boolean;
      expiredCount: number;
      polledFeed: boolean;
      propagation: Record<string, number> | null;
    };
  }>("/admin/disruptions/reconcile", { pollExternalFeed });
  return data;
}

export async function updateAdminDisruptionPolicy(payload: {
  allowRealOperational?: boolean;
  maxAlternativesPerQuery?: number;
  staleNoticeMinutes?: number;
  notes?: string;
}) {
  const { data } = await apiClient.patch("/admin/disruptions/policies", payload);
  return data;
}
