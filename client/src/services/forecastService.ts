import { apiClient } from "@/services/apiClient";
import type {
  AdminForecastDataQualityResponse,
  AdminForecastModelRecord,
  CorridorForecastResponse,
  ForecastSystemStatusResponse,
  StationForecastResponse,
} from "@/types/forecast";

interface ApiEnvelope<T> {
  success: boolean;
  data: T;
}

export async function fetchForecastStatus() {
  const res = await apiClient.get<ApiEnvelope<ForecastSystemStatusResponse>>(
    "/forecast/status"
  );
  return res.data.data;
}

export async function fetchStationForecast(
  stationIdOrCode: string,
  horizon?: 5 | 15 | 30
) {
  const res = await apiClient.get<ApiEnvelope<StationForecastResponse>>(
    `/forecast/stations/${encodeURIComponent(stationIdOrCode)}`,
    { params: horizon ? { horizon } : undefined }
  );
  return res.data.data;
}

export async function fetchCorridorForecast(
  horizon: 5 | 15 | 30 = 15,
  corridorId = "purple-indiranagar-whitefield"
) {
  const res = await apiClient.get<ApiEnvelope<CorridorForecastResponse>>(
    `/forecast/corridors/${encodeURIComponent(corridorId)}`,
    { params: { horizon } }
  );
  return res.data.data;
}

export async function fetchAdminForecastModels() {
  const res = await apiClient.get<
    ApiEnvelope<{
      systemStatus: ForecastSystemStatusResponse;
      registryPointers: {
        activeRealVersion: string | null;
        activeSimulatedVersion: string | null;
      };
      models: AdminForecastModelRecord[];
    }>
  >("/admin/forecast/models");
  return res.data.data;
}

export async function syncAdminForecastModels() {
  const res = await apiClient.post<
    ApiEnvelope<{ synced: number; versions: string[] }>
  >("/admin/forecast/models/sync");
  return res.data.data;
}

export async function activateAdminForecastModel(payload: {
  modelVersion: string;
  targetMode: "SIMULATED" | "REAL";
  reason: string;
}) {
  const res = await apiClient.post<
    ApiEnvelope<{ model: AdminForecastModelRecord }>
  >("/admin/forecast/models/activate", payload);
  return res.data.data.model;
}

export async function fetchAdminForecastDataQuality() {
  const res = await apiClient.get<ApiEnvelope<AdminForecastDataQualityResponse>>(
    "/admin/forecast/data-quality"
  );
  return res.data.data;
}
