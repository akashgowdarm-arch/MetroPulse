export type DataMode =
  | "LIVE"
  | "SCHEDULED"
  | "ESTIMATED"
  | "HISTORICAL"
  | "SIMULATED";

export type FreshnessStatus = "fresh" | "stale" | "expired" | "unknown";

export interface ProvenanceEnvelope {
  dataMode: DataMode;
  sourceType:
    | "official_authority"
    | "community_derived_odbl"
    | "internal_derived"
    | "synthetic_simulation";
  authority: string;
  providerId: string;
  datasetVersion: string;
  sourceReference: string;
  observationTimestampUtc: string | null;
  ingestionTimestampUtc: string;
  effectiveServicePeriod: string | null;
  freshnessStatus: FreshnessStatus;
  expiresAtUtc: string | null;
  qualityFlags: string[];
  availabilityStatus: "available" | "stale" | "unavailable" | "not_applicable" | "failed";
  fallbackFromMode?: DataMode | null;
  fallbackReason?: string | null;
}

export interface MetroStationDTO {
  id: string;
  stationCode: string;
  canonicalName: string;
  kannadaName?: string | null;
  aliases: string[];
  line: "purple";
  corridorId: string;
  corridorOrder: number;
  isCorridorEndpoint: boolean;
  isLineTerminus: boolean;
  location: {
    type: "Point";
    coordinates: [number, number]; // [lng, lat]
  };
  coordinatePrecision: string;
  operationalStatus: "operational" | "partial" | "closed" | "planned";
  entrances: Array<{
    entranceId: string;
    name: string;
    location: { type: "Point"; coordinates: [number, number] };
  }>;
  eastboundOffsetSecondsFromIdn: number;
  westboundOffsetSecondsFromWhtm: number;
  sourceRef: string;
  datasetVersion: string;
  reviewState: "candidate" | "reviewed" | "approved" | "archived";
  version: number;
  lastVerifiedAtUtc: string;
  distanceMeters?: number;
  pickupZoneSummary?: {
    totalEligibleZones: number;
    fieldVerifiedZones: number;
  };
}

export interface PickupZoneDTO {
  id: string;
  zoneCode: string;
  stationId: string;
  stationCode: string;
  name: string;
  entranceReference?: string | null;
  location: {
    type: "Point";
    coordinates: [number, number]; // [lng, lat]
  };
  suggestedPickupType: "auto_bay" | "shuttle_bay" | "mixed_last_mile";
  vehicleSuitability: string[];
  accessibilityNotes?: string | null;
  capacity?: number | null;
  parkingPermissions?: string | null;
  accessConstraints?: string | null;
  reviewStatus:
    | "candidate"
    | "reviewed"
    | "field_verified"
    | "rejected"
    | "deactivated";
  operationalStatus: "candidate" | "active" | "inactive";
  provenance: string;
  sourceRef: string;
  datasetVersion: string;
  reviewReason?: string | null;
  reviewedAtUtc?: string | null;
}

export interface ArrivalItemDTO {
  arrivalTimeUtc: string | null;
  arrivalTimeIst: string | null;
  minutesUntil: number | null;
  dataMode: DataMode;
  isEstimated: boolean;
  method: string;
  uncertaintyMinutes: number | null;
}

export interface StationArrivalsResponse {
  stationCode: string;
  stationName: string;
  direction: "eastbound_whitefield" | "westbound_challaghatta";
  serviceDateIst: string;
  serviceDayType: "monday" | "weekday" | "sunday" | "holiday";
  inServiceHours: boolean;
  serviceStatusNote: string;
  publishedHeadwaySeconds: number | null;
  publishedWindowIst: string | null;
  arrivals: ArrivalItemDTO[];
  provenance: ProvenanceEnvelope;
}

export interface CorridorGeoResponse {
  corridor: {
    corridorId: string;
    name: string;
    line: "purple";
    stationCount: number;
    note: string;
  };
  stationCount: number;
  stations: MetroStationDTO[];
  schematicGeometry: {
    type: "LineString";
    coordinates: Array<[number, number]>;
  };
  geometryType: "schematic_station_to_station";
  geometryDisclaimer: string;
  provenance: ProvenanceEnvelope;
}

export interface MetroDataStatusResponse {
  configuredMode: DataMode;
  effectiveMode: DataMode;
  fallbackActive: boolean;
  fallbackFromMode: DataMode | null;
  fallbackReason: string | null;
  serverTimeUtc: string;
  serverTimeIst: string;
  serviceDayTypeIst: string;
  providers: Array<{
    providerId: string;
    dataMode: DataMode;
    configured: boolean;
    supportsLiveArrivals: boolean;
    supportsHeadwayBands: boolean;
    supportsEstimatedArrivals: boolean;
    health: { ok: boolean; reason?: string };
  }>;
  datasetMetadata: {
    sourceId: string;
    publisher: string;
    authority: string;
    license: string;
    feedVersion: string;
    feedStartDate: string;
    feedEndDate: string;
    limitations: string[];
  };
  databaseCounts: {
    stations: number;
    reviewedOrApprovedStations: number;
    pickupZonesByReviewStatus: Record<string, number>;
    arrivalRecordsByMode: Record<string, number>;
  };
}
