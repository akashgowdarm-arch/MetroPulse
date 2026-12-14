import { lowData } from "@/utils/lowData";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  CheckCircle2,
  Compass,
  List,
  LocateFixed,
  Map as MapIcon,
  MapPin,
  Navigation,
  Power,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Select } from "@/components/ui/Input";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import {lazy as loadMap, Suspense as MapBoundary} from "react";
const CorridorMap=loadMap(()=>import("@/features/map/CorridorMap").then(m=>({default:m.CorridorMap})));
import { DriverRideCoordinationSection } from "@/features/rides/DriverRideCoordinationSection";
import type { ApiClientError } from "@/services/apiClient";
import * as commutesService from "@/services/commutesService";
import * as disruptionsService from "@/services/disruptionsService";
import * as metroService from "@/services/metroService";
import * as poolingService from "@/services/poolingService";
import * as positioningService from "@/services/positioningService";
import type { PositioningHorizon } from "@/types/positioning";
import { formatIstDateTime, formatPaiseToInr } from "@/utils/format";

export function DriverPositioningPage() {
  const queryClient = useQueryClient();
  const [horizon, setHorizon] = useState<PositioningHorizon>(15);
  const [viewMode, setViewMode] = useState<"list" | "map">("list");
  const [selectedSeats, setSelectedSeats] = useState<number>(3);
  const [selectedMaxDeadhead, setSelectedMaxDeadhead] = useState<number>(4500);
  const [optimisticConsent, setOptimisticConsent] = useState<boolean | null>(null);
  const [manualStationCode, setManualStationCode] = useState<string>("IDN");
  const [selectedMapStationCode, setSelectedMapStationCode] = useState<string | null>(
    "IDN"
  );
  const [geoFeedback, setGeoFeedback] = useState<{
    variant: "info" | "success" | "warning" | "error";
    text: string;
  } | null>(null);

  const statusQ = useQuery({
    queryKey: ["driver-positioning-status"],
    queryFn: positioningService.fetchDriverPositioningStatus,
  });

  const stationsQ = useQuery({
    queryKey: ["driver-positioning-stations"],
    queryFn: () => metroService.fetchMetroStations({ limit: 50 }),
  });

  const supplyQ = useQuery({
    queryKey: ["corridor-supply", horizon],
    queryFn: () =>
      positioningService.fetchCorridorSupply("purple-indiranagar-whitefield", horizon),
  });

  const historyQ = useQuery({
    queryKey: ["driver-positioning-history"],
    queryFn: positioningService.fetchDriverPositioningHistory,
  });

  const poolingCtxQ = useQuery({
    queryKey: ["driver-pooling-context"],
    queryFn: poolingService.fetchDriverPoolingContext,
    enabled: Boolean(statusQ.data?.eligibility.eligible),
  });

  const commuteDemandQ = useQuery({
    queryKey: ["driver-commute-demand"],
    queryFn: () => commutesService.fetchDriverCommuteDemand(),
    enabled: Boolean(statusQ.data?.eligibility.eligible),
  });

  const disruptionAdvQ = useQuery({
    queryKey: ["driver-disruption-advisories"],
    queryFn: disruptionsService.fetchDriverDisruptionAdvisories,
    enabled: Boolean(statusQ.data?.eligibility.eligible),
  });

  const statusData = statusQ.data;
  const maxVehicleSeats = statusData?.eligibility.activeVehicle?.seatingCapacity ?? 3;

  useEffect(() => {
    if (statusData?.availability?.declaredAvailableSeats) {
      setSelectedSeats(
        Math.min(statusData.availability.declaredAvailableSeats, maxVehicleSeats)
      );
    } else if (maxVehicleSeats > 0) {
      setSelectedSeats(maxVehicleSeats);
    }
    if (statusData?.availability?.maxDeadheadMeters) {
      setSelectedMaxDeadhead(statusData.availability.maxDeadheadMeters);
    }
  }, [
    statusData?.availability?.declaredAvailableSeats,
    statusData?.availability?.maxDeadheadMeters,
    maxVehicleSeats,
  ]);

  // Listen for real-time scoped Socket.IO invalidation hints.
  useEffect(() => {
    const onSocketEvent = () => {
      void queryClient.invalidateQueries({ queryKey: ["driver-positioning-status"] });
      void queryClient.invalidateQueries({ queryKey: ["corridor-supply"] });
      void queryClient.invalidateQueries({ queryKey: ["driver-positioning-history"] });
    };
    window.addEventListener("mp:positioning-socket", onSocketEvent);
    return () => window.removeEventListener("mp:positioning-socket", onSocketEvent);
  }, [queryClient]);

  // Keep availability heartbeat alive safely while online & tab visible.
  const currentAvailStatus = statusData?.availability?.status ?? "offline";
  useEffect(() => {
    if (
      currentAvailStatus !== "available" &&
      currentAvailStatus !== "repositioning"
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void positioningService
          .sendDriverHeartbeat()
          .then(() => {
            void queryClient.invalidateQueries({
              queryKey: ["driver-positioning-status"],
            });
          })
          .catch(() => undefined);
      }
    }, 45_000);
    return () => window.clearInterval(timer);
  }, [currentAvailStatus, queryClient]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["driver-positioning-status"] });
    void queryClient.invalidateQueries({ queryKey: ["corridor-supply"] });
    void queryClient.invalidateQueries({ queryKey: ["driver-positioning-history"] });
  };

  const availMutation = useMutation({
    mutationFn: positioningService.updateDriverAvailability,
    onSuccess: invalidateAll,
    onSettled: () => setOptimisticConsent(null),
  });

  const heartbeatMutation = useMutation({
    mutationFn: positioningService.sendDriverHeartbeat,
    onSuccess: invalidateAll,
  });

  const locationMutation = useMutation({
    mutationFn: positioningService.submitDriverLocation,
    onSuccess: () => {
      setGeoFeedback({
        variant: "success",
        text: "Consent-backed location snapshot updated for station demand comparison.",
      });
      invalidateAll();
    },
  });

  const deleteLocationMutation = useMutation({
    mutationFn: (revokeConsent: boolean) =>
      positioningService.deleteDriverLocation(revokeConsent),
    onSuccess: () => {
      setGeoFeedback({
        variant: "info",
        text: "Stored location deleted from MetroPulse.",
      });
      invalidateAll();
    },
  });

  const refreshRecsMutation = useMutation({
    mutationFn: (h: PositioningHorizon) =>
      positioningService.refreshDriverRecommendations(h),
    onSuccess: invalidateAll,
  });

  const acceptRecMutation = useMutation({
    mutationFn: ({
      recId,
      stationCode,
      zoneCode,
    }: {
      recId: string;
      stationCode: string;
      zoneCode: string;
    }) =>
      positioningService.acceptPositioningRecommendation(recId, {
        stationCode,
        zoneCode,
        idempotencyKey: `${recId}-${zoneCode}`,
      }),
    onSuccess: invalidateAll,
  });

  const declineRecMutation = useMutation({
    mutationFn: (recId: string) =>
      positioningService.declinePositioningRecommendation(recId, "Driver declined"),
    onSuccess: invalidateAll,
  });

  const cancelCommMutation = useMutation({
    mutationFn: (commId: string) =>
      positioningService.cancelPositioningCommitment(
        commId,
        "Driver cancelled repositioning"
      ),
    onSuccess: invalidateAll,
  });

  const arrivalMutation = useMutation({
    mutationFn: positioningService.reportCommitmentArrival,
    onSuccess: invalidateAll,
  });

  const activeError =
    availMutation.error ||
    heartbeatMutation.error ||
    locationMutation.error ||
    deleteLocationMutation.error ||
    refreshRecsMutation.error ||
    acceptRecMutation.error ||
    declineRecMutation.error ||
    cancelCommMutation.error ||
    arrivalMutation.error;

  const handleBrowserGps = () => {
    if (!("geolocation" in navigator)) {
      setGeoFeedback({
        variant: "warning",
        text: "Browser geolocation is unavailable. Use Manual Station Fallback below.",
      });
      return;
    }
    setGeoFeedback({
      variant: "info",
      text: "Requesting current device location (consent active)...",
    });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        locationMutation.mutate({
          source: "gps",
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyMeters: pos.coords.accuracy,
          capturedAtUtc: new Date(pos.timestamp || Date.now()).toISOString(),
        });
      },
      () => {
        setGeoFeedback({
          variant: "warning",
          text: "Browser location permission denied or unavailable. Choose your nearest corridor station manually below.",
        });
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  const stations = stationsQ.data?.stations ?? [];
  const latestRec = statusData?.latestRecommendation ?? null;
  const activeComm = statusData?.activeCommitment ?? null;
  const isOnline =
    currentAvailStatus === "available" || currentAvailStatus === "repositioning";
  const cooldownActive = useMemo(() => {
    if (!statusData?.cooldownUntilUtc) return false;
    return new Date(statusData.cooldownUntilUtc).getTime() > Date.now();
  }, [statusData?.cooldownUntilUtc]);

  if (statusQ.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (statusQ.isError || !statusData) {
    return (
      <ErrorState
        message={(statusQ.error as ApiClientError)?.message ?? "Unable to load driver positioning workspace."}
        onRetry={() => void statusQ.refetch()}
      />
    );
  }

  const { gate, eligibility, availability, locationStatus } = statusData;

  return (
    <div className="space-y-6">
      {/* Header & Provenance Banner */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Navigation className="h-5 w-5 text-primary" />
            <h1 className="text-2xl font-bold">Intelligent Driver Positioning</h1>
            <Badge variant={gate.effectiveMode === "SIMULATED" ? "simulated" : "success"}>
              Mode: {gate.effectiveMode}
            </Badge>
            <Badge
              variant={
                isOnline
                  ? "success"
                  : currentAvailStatus === "temporarily_unavailable"
                    ? "warning"
                    : "default"
              }
            >
              Status: {currentAvailStatus}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted">
            Voluntary demand-vs-supply positioning guidance for Indiranagar–Whitefield Purple Line. Never auto-dispatched; driver decides whether to reposition or stay put.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={viewMode === "list" ? "primary" : "outline"}
            onClick={() => setViewMode("list")}
          >
            <List className="h-4 w-4" />
            List Mode
          </Button>
          <Button
            type="button"
            size="sm"
            variant={viewMode === "map" ? "primary" : "outline"}
            disabled={lowData()} onClick={() => setViewMode("map")}
          >
            <MapIcon className="h-4 w-4" />
            Map &amp; Supply
          </Button>
        </div>
      </div>

      {!gate.realOperationalEnabled && (
        <Alert
          variant="warning"
          title="Simulation Positioning Active (Real Operational Activation Disabled)"
        >
          <p>
            Operating cleanly in <strong>SIMULATED</strong> corridor mode for validation and demonstration. Real-world street dispatch remains locked until validated demand observations, field-verified pickup zones with confirmed capacity/permits, and verified service rates are enabled by an administrator.
          </p>
        </Alert>
      )}

      {disruptionAdvQ.data &&
        (disruptionAdvQ.data.simulatedActiveDisruptions.length > 0 ||
          disruptionAdvQ.data.informationalRealNotices.length > 0 ||
          disruptionAdvQ.data.activeCommitmentAdvisory?.penaltyFreeCancelAvailable) && (
          <Alert
            variant={
              disruptionAdvQ.data.activeCommitmentAdvisory?.penaltyFreeCancelAvailable
                ? "error"
                : "warning"
            }
            title={`Corridor Disruption Advisories (${disruptionAdvQ.data.simulatedActiveDisruptions.length} simulated · Real feed: ${disruptionAdvQ.data.realFeedStatus.corridorKnowledgeStatus})`}
          >
            <p className="text-xs">{disruptionAdvQ.data.disclaimer}</p>
            {disruptionAdvQ.data.activeCommitmentAdvisory?.penaltyFreeCancelAvailable && (
              <p className="mt-1 text-xs font-semibold">
                Your active positioning commitment at {disruptionAdvQ.data.activeCommitmentAdvisory.stationCode} ({disruptionAdvQ.data.activeCommitmentAdvisory.zoneCode}) is disrupted — penalty-free cancellation is available below.
              </p>
            )}
          </Alert>
        )}

      {activeError && (
        <Alert variant="error" title="Action Notice">
          {(activeError as ApiClientError).message}
        </Alert>
      )}

      {/* Eligibility Gate Card */}
      <Card className="space-y-4">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <CardTitle className="text-base">Operational Readiness Checklist</CardTitle>
          </div>
          <Badge variant={eligibility.eligible ? "success" : "warning"}>
            {eligibility.eligible ? "Eligible for Positioning" : "Action Required"}
          </Badge>
        </CardHeader>

        {!eligibility.eligible && (
          <Alert variant="warning" title="Verification Required Before Going Online">
            <p>
              Complete driver verification and register/activate an approved vehicle before activating live positioning or viewing operational recommendations.{" "}
              <Link to="/driver/verification" className="underline font-medium">
                Verification &amp; Docs
              </Link>{" "}
              ·{" "}
              <Link to="/driver/vehicles" className="underline font-medium">
                Manage Vehicles
              </Link>
            </p>
          </Alert>
        )}

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {eligibility.checklist.map((item) => (
            <div
              key={item.key}
              className="flex items-start gap-2.5 rounded-xl border border-border bg-background p-3 text-xs"
            >
              {item.passed ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              )}
              <div className="min-w-0">
                <p className="font-semibold text-foreground">{item.label}</p>
                <p className="mt-0.5 text-[11px] text-muted">{item.detail}</p>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Availability & Location Consent Controls */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-4">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Power className="h-4 w-4 text-primary" />
              <CardTitle className="text-base">Availability &amp; Seat Declaration</CardTitle>
            </div>
            {eligibility.activeVehicle && (
              <Badge variant="primary">
                {eligibility.activeVehicle.registrationNumberMasked} (max {maxVehicleSeats} seats)
              </Badge>
            )}
          </CardHeader>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="pos-seats" className="block text-xs font-medium">
                Declared Available Passenger Seats
              </label>
              <Select
                id="pos-seats"
                value={selectedSeats}
                onChange={(e) => setSelectedSeats(Number(e.target.value))}
                disabled={!eligibility.eligible || availMutation.isPending}
                className="mt-1.5"
              >
                {Array.from({ length: Math.max(1, maxVehicleSeats) }, (_, idx) => idx + 1).map(
                  (num) => (
                    <option key={num} value={num}>
                      {num} {num === 1 ? "seat" : "seats"}
                    </option>
                  )
                )}
              </Select>
              <p className="mt-1 text-[11px] text-muted">
                Capped at approved vehicle seating capacity ({maxVehicleSeats}). Seats are tracked separately from ride-request counts.
              </p>
            </div>

            <div>
              <label htmlFor="pos-deadhead" className="block text-xs font-medium">
                Max Empty Repositioning Radius
              </label>
              <Select
                id="pos-deadhead"
                value={selectedMaxDeadhead}
                onChange={(e) => setSelectedMaxDeadhead(Number(e.target.value))}
                disabled={!eligibility.eligible || availMutation.isPending}
                className="mt-1.5"
              >
                <option value={1500}>Up to 1.5 km straight-line</option>
                <option value={2500}>Up to 2.5 km straight-line</option>
                <option value={4500}>Up to 4.5 km corridor cap</option>
              </Select>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={!eligibility.eligible || availMutation.isPending}
              onClick={() =>
                availMutation.mutate({
                  status: "available",
                  declaredAvailableSeats: selectedSeats,
                  maxDeadheadMeters: selectedMaxDeadhead,
                })
              }
            >
              <Activity className="h-4 w-4" />
              {currentAvailStatus === "available"
                ? "Update Online Seats"
                : "Go Available"}
            </Button>

            {isOnline && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={availMutation.isPending}
                  onClick={() =>
                    availMutation.mutate({ status: "temporarily_unavailable" })
                  }
                >
                  Pause Availability
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={availMutation.isPending}
                  onClick={() => availMutation.mutate({ status: "offline" })}
                >
                  Go Offline
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={heartbeatMutation.isPending}
                  onClick={() => heartbeatMutation.mutate()}
                >
                  <RefreshCw className="h-4 w-4" />
                  Heartbeat
                </Button>
              </>
            )}
          </div>

          <div className="rounded-xl border border-border bg-background p-3 text-xs">
            <p className="font-medium">
              Heartbeat TTL: {statusData.policy.heartbeatTtlSeconds}s
              {availability?.expiresAtUtc
                ? ` · Active until ${formatIstDateTime(availability.expiresAtUtc)}`
                : " · Currently offline"}
            </p>
            {availability?.offlineReason && (
              <p className="mt-1 text-[11px] text-warning">
                Last offline reason: {availability.offlineReason}
              </p>
            )}
          </div>
        </Card>

        {/* Location Opt-In & Privacy Card */}
        <Card className="space-y-4">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <LocateFixed className="h-4 w-4 text-primary" />
              <CardTitle className="text-base">Opt-In Location &amp; Fallback</CardTitle>
            </div>
            <Badge variant={availability?.locationConsentGranted ? "success" : "default"}>
              Consent: {availability?.locationConsentGranted ? "Granted" : "Off"}
            </Badge>
          </CardHeader>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-background p-3 text-xs">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-primary"
              checked={optimisticConsent ?? Boolean(availability?.locationConsentGranted)}
              disabled={!eligibility.driverProfileId || availMutation.isPending}
              onChange={(e) => {
                const nextConsent = e.target.checked;
                setOptimisticConsent(nextConsent);
                availMutation.mutate({ locationConsentGranted: nextConsent });
              }}
            />
            <span>
              <strong>Explicit Location Opt-In:</strong> Allow MetroPulse to use submitted GPS or manual station selection temporarily to evaluate nearby pickup zones. Private coordinates expire after{" "}
              {statusData.policy.locationTtlSeconds}s, are deleted immediately when going offline or clicking Delete Location, and are <strong>never exposed to passengers</strong>.
            </span>
          </label>

          {geoFeedback && <Alert variant={geoFeedback.variant}>{geoFeedback.text}</Alert>}

          <div className="flex flex-wrap items-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={
                !eligibility.eligible ||
                !availability?.locationConsentGranted ||
                !isOnline ||
                locationMutation.isPending
              }
              onClick={handleBrowserGps}
            >
              <LocateFixed className="h-4 w-4" />
              Use Browser GPS
            </Button>

            <div className="min-w-[190px] flex-1">
              <label htmlFor="manual-station-select" className="block text-[11px] font-medium">
                Low-Data Manual Station Fallback
              </label>
              <Select
                id="manual-station-select"
                value={manualStationCode}
                onChange={(e) => setManualStationCode(e.target.value)}
                disabled={!eligibility.eligible}
                className="mt-1"
              >
                {stations.map((s) => (
                  <option key={s.stationCode} value={s.stationCode}>
                    {s.corridorOrder}. {s.canonicalName} ({s.stationCode})
                  </option>
                ))}
              </Select>
            </div>

            <Button
              type="button"
              size="sm"
              disabled={
                !eligibility.eligible ||
                !availability?.locationConsentGranted ||
                !isOnline ||
                locationMutation.isPending
              }
              onClick={() =>
                locationMutation.mutate({
                  source: "manual_fallback",
                  manualStationCode,
                })
              }
            >
              <MapPin className="h-4 w-4" />
              Set Station Location
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background p-3 text-xs">
            <div>
              {locationStatus.hasFreshLocation ? (
                <p>
                  Fresh location via <strong>{locationStatus.source}</strong>
                  {locationStatus.manualStationCode
                    ? ` (${locationStatus.manualStationCode})`
                    : ""}
                  {locationStatus.isUncertain && (
                    <span className="ml-1 text-warning">
                      · Marked uncertain: {locationStatus.qualityReason}
                    </span>
                  )}
                </p>
              ) : (
                <p className="text-muted">No active stored location snapshot.</p>
              )}
            </div>
            {(locationStatus.hasFreshLocation || availability?.locationConsentGranted) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={deleteLocationMutation.isPending}
                onClick={() => deleteLocationMutation.mutate(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Location &amp; Consent
              </Button>
            )}
          </div>
        </Card>
      </div>

      {/* Active Commitment Card */}
      {activeComm && (
        <Card className="border-primary/40 bg-primary/5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="primary">Active Repositioning Commitment</Badge>
                <span className="text-sm font-bold">
                  {activeComm.stationCode} — Zone {activeComm.zoneCode}
                </span>
              </div>
              <p className="mt-1 text-xs text-muted">
                Allocated Seats: {activeComm.allocatedSeats} · Valid until{" "}
                {formatIstDateTime(activeComm.expiresAtUtc)} · Voluntary commitment (you may cancel or report arrival anytime).
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={arrivalMutation.isPending}
                onClick={() => arrivalMutation.mutate(activeComm.id || activeComm._id!)}
              >
                <CheckCircle2 className="h-4 w-4" />
                Report Arrival
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={cancelCommMutation.isPending}
                onClick={() => cancelCommMutation.mutate(activeComm.id || activeComm._id!)}
              >
                Cancel Repositioning
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Ranked Recommendations & Supply List/Map */}
      {viewMode === "list" ? (
        <Card className="space-y-4">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <div className="flex items-center gap-2">
                <Compass className="h-4 w-4 text-primary" />
                <CardTitle className="text-base">
                  Explainable Pickup-Zone Recommendations
                </CardTitle>
              </div>
              <p className="mt-1 text-xs text-muted">
                Balances forecasted request demand vs verified active vehicle supply, zone capacity headroom, and straight-line geodesic distance.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {([5, 15, 30] as const).map((h) => (
                <Button
                  key={h}
                  type="button"
                  size="sm"
                  variant={horizon === h ? "primary" : "outline"}
                  onClick={() => setHorizon(h)}
                >
                  {h}m
                </Button>
              ))}
              <Button
                type="button"
                size="sm"
                disabled={
                  !eligibility.eligible ||
                  !isOnline ||
                  !locationStatus.hasFreshLocation ||
                  Boolean(activeComm) ||
                  cooldownActive ||
                  refreshRecsMutation.isPending
                }
                onClick={() => refreshRecsMutation.mutate(horizon)}
              >
                <RefreshCw className="h-4 w-4" />
                {refreshRecsMutation.isPending ? "Scoring..." : "Get Recommendations"}
              </Button>
            </div>
          </div>

          {cooldownActive && statusData.cooldownUntilUtc && (
            <Alert variant="info" title="Anti-Churn Cooldown Active">
              Cooldown protects against rapid repeated moves until{" "}
              {formatIstDateTime(statusData.cooldownUntilUtc)}.
            </Alert>
          )}

          {!latestRec ? (
            <EmptyState
              title="No active recommendation batch yet"
              description="Go Available, enable location opt-in, set your GPS or manual station fallback, then click Get Recommendations."
            />
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={latestRec.dataMode === "SIMULATED" ? "simulated" : "success"}>
                    {latestRec.dataMode} · {latestRec.horizonMinutes}m horizon
                  </Badge>
                  <Badge variant="default">Policy {latestRec.policyVersion}</Badge>
                </div>
                <span className="text-[11px] text-muted">
                  Valid until {formatIstDateTime(latestRec.expiresAtUtc)}
                </span>
              </div>

              {latestRec.stayPutRecommended && (
                <Alert variant="info" title="Stay-Put Recommended">
                  {latestRec.stayPutReason ||
                    "Remaining near your current area is preferable to empty repositioning."}
                </Alert>
              )}

              <div className="rounded-lg border border-border bg-background px-3 py-2 text-[11px] text-muted">
                <strong>Wait-Time Calibration Notice:</strong>{" "}
                {latestRec.waitEstimate.available
                  ? `${latestRec.waitEstimate.minMinutes}–${latestRec.waitEstimate.maxMinutes} min (${latestRec.waitEstimate.method})`
                  : latestRec.waitEstimate.reason}
              </div>

              {latestRec.candidates.length === 0 ? (
                <EmptyState
                  title="No eligible candidate zones in range"
                  description="All nearby zones are currently unverified/inactive, full, or outside your maximum deadhead distance."
                />
              ) : (
                <div className="space-y-2.5">
                  {latestRec.candidates.map((c) => (
                    <div
                      key={c.zoneCode}
                      className="rounded-xl border border-border bg-background p-3.5 text-xs space-y-2.5"
                    >
                      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="primary">Rank #{c.rank}</Badge>
                            <span className="text-sm font-bold">
                              {c.stationName} ({c.stationCode}) · {c.zoneName} ({c.zoneCode})
                            </span>
                            {c.isSimulatedZoneFallback ? (
                              <Badge variant="simulated">Candidate Zone (Sim Cap {c.effectiveCapacity})</Badge>
                            ) : (
                              <Badge variant="success">Field Verified (Cap {c.effectiveCapacity})</Badge>
                            )}
                          </div>
                          <p className="mt-1 text-[11px] text-muted">
                            ~{c.straightLineDistanceMeters} m straight-line geodesic ({c.estimatedTravelSpeedNote}) · Headroom left: {c.zoneHeadroomRemaining}/{c.effectiveCapacity} vehicles
                          </p>
                        </div>
                        {latestRec.status === "offered" && !activeComm && (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              size="sm"
                              disabled={acceptRecMutation.isPending}
                              onClick={() =>
                                acceptRecMutation.mutate({
                                  recId: latestRec._id,
                                  stationCode: c.stationCode,
                                  zoneCode: c.zoneCode,
                                })
                              }
                            >
                              Accept Zone
                            </Button>
                            {c.rank === 1 && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={declineRecMutation.isPending}
                                onClick={() => declineRecMutation.mutate(latestRec._id)}
                              >
                                Decline
                              </Button>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="grid gap-2 sm:grid-cols-4 rounded-lg border border-border bg-surface px-3 py-2 text-[11px]">
                        <div>
                          <span className="text-muted">Demand Requests:</span>{" "}
                          <strong>{c.demandRequests ?? "Unknown"}</strong> ({c.demandCategory})
                        </div>
                        <div>
                          <span className="text-muted">Est. Service Capacity:</span>{" "}
                          <strong>{c.estimatedServiceCapacity ?? "Unvalidated"}</strong>
                        </div>
                        <div>
                          <span className="text-muted">Net Request Gap:</span>{" "}
                          <strong>
                            {c.demandGapRequests !== null
                              ? `${c.demandGapRequests >= 0 ? "+" : ""}${c.demandGapRequests}`
                              : "Unknown"}
                          </strong>
                        </div>
                        <div>
                          <span className="text-muted">Present / Incoming Vehicles:</span>{" "}
                          <strong>
                            {c.presentVehicles} / {c.incomingCommittedVehicles}
                          </strong>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="font-medium text-muted">Score {c.score}:</span>
                        {c.reasonCodes.map((rc) => (
                          <Badge key={rc} variant="default">
                            {rc}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Card>
      ) : (
        <div className="space-y-4">
          <Card className="space-y-3">
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="text-base">
                Corridor Supply &amp; Demand Map ({horizon}m)
              </CardTitle>
              <p className="text-[11px] text-muted">
                Shows aggregate station demand &amp; supply headroom only — individual driver positions remain strictly private.
              </p>
            </CardHeader>
            <MapBoundary fallback="Loading map…"><CorridorMap
              stations={stations}
              selectedStationId={selectedMapStationCode}
              onSelectStation={(code) => setSelectedMapStationCode(code)}
            /></MapBoundary>
          </Card>

          {supplyQ.data && (
            <Card className="space-y-3">
              <CardHeader>
                <CardTitle className="text-base">
                  Corridor Station Supply vs Comparable Demand ({supplyQ.data.dataMode})
                </CardTitle>
              </CardHeader>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-border text-muted">
                      <th className="py-2 pr-3">Station</th>
                      <th className="py-2 pr-3">Present Veh / Seats</th>
                      <th className="py-2 pr-3">Incoming Veh / Seats</th>
                      <th className="py-2 pr-3">Demand Req</th>
                      <th className="py-2 pr-3">Est. Service Cap</th>
                      <th className="py-2 pr-3">Demand Gap</th>
                      <th className="py-2">Coverage</th>
                    </tr>
                  </thead>
                  <tbody>
                    {supplyQ.data.stations.map((s) => (
                      <tr key={s.stationCode} className="border-b border-border/60">
                        <td className="py-2 pr-3 font-medium">
                          {s.stationName} ({s.stationCode})
                        </td>
                        <td className="py-2 pr-3">
                          {s.presentVehicles} / {s.presentSeats} seats
                        </td>
                        <td className="py-2 pr-3">
                          {s.incomingCommittedVehicles} / {s.incomingCommittedSeats} seats
                        </td>
                        <td className="py-2 pr-3">
                          {s.comparableDemandRequests ?? "—"} ({s.demandCategory})
                        </td>
                        <td className="py-2 pr-3">
                          {s.estimatedRequestServingCapacity ?? "Unvalidated"}
                        </td>
                        <td className="py-2 pr-3 font-semibold">
                          {s.demandGapRequests !== null ? s.demandGapRequests : "Unknown"}
                        </td>
                        <td className="py-2">
                          <Badge
                            variant={
                              s.coverageStatus === "observed_population"
                                ? "simulated"
                                : "warning"
                            }
                          >
                            {s.coverageStatus}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Phase 8 Real-Time Simulated Ride Offers & Execution */}
      <DriverRideCoordinationSection eligible={eligibility.eligible} />

      {/* Phase 7 Planning-Only Aggregate Pooling Context */}
      {eligibility.eligible && poolingCtxQ.data && (
        <Card className="space-y-3">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm">
              Pooled Seat &amp; Planning Demand Context (Phase 7)
            </CardTitle>
            <Badge variant="simulated">{poolingCtxQ.data.dataMode}</Badge>
          </CardHeader>
          <p className="text-[11px] text-muted">
            {poolingCtxQ.data.privacyNotice} {poolingCtxQ.data.earningsDisabledNotice}
          </p>
          {poolingCtxQ.data.zonePlanningAggregates.length === 0 ? (
            <p className="text-xs text-muted">
              No active multi-rider pooling groups currently staged at corridor bays.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              {poolingCtxQ.data.zonePlanningAggregates.map((agg, i) => (
                <div
                  key={`${agg.zoneCode}-${agg.proposalState}-${i}`}
                  className="rounded-lg border border-border bg-background p-2.5"
                >
                  <p className="font-semibold">
                    {agg.stationCode} ({agg.zoneCode})
                  </p>
                  <p className="text-[11px] text-muted">
                    {agg.groupCount} group(s) · {agg.totalRequiredSeats} seats · Est. avg fare{" "}
                    {formatPaiseToInr(agg.avgEstimatedGroupFarePaise)} ({agg.proposalState})
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Phase 9 Privacy-Safe Aggregate Commute Demand Outlook */}
      {eligibility.eligible && commuteDemandQ.data && (
        <Card className="space-y-3">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm">
              Upcoming Scheduled Commute Windows (Phase 9 Aggregate Signal)
            </CardTitle>
            <Badge variant="simulated">{commuteDemandQ.data.dataMode}</Badge>
          </CardHeader>
          <p className="text-[11px] text-muted">{commuteDemandQ.data.disclaimer}</p>
          {commuteDemandQ.data.buckets.length === 0 ? (
            <p className="text-xs text-muted">No upcoming recurring commute windows detected.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              {commuteDemandQ.data.buckets.slice(0, 6).map((b, i) => (
                <div
                  key={`${b.stationCode}-${b.windowStartUtc}-${i}`}
                  className="rounded-lg border border-border bg-background p-2.5"
                >
                  <p className="font-semibold">
                    {b.stationCode} ({b.pickupZoneCode}) ·{" "}
                    {b.cohortPrivacyStatus === "low_cohort_suppressed"
                      ? "Low Cohort Masked"
                      : `${b.totalPartySeatsRequested ?? 0} est. seat(s)`}
                  </p>
                  <p className="text-[11px] text-muted">
                    {formatIstDateTime(b.windowStartUtc)} · Wait Est: Unavailable
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* History Card */}
      <Card className="space-y-3">
        <CardHeader>
          <CardTitle className="text-sm">Recent Positioning Activity</CardTitle>
        </CardHeader>
        {historyQ.isLoading ? (
          <Skeleton className="h-20 w-full" />
        ) : (historyQ.data?.commitments.length ?? 0) === 0 &&
          (historyQ.data?.recommendations.length ?? 0) === 0 ? (
          <p className="text-xs text-muted">
            No positioning recommendations or commitments logged yet.
          </p>
        ) : (
          <div className="space-y-2 text-xs">
            {historyQ.data?.commitments.slice(0, 5).map((c) => (
              <div
                key={c._id || c.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2"
              >
                <span>
                  Commitment to <strong>{c.stationCode}</strong> ({c.zoneCode}) ·{" "}
                  {c.allocatedSeats} seats
                </span>
                <div className="flex items-center gap-2">
                  <Badge variant={c.status === "arrived" ? "success" : "default"}>
                    {c.status}
                  </Badge>
                  <span className="text-[11px] text-muted">
                    {formatIstDateTime(c.acceptedAtUtc)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
