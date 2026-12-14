import { lowData } from "@/utils/lowData";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useMemo, useState } from "react";
import {
  Bell,
  CalendarClock,
  Clock,
  Compass,
  List,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Shield,
  TrainFront,
  UserCheck,
} from "lucide-react";
import { Link } from "react-router-dom";
import { Alert } from "@/components/ui/Alert";
import { CorridorDisruptionBanner } from "@/components/disruptions/CorridorDisruptionBanner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import { FUTURE_MOBILITY_CONTRACTS } from "@/features/previews/syntheticFixtures";
import { getTranslator } from "@/i18n/translations";
import type { ApiClientError } from "@/services/apiClient";
import * as forecastService from "@/services/forecastService";
import * as metroService from "@/services/metroService";
import type { DataMode, MetroStationDTO } from "@/types/metro";
import { formatIstDateTime } from "@/utils/format";

const CorridorMap = lazy(() =>
  import("@/features/map/CorridorMap").then((m) => ({ default: m.CorridorMap }))
);

function dataModeBadgeVariant(mode: DataMode) {
  if (mode === "LIVE" || mode === "SCHEDULED") return "success" as const;
  if (mode === "ESTIMATED") return "primary" as const;
  return "simulated" as const;
}

export function PassengerHomePage() {
  const { user } = useAuth();
  if (!user) return null;
  const t = getTranslator(user.preferredLanguage);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold">Welcome, {user.fullName}</h1>
          <p className="text-xs text-muted">
            Passenger account workspace · Pilot Corridor: Indiranagar to Whitefield (Purple Line)
          </p>
        </div>
        <Badge variant={user.emailVerified ? "success" : "warning"}>
          {user.emailVerified ? "Email Verified" : "Email Unverified"}
        </Badge>
      </div>

      <Alert variant="info" title="Phase 4 Service Availability">
        {t.pilotNotice} Metro stations, published frequency schedules, geospatial nearby discovery, and pickup-zone metadata are live on MongoDB 2dsphere APIs. Demand forecasting, ride booking, and micro-pooling remain planned for Phases 5–8.
      </Alert>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <UserCheck className="h-5 w-5 text-primary" />
            <Badge variant="success">Live API</Badge>
          </div>
          <h2 className="text-base font-semibold">Profile &amp; Sessions</h2>
          <p className="text-xs text-muted">
            Update preferred language ({user.preferredLanguage}), change password, or revoke active device sessions.
          </p>
          <Button asChild size="sm" variant="outline">
            <Link to="/passenger/profile">Manage Profile</Link>
          </Button>
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <MapPin className="h-5 w-5 text-secondary" />
            <Badge variant="success">Phase 4 Live</Badge>
          </div>
          <h2 className="text-base font-semibold">Corridor Stations &amp; Arrivals</h2>
          <p className="text-xs text-muted">
            Explore all 16 verified Indiranagar–Whitefield Purple Line stations, schedule windows, pickup zones, and nearby search.
          </p>
          <Button asChild size="sm">
            <Link to="/passenger/stations">Open Stations &amp; Map</Link>
          </Button>
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <Compass className="h-5 w-5 text-warning" />
            <Badge variant="simulated">Phase 7 Simulated</Badge>
          </div>
          <h2 className="text-base font-semibold">Micro-Pooling &amp; Fare Estimator</h2>
          <p className="text-xs text-muted">
            Create consent-based last-mile shared journey intents, inspect solo vs shared INR paise estimates, and review proposals (planning only).
          </p>
          <Button asChild size="sm" variant="outline">
            <Link to="/passenger/rides">Open Micro-Pooling</Link>
          </Button>
        </Card>
      </div>
    </div>
  );
}

export function PassengerStationsPage() {
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "map">("list");
  const [selectedCode, setSelectedCode] = useState<string>("IDN");
  const [direction, setDirection] = useState<
    "eastbound_whitefield" | "westbound_challaghatta"
  >("eastbound_whitefield");
  const [modeOverride, setModeOverride] = useState<
    "" | "scheduled" | "simulated" | "live"
  >("");
  const [geoState, setGeoState] = useState<{
    status: "idle" | "loading" | "ready" | "denied" | "out_of_corridor" | "error";
    message?: string;
    distancesByCode?: Record<string, number>;
  }>({ status: "idle" });

  const corridorQuery = useQuery({
    queryKey: ["metro-corridor", "purple-indiranagar-whitefield"],
    queryFn: () => metroService.fetchCorridorGeo("purple-indiranagar-whitefield"),
  });

  const stationsQuery = useQuery({
    queryKey: ["metro-stations", search],
    queryFn: () =>
      metroService.fetchMetroStations({
        search: search.trim() || undefined,
        limit: 50,
      }),
  });

  const dataStatusQuery = useQuery({
    queryKey: ["metro-data-status"],
    queryFn: metroService.fetchMetroDataStatus,
  });

  const allStations: MetroStationDTO[] =
    stationsQuery.data?.stations ?? corridorQuery.data?.stations ?? [];

  const activeStationCode = useMemo(() => {
    if (allStations.some((s) => s.stationCode === selectedCode)) {
      return selectedCode;
    }
    return allStations[0]?.stationCode ?? "IDN";
  }, [allStations, selectedCode]);

  const selectedStation = allStations.find(
    (s) => s.stationCode === activeStationCode
  );

  const arrivalsQuery = useQuery({
    queryKey: [
      "station-arrivals",
      activeStationCode,
      direction,
      modeOverride || "default",
    ],
    queryFn: () =>
      metroService.fetchStationArrivals({
        stationIdOrCode: activeStationCode,
        direction,
        horizonMinutes: 60,
        mode: modeOverride || undefined,
      }),
    enabled: Boolean(activeStationCode),
  });

  const pickupZonesQuery = useQuery({
    queryKey: ["station-pickup-zones", activeStationCode],
    queryFn: () => metroService.fetchStationPickupZones(activeStationCode, true),
    enabled: Boolean(activeStationCode),
  });

  const demandContextQuery = useQuery({
    queryKey: ["passenger-station-demand-context", activeStationCode],
    queryFn: () => forecastService.fetchStationForecast(activeStationCode, 15),
    enabled: Boolean(activeStationCode),
  });

  const handleFindNearest = () => {
    if (!("geolocation" in navigator)) {
      setGeoState({
        status: "error",
        message: "Browser geolocation is unavailable on this device.",
      });
      return;
    }
    setGeoState({
      status: "loading",
      message: "Requesting one-time browser location permission...",
    });

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const nearby = await metroService.fetchNearbyStations({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            radiusMeters: 8000,
            limit: 8,
          });
          if (nearby.outOfCorridor || nearby.stations.length === 0) {
            setGeoState({
              status: "out_of_corridor",
              message:
                "Your location appears outside the Bengaluru Indiranagar–Whitefield pilot area. All 16 Purple Line stations remain browsable below.",
            });
            return;
          }
          const distancesByCode: Record<string, number> = {};
          for (const s of nearby.stations) {
            if (typeof s.distanceMeters === "number") {
              distancesByCode[s.stationCode] = s.distanceMeters;
            }
          }
          const nearest = nearby.stations[0];
          setSelectedCode(nearest.stationCode);
          setGeoState({
            status: "ready",
            distancesByCode,
            message: `Nearest corridor station: ${nearest.canonicalName} (~${nearest.distanceMeters} m straight-line geodesic distance; not road travel distance). Location was not saved.`,
          });
        } catch (err) {
          setGeoState({
            status: "error",
            message: (err as Error).message || "Failed to query nearby stations.",
          });
        }
      },
      () => {
        setGeoState({
          status: "denied",
          message:
            "Location permission was denied or timed out. You can search or pick any of the 16 stations manually below.",
        });
      },
      { enableHighAccuracy: false, timeout: 6000 }
    );
  };

  const t = getTranslator(user?.preferredLanguage ?? "en");
  const arrivals = arrivalsQuery.data;
  const zones = pickupZonesQuery.data?.pickupZones ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold">Purple Line Station Discovery</h1>
          <p className="text-xs text-muted">{t.lowNetworkBanner}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleFindNearest}
            disabled={geoState.status === "loading"}
          >
            <LocateFixed className="h-4 w-4" />
            {geoState.status === "loading" ? "Locating..." : "Use My Location"}
          </Button>
          <Button
            type="button"
            variant={viewMode === "list" ? "primary" : "outline"}
            size="sm"
            onClick={() => setViewMode("list")}
          >
            <List className="h-4 w-4" />
            List Mode
          </Button>
          <Button
            type="button"
            variant={viewMode === "map" ? "primary" : "outline"}
            size="sm"
            disabled={lowData()} onClick={() => setViewMode("map")}
          >
            <MapIcon className="h-4 w-4" />
            Map Mode
          </Button>
        </div>
      </div>

      {dataStatusQuery.data && (
        <Alert
          variant={dataStatusQuery.data.fallbackActive ? "warning" : "info"}
          title={`Metro Data Mode: ${dataStatusQuery.data.effectiveMode} · ${dataStatusQuery.data.datasetMetadata.authority}`}
        >
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span>
              Feed v{dataStatusQuery.data.datasetMetadata.feedVersion} (
              {dataStatusQuery.data.datasetMetadata.license}) · Server time:{" "}
              {dataStatusQuery.data.serverTimeIst}
            </span>
            {dataStatusQuery.data.fallbackActive &&
              dataStatusQuery.data.fallbackReason && (
                <span>· {dataStatusQuery.data.fallbackReason}</span>
              )}
          </div>
        </Alert>
      )}

      <CorridorDisruptionBanner stationCode={activeStationCode} />

      {geoState.message && (
        <Alert
          variant={
            geoState.status === "ready"
              ? "success"
              : geoState.status === "out_of_corridor" || geoState.status === "denied"
                ? "warning"
                : "info"
          }
        >
          {geoState.message}
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <Input
            aria-label="Search stations by name, Kannada script, code, or alias"
            placeholder="Search Indiranagar, KR Puram, Garudachar Palya, Seetharampalya, Hoodi..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select
          aria-label="Metro arrival provider mode"
          value={modeOverride}
          onChange={(e) =>
            setModeOverride(
              e.target.value as "" | "scheduled" | "simulated" | "live"
            )
          }
        >
          <option value="">Server Default Mode</option>
          <option value="scheduled">Published Schedule (BMRCL ODbL)</option>
          <option value="simulated">Simulated Intervals (Dev/Test)</option>
          <option value="live">Live Provider Check (Fallback Transparent)</option>
        </Select>
      </div>

      {stationsQuery.isLoading ? (
        <div className="space-y-3">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      ) : stationsQuery.isError ? (
        <ErrorState
          message={(stationsQuery.error as ApiClientError).message}
          onRetry={() => void stationsQuery.refetch()}
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
            {viewMode === "map" && (
              <Suspense fallback={<Skeleton className="h-[380px] w-full" />}>
                <CorridorMap
                  stations={corridorQuery.data?.stations ?? allStations}
                  pickupZones={zones}
                  selectedStationId={activeStationCode}
                  onSelectStation={setSelectedCode}
                  geometryType={corridorQuery.data?.geometryType}
                />
              </Suspense>
            )}

            {allStations.length === 0 ? (
              <EmptyState
                title="No matching corridor stations"
                description="Try clearing your search filter or searching aliases like 'KR Puram' or 'Nallurhalli'."
              />
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2">
                {allStations.map((station) => {
                  const isSelected = station.stationCode === activeStationCode;
                  const dist = geoState.distancesByCode?.[station.stationCode];
                  return (
                    <button
                      key={station.stationCode}
                      type="button"
                      onClick={() => setSelectedCode(station.stationCode)}
                      className={`rounded-xl border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                        isSelected
                          ? "border-primary bg-primary/10"
                          : "border-border bg-surface hover:border-primary/40"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-xs font-semibold text-foreground">
                            {station.corridorOrder}. {station.canonicalName} ({station.stationCode})
                          </span>
                          {station.kannadaName && (
                            <p className="text-[11px] text-muted">
                              {station.kannadaName}
                            </p>
                          )}
                        </div>
                        <Badge
                          variant={
                            station.reviewState === "approved" ||
                            station.reviewState === "reviewed"
                              ? "success"
                              : "warning"
                          }
                        >
                          {station.reviewState}
                        </Badge>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                        <span>
                          Entrances: {station.entrances.length} · Zones:{" "}
                          {station.pickupZoneSummary?.totalEligibleZones ?? 0}
                        </span>
                        {typeof dist === "number" && (
                          <Badge variant="primary">
                            ~{dist} m (straight-line)
                          </Badge>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Station Detail & Arrivals Drawer */}
          <Card className="h-fit space-y-4">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="success">
                  {selectedStation?.reviewState ?? "verified"} Station
                </Badge>
                {selectedStation && (
                  <span className="font-mono text-[11px] text-muted">
                    {selectedStation.stationCode} · #{selectedStation.corridorOrder}
                  </span>
                )}
              </div>
              <CardTitle className="mt-2">
                {selectedStation?.canonicalName ?? "Select a station"}
              </CardTitle>
              <p className="text-xs text-muted">
                {selectedStation?.isLineTerminus
                  ? "Eastern Purple Line Terminus"
                  : selectedStation?.isCorridorEndpoint
                    ? "Western Pilot Corridor Endpoint (Purple Line continues west to Challaghatta)"
                    : "Namma Metro Purple Line Corridor Station"}
              </p>
            </CardHeader>

            {selectedStation && (
              <div className="space-y-4 text-xs">
                <div>
                  <label htmlFor="dir-select" className="block font-semibold">
                    Direction
                  </label>
                  <Select
                    id="dir-select"
                    className="mt-1"
                    value={direction}
                    onChange={(e) =>
                      setDirection(
                        e.target.value as
                          | "eastbound_whitefield"
                          | "westbound_challaghatta"
                      )
                    }
                  >
                    <option value="eastbound_whitefield">
                      Eastbound → Whitefield (Kadugodi)
                    </option>
                    <option value="westbound_challaghatta">
                      Westbound → Challaghatta (via Indiranagar)
                    </option>
                  </Select>
                </div>

                {/* Arrivals / Schedule Provenance Box */}
                <div className="space-y-2 rounded-xl border border-border bg-background p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-semibold">
                      <TrainFront className="h-3.5 w-3.5 text-primary" />
                      Upcoming Intervals
                    </span>
                    {arrivals && (
                      <div className="flex flex-wrap gap-1">
                        <Badge variant={dataModeBadgeVariant(arrivals.provenance.dataMode)}>
                          {arrivals.provenance.dataMode}
                        </Badge>
                        <Badge variant="default">
                          {arrivals.provenance.freshnessStatus}
                        </Badge>
                      </div>
                    )}
                  </div>

                  {arrivalsQuery.isLoading ? (
                    <Skeleton className="h-16 w-full" />
                  ) : arrivals ? (
                    <div className="space-y-2">
                      {arrivals.provenance.fallbackReason && (
                        <p className="text-[11px] text-warning">
                          Fallback from {arrivals.provenance.fallbackFromMode}:{" "}
                          {arrivals.provenance.fallbackReason}
                        </p>
                      )}
                      <p className="text-[11px] text-muted">
                        {arrivals.serviceStatusNote}
                      </p>
                      {arrivals.arrivals.length > 0 ? (
                        <ul className="space-y-1">
                          {arrivals.arrivals.slice(0, 4).map((a, idx) => (
                            <li
                              key={`${a.arrivalTimeUtc ?? idx}`}
                              className="flex items-center justify-between rounded-lg border border-border px-2.5 py-1.5"
                            >
                              <span className="inline-flex items-center gap-1.5 font-medium">
                                <Clock className="h-3 w-3 text-secondary" />
                                {a.arrivalTimeIst ?? "—"}
                              </span>
                              <div className="flex items-center gap-1.5">
                                {a.minutesUntil !== null && (
                                  <span className="font-semibold">
                                    in {a.minutesUntil}m
                                  </span>
                                )}
                                <Badge variant={dataModeBadgeVariant(a.dataMode)}>
                                  {a.dataMode}
                                </Badge>
                              </div>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-[11px] text-muted">
                          No train intervals returned for this window.
                        </p>
                      )}
                      <p className="text-[10px] text-muted">
                        Updated:{" "}
                        {formatIstDateTime(arrivals.provenance.ingestionTimestampUtc)}
                      </p>
                    </div>
                  ) : null}
                </div>

                {/* Pickup Zones */}
                <div>
                  <p className="font-semibold">
                    Last-Mile Pickup Zones ({zones.length})
                  </p>
                  {pickupZonesQuery.isLoading ? (
                    <Skeleton className="mt-1 h-12 w-full" />
                  ) : zones.length === 0 ? (
                    <p className="mt-1 text-muted">
                      No pickup zones seeded for this station yet.
                    </p>
                  ) : (
                    <ul className="mt-1.5 space-y-2">
                      {zones.map((z) => (
                        <li
                          key={z.zoneCode}
                          className="rounded-lg border border-border bg-surface-elevated p-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <span className="font-semibold">{z.name}</span>
                            <Badge
                              variant={
                                z.reviewStatus === "field_verified"
                                  ? "success"
                                  : z.reviewStatus === "reviewed"
                                    ? "primary"
                                    : "warning"
                              }
                            >
                              {z.reviewStatus}
                            </Badge>
                          </div>
                          <p className="mt-1 text-[11px] text-muted">
                            {z.suggestedPickupType.replace(/_/g, " ")} · Vehicles:{" "}
                            {z.vehicleSuitability.join(", ")}
                          </p>
                          <p className="text-[10px] text-muted">
                            Capacity:{" "}
                            {z.capacity !== null && z.capacity !== undefined
                              ? `${z.capacity} bays`
                              : "Unverified (null until field survey)"}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {selectedStation.aliases.length > 0 && (
                  <p className="text-[11px] text-muted">
                    Aliases: {selectedStation.aliases.join(" · ")}
                  </p>
                )}

                {demandContextQuery.data && (
                  <div className="rounded-lg border border-border bg-background p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold">
                        Aggregate Last-Mile Demand Context (15m)
                      </span>
                      <Badge variant="simulated">
                        {demandContextQuery.data.dataMode}
                      </Badge>
                    </div>
                    {demandContextQuery.data.status !== "unavailable" &&
                    demandContextQuery.data.forecasts[0]?.expectedRequests !==
                      null ? (
                      <p className="mt-1 text-[11px] text-muted">
                        Category:{" "}
                        <strong className="capitalize">
                          {demandContextQuery.data.forecasts[0].demandCategory}
                        </strong>{" "}
                        (~
                        {demandContextQuery.data.forecasts[0].expectedRequests.toFixed(
                          1
                        )}{" "}
                        expected req · no live booking or driver wait estimate).
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] text-muted">
                        Demand estimate currently unavailable.
                      </p>
                    )}
                  </div>
                )}

                <div className="rounded-lg border border-border bg-surface-elevated p-3 text-[11px] text-muted">
                  Individual driver locations and positioning moves are strictly private to verified drivers. Live ride booking and micro-pooling matching are planned for Phases 7–8.
                </div>
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}

export function PassengerFuturePage({
  section,
}: {
  section: "rides" | "commutes" | "notifications" | "support";
}) {
  const meta = {
    rides: {
      title: "Last-Mile Ride Requests & Micro-Pooling",
      phase: "Planned Phases 7–8",
      icon: Compass,
      desc: "Ride requests, compatible shared ride matching, detour limits, and transparent paise-based fare estimates are not yet active.",
    },
    commutes: {
      title: "Recurring Office & College Commutes",
      phase: "Planned Phase 9",
      icon: CalendarClock,
      desc: "Recurring commute schedules and automated morning/evening matching waves will arrive in Phase 9.",
    },
    notifications: {
      title: "Passenger Notifications Inbox",
      phase: "Planned Phases 8–10",
      icon: Bell,
      desc: "Real-time ride alerts and Purple Line disruption notices are deferred until ride and disruption APIs are implemented.",
    },
    support: {
      title: "Passenger Support & Safety Center",
      phase: "Planned Phase 12",
      icon: Shield,
      desc: "In-app support tickets, live trip sharing, and safety reporting workflows are scheduled for Phase 12. MetroPulse does not provide automatic police dispatch.",
    },
  }[section];

  const Icon = meta.icon;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Icon className="h-5 w-5 text-primary" />
          <h1 className="text-2xl font-bold">{meta.title}</h1>
        </div>
        <Badge variant="simulated">{meta.phase}</Badge>
      </div>

      <Alert variant="info" title="Module Not Yet Operational">
        {meta.desc}
      </Alert>

      <Card className="space-y-3">
        <CardTitle>Reserved Interface Contracts</CardTitle>
        <p className="text-xs text-muted">
          No fake trips or sample bookings are created in Phase 4. Below are the typed frontend contracts reserved for upcoming backend APIs:
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          {FUTURE_MOBILITY_CONTRACTS.map((c) => (
            <div
              key={c.contractName}
              className="rounded-xl border border-border bg-background p-3.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{c.contractName}</span>
                <Badge variant="simulated">{c.phaseTarget}</Badge>
              </div>
              <p className="mt-2 font-mono text-[11px] text-muted">
                {c.reservedFields.join(", ")}
              </p>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
