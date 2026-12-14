import { apiClient } from "@/services/apiClient";
import type {
  CorridorGeoResponse,
  MetroDataStatusResponse,
  MetroStationDTO,
  PickupZoneDTO,
  ProvenanceEnvelope,
  StationArrivalsResponse,
} from "@/types/metro";

interface ApiEnvelope<T> {
  success: boolean;
  data: T;
}

export async function fetchMetroStations(params?: {
  search?: string;
  page?: number;
  limit?: number;
  reviewState?: string;
  includeArchived?: boolean;
}) {
  const res = await apiClient.get<
    ApiEnvelope<{
      stations: MetroStationDTO[];
      pagination: { page: number; limit: number; total: number; totalPages: number };
      provenance: ProvenanceEnvelope;
    }>
  >("/metro/stations", { params });
  return res.data.data;
}

export async function fetchNearbyStations(params: {
  lat: number;
  lng: number;
  radiusMeters?: number;
  limit?: number;
}) {
  const res = await apiClient.get<
    ApiEnvelope<{
      outOfCorridor: boolean;
      radiusMeters: number;
      distanceType: "straight_line_geodesic";
      distanceDisclaimer: string;
      privacyNotice: string;
      stations: MetroStationDTO[];
      provenance: ProvenanceEnvelope;
    }>
  >("/metro/stations/nearby", { params });
  return res.data.data;
}

export async function fetchStationArrivals(params: {
  stationIdOrCode: string;
  direction: "eastbound_whitefield" | "westbound_challaghatta";
  horizonMinutes?: number;
  mode?: "live" | "scheduled" | "historical" | "simulated";
}) {
  const res = await apiClient.get<ApiEnvelope<StationArrivalsResponse>>(
    `/metro/stations/${encodeURIComponent(params.stationIdOrCode)}/arrivals`,
    {
      params: {
        direction: params.direction,
        horizonMinutes: params.horizonMinutes ?? 45,
        mode: params.mode,
      },
    }
  );
  return res.data.data;
}

export async function fetchStationPickupZones(
  stationIdOrCode: string,
  includeCandidates = true
) {
  const res = await apiClient.get<
    ApiEnvelope<{
      stationCode: string;
      canonicalName: string;
      includeCandidates: boolean;
      pickupZones: PickupZoneDTO[];
      disclaimer: string;
    }>
  >(
    `/metro/stations/${encodeURIComponent(stationIdOrCode)}/pickup-zones`,
    { params: { includeCandidates: String(includeCandidates) } }
  );
  return res.data.data;
}

export async function fetchCorridorGeo(corridorId = "purple-indiranagar-whitefield") {
  const res = await apiClient.get<ApiEnvelope<CorridorGeoResponse>>(
    `/geo/corridors/${encodeURIComponent(corridorId)}`
  );
  return res.data.data;
}

export async function fetchMetroDataStatus() {
  const res = await apiClient.get<ApiEnvelope<MetroDataStatusResponse>>(
    "/metro/data-status"
  );
  return res.data.data;
}

export async function fetchAdminMetroSources() {
  const res = await apiClient.get<
    ApiEnvelope<{
      sourceMetadata: MetroDataStatusResponse["datasetMetadata"];
      activeProviderSelection: {
        configuredMode: string;
        effectiveMode: string;
        fallbackFromMode: string | null;
        fallbackReason: string | null;
      };
      providerHealth: Record<string, { ok: boolean; reason?: string }>;
      databaseSummary: {
        totalStations: number;
        pickupZonesByStatus: Record<string, number>;
        arrivalRecordsByMode: Record<string, number>;
      };
      recentImports: Array<{
        _id: string;
        importRunId: string;
        datasetVersion: string;
        status: string;
        executedAtUtc: string;
        counts: {
          inserted: number;
          updated: number;
          unchanged: number;
          skippedReviewed: number;
          quarantined: number;
        };
      }>;
    }>
  >("/admin/metro/sources");
  return res.data.data;
}

export async function fetchAdminPickupZones(params?: {
  stationCode?: string;
  reviewStatus?: string;
  page?: number;
  limit?: number;
}) {
  const res = await apiClient.get<
    ApiEnvelope<{
      pickupZones: PickupZoneDTO[];
      pagination: { page: number; limit: number; total: number; totalPages: number };
    }>
  >("/admin/metro/pickup-zones", { params });
  return res.data.data;
}

export async function updateAdminPickupZone(
  idOrCode: string,
  payload: {
    reviewStatus?: "candidate" | "reviewed" | "field_verified" | "rejected" | "deactivated";
    operationalStatus?: "candidate" | "active" | "inactive";
    capacity?: number | null;
    parkingPermissions?: string | null;
    accessConstraints?: string | null;
    reviewReason?: string;
  }
) {
  const res = await apiClient.patch<ApiEnvelope<{ pickupZone: PickupZoneDTO }>>(
    `/admin/metro/pickup-zones/${encodeURIComponent(idOrCode)}`,
    payload
  );
  return res.data.data.pickupZone;
}

export async function createAdminPickupZone(payload: {
  zoneCode: string;
  stationCode: string;
  name: string;
  entranceReference?: string | null;
  coordinates: [number, number];
  suggestedPickupType: "auto_bay" | "shuttle_bay" | "mixed_last_mile";
  vehicleSuitability: Array<"auto_rickshaw" | "shared_shuttle" | "cab">;
  capacity?: number | null;
  parkingPermissions?: string | null;
  reviewStatus: "candidate" | "reviewed" | "field_verified";
  reviewReason?: string;
}) {
  const res = await apiClient.post<ApiEnvelope<{ pickupZone: PickupZoneDTO }>>(
    "/admin/metro/pickup-zones",
    payload
  );
  return res.data.data.pickupZone;
}

export async function updateAdminStation(
  idOrCode: string,
  payload: {
    canonicalName?: string;
    operationalStatus?: "operational" | "partial" | "closed" | "planned";
    reviewState?: "candidate" | "reviewed" | "approved" | "archived";
    reviewReason?: string;
  }
) {
  const res = await apiClient.patch<ApiEnvelope<{ station: MetroStationDTO }>>(
    `/admin/metro/stations/${encodeURIComponent(idOrCode)}`,
    payload
  );
  return res.data.data.station;
}
