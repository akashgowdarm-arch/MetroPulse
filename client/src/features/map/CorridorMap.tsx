import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useState } from "react";
import { CircleMarker, MapContainer, Polyline, Popup, TileLayer } from "react-leaflet";
import type { DemandCategory, StationForecastDTO } from "@/types/forecast";
import type { MetroStationDTO, PickupZoneDTO } from "@/types/metro";

const DEMAND_COLORS: Record<DemandCategory, string> = {
  low: "#10B981",
  moderate: "#06B6D4",
  high: "#F59E0B",
  surge: "#EF4444",
  unknown: "#64748B",
};

export function CorridorMap({
  stations,
  pickupZones = [],
  demandByStationCode,
  selectedStationId,
  onSelectStation,
  geometryType = "schematic_station_to_station",
}: {
  stations: MetroStationDTO[];
  pickupZones?: PickupZoneDTO[];
  demandByStationCode?: Record<string, StationForecastDTO>;
  selectedStationId: string | null;
  onSelectStation: (stationCode: string) => void;
  geometryType?: string;
}) {
  const [tileError, setTileError] = useState(false);

  const center: L.LatLngExpression = [12.988, 77.705];
  // Convert GeoJSON [lng, lat] -> Leaflet [lat, lng]
  const orderedStations = [...stations].sort(
    (a, b) => a.corridorOrder - b.corridorOrder
  );
  const polylineCoords: L.LatLngExpression[] = orderedStations.map((s) => [
    s.location.coordinates[1],
    s.location.coordinates[0],
  ]);

  const hasDemandOverlay = Boolean(
    demandByStationCode && Object.keys(demandByStationCode).length > 0
  );
  const firstForecast = hasDemandOverlay
    ? Object.values(demandByStationCode!)[0]
    : undefined;

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-elevated px-3 py-2 text-[11px] text-muted">
        <span>
          Corridor Map ·{" "}
          {geometryType === "schematic_station_to_station"
            ? "Schematic station-to-station line (not official rail track alignment)"
            : geometryType}
        </span>
        <span>Tiles © OpenStreetMap contributors</span>
      </div>

      {hasDemandOverlay && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-background px-3 py-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-foreground">
              Station Demand ({firstForecast?.horizonMinutes ?? 15}m cumulative · Mode:{" "}
              {firstForecast?.dataMode ?? "UNKNOWN"}):
            </span>
            {(["low", "moderate", "high", "surge", "unknown"] as const).map(
              (cat) => (
                <span key={cat} className="inline-flex items-center gap-1 capitalize">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: DEMAND_COLORS[cat] }}
                  />
                  {cat}
                </span>
              )
            )}
          </div>
          <span className="text-muted">Station-based markers (not street-level surface)</span>
        </div>
      )}

      {tileError && (
        <div
          role="status"
          className="border-b border-warning/30 bg-warning/10 px-3 py-2 text-[11px] text-warning"
        >
          Map tiles failed to load (offline or blocked). Schematic station markers and corridor polyline remain interactive, or switch to List Mode for low-data access.
        </div>
      )}

      <div className="h-[380px] w-full">
        <MapContainer
          center={center}
          zoom={12}
          scrollWheelZoom={false}
          className="h-full w-full"
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            eventHandlers={{
              tileerror: () => setTileError(true),
            }}
          />
          {polylineCoords.length > 1 && (
            <Polyline
              positions={polylineCoords}
              pathOptions={{ color: "#8B5CF6", weight: 4, opacity: 0.85 }}
            />
          )}
          {orderedStations.map((station) => {
            const [lng, lat] = station.location.coordinates;
            const isSelected =
              station.stationCode === selectedStationId ||
              station.id === selectedStationId;
            const fc = demandByStationCode?.[station.stationCode];
            const demandColor = fc ? DEMAND_COLORS[fc.demandCategory] : null;
            const radius = fc
              ? isSelected
                ? 11
                : fc.demandCategory === "surge"
                  ? 10
                  : fc.demandCategory === "high"
                    ? 8
                    : 6.5
              : isSelected
                ? 9
                : 6;

            return (
              <CircleMarker
                key={station.stationCode}
                center={[lat, lng]}
                radius={radius}
                pathOptions={{
                  color: isSelected
                    ? "#FFFFFF"
                    : demandColor ?? "#8B5CF6",
                  fillColor: demandColor ?? (isSelected ? "#06B6D4" : "#111827"),
                  fillOpacity: 0.9,
                  weight: isSelected ? 3 : 2,
                }}
                eventHandlers={{
                  click: () => onSelectStation(station.stationCode),
                }}
              >
                <Popup>
                  <div className="text-xs">
                    <p className="font-semibold">
                      #{station.corridorOrder} {station.canonicalName} ({station.stationCode})
                    </p>
                    {station.kannadaName && (
                      <p className="text-[11px] text-slate-600">{station.kannadaName}</p>
                    )}
                    {fc ? (
                      <p className="mt-1 text-[11px]">
                        Demand ({fc.horizonMinutes}m, {fc.dataMode}):{" "}
                        {fc.expectedRequests !== null
                          ? `${fc.expectedRequests.toFixed(1)} req [${fc.lowerBound?.toFixed(1)}–${fc.upperBound?.toFixed(1)}] (${fc.demandCategory})`
                          : "Unavailable"}
                      </p>
                    ) : (
                      <p className="text-[11px]">
                        Review: {station.reviewState} · Status: {station.operationalStatus}
                      </p>
                    )}
                  </div>
                </Popup>
              </CircleMarker>
            );
          })}

          {pickupZones.map((zone) => {
            const [zLng, zLat] = zone.location.coordinates;
            const isVerified = zone.reviewStatus === "field_verified";
            const isCandidate = zone.reviewStatus === "candidate";
            return (
              <CircleMarker
                key={zone.zoneCode}
                center={[zLat, zLng]}
                radius={5}
                pathOptions={{
                  color: isVerified ? "#10B981" : isCandidate ? "#F59E0B" : "#38BDF8",
                  fillColor: isVerified ? "#10B981" : isCandidate ? "#F59E0B" : "#38BDF8",
                  fillOpacity: 0.85,
                  weight: 1.5,
                }}
              >
                <Popup>
                  <div className="text-xs">
                    <p className="font-semibold">{zone.name}</p>
                    <p className="text-[11px]">
                      {zone.zoneCode} · {zone.reviewStatus} ({zone.suggestedPickupType})
                    </p>
                  </div>
                </Popup>
              </CircleMarker>
            );
          })}
        </MapContainer>
      </div>
    </div>
  );
}
