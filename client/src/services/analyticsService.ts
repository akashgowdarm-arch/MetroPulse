import { apiClient, getAccessToken } from "./apiClient";
import type {
  AdminAnalyticsOverviewDto,
  AdminDataQualityDto,
  AdminPilotReadinessDto,
  AnalyticsDataMode,
  AnalyticsTrendPoint,
  AnalyticsWindowDto,
  DriverAnalyticsSummaryDto,
  OperatorAnalyticsSummaryDto,
  OperatorStationBreakdownDto,
} from "@/types/analytics";

export interface AnalyticsFilterParams {
  dataMode?: AnalyticsDataMode;
  days?: number;
  startDate?: string;
  endDate?: string;
  stationCode?: string;
  comparePrevious?: boolean;
}

function buildParams(params: AnalyticsFilterParams) {
  const clean: Record<string, string | number | boolean> = {
    dataMode: params.dataMode ?? "SIMULATED",
  };
  if (params.startDate && params.endDate) {
    clean.startDate = params.startDate;
    clean.endDate = params.endDate;
  } else {
    clean.days = params.days ?? 7;
  }
  if (params.stationCode) clean.stationCode = params.stationCode;
  if (params.comparePrevious) clean.comparePrevious = true;
  return clean;
}

export async function fetchMetricDefinitions() {
  const res = await apiClient.get("/analytics/definitions");
  return res.data;
}

export async function fetchDriverAnalyticsSummary(params: AnalyticsFilterParams = {}) {
  const res = await apiClient.get<DriverAnalyticsSummaryDto>(
    "/drivers/me/analytics/summary",
    { params: buildParams(params) }
  );
  return res.data;
}

export async function fetchDriverAnalyticsTrends(params: AnalyticsFilterParams = {}) {
  const res = await apiClient.get<{
    definitionVersion: string;
    dataMode: AnalyticsDataMode;
    window: AnalyticsWindowDto;
    points: AnalyticsTrendPoint[];
  }>("/drivers/me/analytics/trends", { params: buildParams(params) });
  return res.data;
}

export async function fetchDriverAnalyticsRides(
  params: AnalyticsFilterParams & { page?: number; limit?: number } = {}
) {
  const res = await apiClient.get<{
    items: Array<{
      id: string;
      rideCode: string;
      rideType: string;
      pickupStationCode: string;
      pickupZoneCode: string;
      status: string;
      requiredSeats: number;
      totalEstimatedFarePaise: number;
      farePolicyVersionTag: string;
      assignedAtUtc: string;
      completedAtUtc: string | null;
    }>;
  }>("/drivers/me/analytics/rides", {
    params: {
      ...buildParams(params),
      page: params.page ?? 1,
      limit: params.limit ?? 10,
    },
  });
  return res.data;
}

export async function fetchOperatorAnalyticsSummary(
  operatorId: string,
  params: AnalyticsFilterParams = {}
) {
  const res = await apiClient.get<OperatorAnalyticsSummaryDto>(
    `/operators/${operatorId}/analytics/summary`,
    { params: buildParams(params) }
  );
  return res.data;
}

export async function fetchOperatorAnalyticsStations(
  operatorId: string,
  params: AnalyticsFilterParams = {}
) {
  const res = await apiClient.get<OperatorStationBreakdownDto>(
    `/operators/${operatorId}/analytics/stations`,
    { params: buildParams(params) }
  );
  return res.data;
}

export async function fetchOperatorAnalyticsTrends(
  operatorId: string,
  params: AnalyticsFilterParams = {}
) {
  const res = await apiClient.get<{
    definitionVersion: string;
    operatorId: string;
    dataMode: AnalyticsDataMode;
    window: AnalyticsWindowDto;
    points: AnalyticsTrendPoint[];
  }>(`/operators/${operatorId}/analytics/trends`, { params: buildParams(params) });
  return res.data;
}

export async function fetchAdminAnalyticsOverview(params: AnalyticsFilterParams = {}) {
  const res = await apiClient.get<AdminAnalyticsOverviewDto>(
    "/admin/analytics/overview",
    { params: buildParams(params) }
  );
  return res.data;
}

export async function fetchAdminAnalyticsDataQuality(
  params: { dataMode?: AnalyticsDataMode; page?: number; limit?: number } = {}
) {
  const res = await apiClient.get<AdminDataQualityDto>(
    "/admin/analytics/data-quality",
    { params }
  );
  return res.data;
}

export async function fetchAdminPilotReadiness() {
  const res = await apiClient.get<AdminPilotReadinessDto>(
    "/admin/analytics/pilot-readiness"
  );
  return res.data;
}

export async function reconcileAdminAnalytics(payload: {
  dataMode: AnalyticsDataMode | "ALL";
  days: number;
  dryRun: boolean;
  reason: string;
}) {
  const res = await apiClient.post("/admin/analytics/reconcile", payload);
  return res.data;
}

export async function downloadAnalyticsCsv(
  urlPath: string,
  params: AnalyticsFilterParams = {}
): Promise<string> {
  const token = getAccessToken();
  const res = await apiClient.get<string>(urlPath, {
    params: buildParams(params),
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    responseType: "text",
  });
  return typeof res.data === "string" ? res.data : String(res.data);
}
