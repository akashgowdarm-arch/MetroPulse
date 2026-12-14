import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  KeyRound,
  MessageSquare,
  RefreshCw,
  Send,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { EmptyState, Skeleton } from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import { getTranslator } from "@/i18n/translations";
import type { ApiClientError } from "@/services/apiClient";
import * as metroService from "@/services/metroService";
import * as ridesService from "@/services/ridesService";
import { formatIstDateTime, formatPaiseToInr } from "@/utils/format";

const DESTINATION_PRESETS = [
  { id: "itpl", label: "ITPL Main Road Cluster (Whitefield)", lat: 12.9866, lng: 77.7367 },
  { id: "hoodi", label: "Hoodi Circle Industrial Cluster", lat: 12.9912, lng: 77.7165 },
  { id: "bagmane", label: "CV Raman Nagar / Bagmane Area", lat: 12.9806, lng: 77.6612 },
] as const;

export function PassengerIndividualRequestTab({
  onConvertedOrConfirmed,
}: {
  onConvertedOrConfirmed: () => void;
}) {
  const { user } = useAuth();
  const t = getTranslator(user?.preferredLanguage ?? "en");
  const queryClient = useQueryClient();
  const [stationCode, setStationCode] = useState("IDN");
  const [zoneCode, setZoneCode] = useState("IDN-PZ1");
  const [presetId, setPresetId] = useState<string>("itpl");
  const [partySize, setPartySize] = useState(1);
  const [consentChecked, setConsentChecked] = useState(true);

  const stationsQ = useQuery({
    queryKey: ["ride-stations"],
    queryFn: () => metroService.fetchMetroStations({ limit: 50 }),
  });

  const zonesQ = useQuery({
    queryKey: ["ride-zones", stationCode],
    queryFn: () => metroService.fetchStationPickupZones(stationCode, true),
    enabled: Boolean(stationCode),
  });

  useEffect(() => {
    const zones = zonesQ.data?.pickupZones ?? [];
    if (zones.length > 0 && !zones.some((z) => z.zoneCode === zoneCode)) {
      setZoneCode(zones[0].zoneCode);
    }
  }, [zonesQ.data, zoneCode]);

  const createDraftMut = useMutation({
    mutationFn: () => {
      const preset = DESTINATION_PRESETS.find((p) => p.id === presetId) ?? DESTINATION_PRESETS[0];
      return ridesService.createIndividualRideRequest({
        pickupStationCode: stationCode,
        pickupZoneCode: zoneCode,
        destinationLat: preset.lat,
        destinationLng: preset.lng,
        destinationDisplayArea: preset.label,
        partySize,
        requestedDepartureUtc: new Date(Date.now() + 10 * 60_000).toISOString(),
        simulationConsentGranted: consentChecked,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["my-ride-requests"] });
      onConvertedOrConfirmed();
    },
  });

  const stations = stationsQ.data?.stations ?? [];
  const zones = zonesQ.data?.pickupZones ?? [];

  return (
    <Card className="space-y-4">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Car className="h-4 w-4 text-primary" />
          <CardTitle className="text-base">
            Request Individual Simulated Last-Mile Ride
          </CardTitle>
        </div>
        <Badge variant="simulated">Mode: SIMULATED</Badge>
      </CardHeader>

      <Alert variant="warning" title={t.rideSimulatedBanner}>
        Creates a reviewable request quote using synthetic corridor circuity. You must confirm dispatch explicitly before eligible drivers receive offers.
      </Alert>

      {createDraftMut.isError && (
        <Alert variant="error">
          {(createDraftMut.error as ApiClientError)?.message}
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <div>
          <label htmlFor="indiv-station" className="block font-medium">
            Pickup Metro Station
          </label>
          <Select
            id="indiv-station"
            value={stationCode}
            onChange={(e) => setStationCode(e.target.value)}
            className="mt-1"
          >
            {stations.map((s) => (
              <option key={s.stationCode} value={s.stationCode}>
                {s.corridorOrder}. {s.canonicalName} ({s.stationCode})
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="indiv-zone" className="block font-medium">
            Pickup Zone Bay
          </label>
          <Select
            id="indiv-zone"
            value={zoneCode}
            onChange={(e) => setZoneCode(e.target.value)}
            className="mt-1"
          >
            {zones.map((z) => (
              <option key={z.zoneCode} value={z.zoneCode}>
                {z.name} ({z.reviewStatus})
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="indiv-dest" className="block font-medium">
            Demo Destination Landmark
          </label>
          <Select
            id="indiv-dest"
            value={presetId}
            onChange={(e) => setPresetId(e.target.value)}
            className="mt-1"
          >
            {DESTINATION_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="indiv-seats" className="block font-medium">
            Seats Needed
          </label>
          <Select
            id="indiv-seats"
            value={String(partySize)}
            onChange={(e) => setPartySize(Number(e.target.value))}
            className="mt-1"
          >
            <option value="1">1 seat</option>
            <option value="2">2 seats</option>
            <option value="3">3 seats</option>
          </Select>
        </div>
      </div>

      <label className="flex items-start gap-2 rounded-lg border border-border bg-background p-3 text-xs cursor-pointer">
        <input
          type="checkbox"
          checked={consentChecked}
          onChange={(e) => setConsentChecked(e.target.checked)}
          className="mt-0.5"
        />
        <span>
          <strong>Explicit Simulation Consent:</strong> I acknowledge this request uses fictional simulation pricing and synthetic coordinates without live commercial vehicle dispatch.
        </span>
      </label>

      <Button
        type="button"
        disabled={!consentChecked || createDraftMut.isPending}
        onClick={() => createDraftMut.mutate()}
      >
        Review Simulated Solo Estimate
      </Button>
    </Card>
  );
}

export function PassengerActiveRidePanel() {
  const { user } = useAuth();
  const t = getTranslator(user?.preferredLanguage ?? "en");
  const queryClient = useQueryClient();

  // Strictly volatile in-memory state ONLY for owner's temporary boarding code (never persisted)
  const [issuedCodeState, setIssuedCodeState] = useState<{
    rideId: string;
    pickupCode: string;
    expiresAtUtc: string;
  } | null>(null);
  const [chatText, setChatText] = useState("");
  const [selectedEventRideId, setSelectedEventRideId] = useState<string | null>(null);

  const reqsQ = useQuery({
    queryKey: ["my-ride-requests"],
    queryFn: ridesService.fetchMyRideRequests,
  });

  const ridesQ = useQuery({
    queryKey: ["my-rides"],
    queryFn: ridesService.fetchMyRides,
  });

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["my-ride-requests"] });
    void queryClient.invalidateQueries({ queryKey: ["my-rides"] });
    void queryClient.invalidateQueries({ queryKey: ["ride-chat"] });
    void queryClient.invalidateQueries({ queryKey: ["ride-events"] });
  };

  useEffect(() => {
    const onSock = () => refreshAll();
    window.addEventListener("mp:rides-socket", onSock);
    return () => window.removeEventListener("mp:rides-socket", onSock);
  }, []);

  const confirmReqMut = useMutation({
    mutationFn: (id: string) => ridesService.confirmRideRequestDispatch(id),
    onSuccess: refreshAll,
  });
  const cancelReqMut = useMutation({
    mutationFn: (id: string) => ridesService.cancelRideRequest(id),
    onSuccess: refreshAll,
  });
  const issueCodeMut = useMutation({
    mutationFn: (rideId: string) => ridesService.issuePickupCode(rideId),
    onSuccess: (res, rideId) => {
      setIssuedCodeState({
        rideId,
        pickupCode: res.pickupCode,
        expiresAtUtc: res.expiresAtUtc,
      });
      refreshAll();
    },
  });
  const cancelRideMut = useMutation({
    mutationFn: (rideId: string) =>
      ridesService.cancelRide(rideId, "Cancelled by passenger prior to boarding."),
    onSuccess: () => {
      setIssuedCodeState(null);
      refreshAll();
    },
  });
  const interruptRideMut = useMutation({
    mutationFn: (rideId: string) =>
      ridesService.interruptRide(rideId, "Passenger reported simulated trip interruption."),
    onSuccess: refreshAll,
  });

  const rides = ridesQ.data?.rides ?? [];
  const activeRide = rides.find((r) => r.active) ?? rides[0] ?? null;

  const chatQ = useQuery({
    queryKey: ["ride-chat", activeRide?.id],
    queryFn: () => ridesService.fetchRideChat(activeRide!.id),
    enabled: Boolean(activeRide),
  });

  const eventsQ = useQuery({
    queryKey: ["ride-events", selectedEventRideId ?? activeRide?.id],
    queryFn: () =>
      ridesService.fetchRideEvents((selectedEventRideId ?? activeRide!.id)),
    enabled: Boolean(selectedEventRideId ?? activeRide?.id),
  });

  const sendChatMut = useMutation({
    mutationFn: () =>
      ridesService.sendRideChat(activeRide!.id, {
        body: chatText.trim(),
        clientMessageId: `pax-${Date.now()}`,
      }),
    onSuccess: () => {
      setChatText("");
      void queryClient.invalidateQueries({ queryKey: ["ride-chat", activeRide?.id] });
    },
  });

  if (reqsQ.isLoading || ridesQ.isLoading) {
    return <Skeleton className="h-48 w-full" />;
  }

  const requests = reqsQ.data?.requests ?? [];
  const activeError =
    confirmReqMut.error ||
    cancelReqMut.error ||
    issueCodeMut.error ||
    cancelRideMut.error ||
    interruptRideMut.error ||
    sendChatMut.error;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">
          Phase 8 Simulated Ride Requests, Boarding Verification &amp; Chat
        </h2>
<a className="inline-block py-3 font-bold underline" href="/passenger/safety">Safety, sharing and emergency help · 112</a>
        <Button type="button" size="sm" variant="outline" onClick={refreshAll}>
          <RefreshCw className="h-4 w-4" />
          Sync Latest Snapshot
        </Button>
      </div>

      {activeError && (
        <Alert variant="error" title="Action Notice">
          {(activeError as ApiClientError).message}
        </Alert>
      )}

      {/* Pending / Recent Ride Requests */}
      <Card className="space-y-3">
        <CardHeader>
          <CardTitle className="text-base">
            Dispatch Requests &amp; Handoffs ({requests.length})
          </CardTitle>
        </CardHeader>
        {requests.length === 0 ? (
          <EmptyState
            title="No dispatch requests yet"
            description="Submit an individual ride draft or convert an accepted Phase 7 pooling plan to dispatch an eligible simulated driver."
          />
        ) : (
          <div className="space-y-3">
            {requests.map((rq) => (
              <div
                key={rq.id}
                className="rounded-xl border border-border bg-background p-3.5 text-xs space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        rq.status === "assigned"
                          ? "success"
                          : rq.status === "no_driver" || rq.status === "cancelled" || rq.status === "expired"
                            ? "error"
                            : "warning"
                      }
                    >
                      {rq.status}
                    </Badge>
                    <span className="font-semibold">
                      {rq.requestCode} ({rq.requestType})
                    </span>
                    <Badge variant="simulated">{rq.dataMode}</Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {rq.active && !rq.selfParty?.dispatchConsentGranted && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={confirmReqMut.isPending}
                        onClick={() => confirmReqMut.mutate(rq.id)}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {t.rideConfirmDispatch}
                      </Button>
                    )}
                    {rq.active && rq.status !== "assigned" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={cancelReqMut.isPending}
                        onClick={() => cancelReqMut.mutate(rq.id)}
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Cancel Request
                      </Button>
                    )}
                  </div>
                </div>
                <p className="text-muted">
                  Station {rq.pickupStationCode} · Bay {rq.pickupZoneCode} · Est. Your Share:{" "}
                  <strong>
                    {formatPaiseToInr(rq.selfParty?.acceptedSharePaise ?? rq.fareSnapshot.totalEstimatedPaise)}
                  </strong>{" "}
                  (Fictional {rq.fareSnapshot.provenance}) · Consented{" "}
                  {rq.consentedPartiesCount}/{rq.totalPartiesCount} · Expires{" "}
                  {formatIstDateTime(rq.expiresAtUtc)}
                </p>
                {rq.closedReason && (
                  <p className="text-[11px] text-warning">{rq.closedReason}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Active / Most Recent Ride */}
      {activeRide && (
        <Card className="space-y-4 border-primary/30">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={activeRide.active ? "warning" : "success"}>
                Status: {activeRide.status} (v{activeRide.aggregateVersion})
              </Badge>
              <CardTitle className="text-base">
                {activeRide.rideCode} ({activeRide.rideType})
              </CardTitle>
              <Badge variant="simulated">{activeRide.dataMode}</Badge>
            </div>
            <div className="flex flex-wrap gap-2">
              {activeRide.active &&
                activeRide.participants.some((p) => p.isSelf && p.status === "expected") && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={issueCodeMut.isPending}
                    onClick={() => issueCodeMut.mutate(activeRide.id)}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    Generate Pickup Code
                  </Button>
                )}
              {activeRide.active &&
                !activeRide.participants.some((p) => p.isSelf && p.status === "boarded") && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={cancelRideMut.isPending}
                    onClick={() => cancelRideMut.mutate(activeRide.id)}
                  >
                    Cancel Ride
                  </Button>
                )}
              {activeRide.active && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={interruptRideMut.isPending}
                  onClick={() => interruptRideMut.mutate(activeRide.id)}
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Report Interruption
                </Button>
              )}
            </div>
          </CardHeader>

          <Alert variant="warning" title={t.rideSimulatedBanner}>
            Driver: <strong>{activeRide.driverDisplayName}</strong> · Vehicle:{" "}
            <strong>
              {activeRide.vehicleCategory} ({activeRide.vehicleRegistrationDisplay})
            </strong>{" "}
            · Coarse Location:{" "}
            <strong>
              {activeRide.latestDriverLocation?.displayLabel ?? "Not published"}
            </strong>
          </Alert>

          {issuedCodeState && issuedCodeState.rideId === activeRide.id && (
            <Alert variant="success" title={t.ridePickupCodeLabel}>
              <p className="text-base font-mono font-bold tracking-widest">
                {issuedCodeState.pickupCode}
              </p>
              <p className="mt-1 text-[11px]">
                Valid until {formatIstDateTime(issuedCodeState.expiresAtUtc)}. Share only at pickup — never cached in persistent storage or broadcast over sockets.
              </p>
            </Alert>
          )}

          {/* Ordered Sanitized Stops & Co-rider status */}
          <div className="grid gap-4 lg:grid-cols-2 text-xs">
            <div className="space-y-2 rounded-xl border border-border bg-background p-3">
              <p className="font-semibold">Sanitized Itinerary &amp; Party Status</p>
              {activeRide.participants.map((p) => (
                <div
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-1.5"
                >
                  <span>
                    <strong>{p.passengerLabel}</strong> · {p.partySize} seat(s) →{" "}
                    {p.coarseDestinationLabel} (Stop #{p.dropoffStopIndex})
                  </span>
                  <div className="flex items-center gap-2">
                    {p.estimatedFarePaise !== null && (
                      <span className="font-mono">
                        {formatPaiseToInr(p.estimatedFarePaise)}
                      </span>
                    )}
                    <Badge>{p.status}</Badge>
                  </div>
                </div>
              ))}
              <p className="text-[11px] text-muted">{activeRide.routingDisclaimer}</p>
            </div>

            {/* Private Driver-to-Party Chat */}
            <div className="space-y-2 rounded-xl border border-border bg-background p-3">
              <div className="flex items-center justify-between">
                <p className="font-semibold flex items-center gap-1.5">
                  <MessageSquare className="h-3.5 w-3.5 text-primary" />
                  {t.ridePrivateChatLabel}
                </p>
                <Badge>{chatQ.data?.thread?.status ?? "closed"}</Badge>
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                {(chatQ.data?.messages ?? []).length === 0 ? (
                  <p className="text-muted">No messages yet. Private to you and assigned driver.</p>
                ) : (
                  (chatQ.data?.messages ?? []).map((m) => (
                    <div
                      key={m.id}
                      className={`rounded-lg px-2.5 py-1.5 ${
                        m.senderIsSelf ? "bg-primary/15 ml-6" : "bg-surface mr-6"
                      }`}
                    >
                      <span className="font-semibold text-[11px]">
                        {m.senderIsSelf ? "You" : "Assigned Driver"}:
                      </span>{" "}
                      <span>{m.body}</span>
                    </div>
                  ))
                )}
              </div>
              {chatQ.data?.thread?.status === "open" && (
                <div className="flex gap-2 pt-1">
                  <Input
                    aria-label="Private ride chat message"
                    placeholder="Message assigned driver..."
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={!chatText.trim() || sendChatMut.isPending}
                    onClick={() => sendChatMut.mutate()}
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Cursor-Based Ride Timeline Events */}
          <div className="space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between">
              <p className="font-semibold">Authoritative Lifecycle Timeline</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setSelectedEventRideId(activeRide.id)}
              >
                Refresh Events
              </Button>
            </div>
            {(eventsQ.data?.events ?? []).map((ev) => (
              <div
                key={ev.id}
                className="flex flex-wrap justify-between gap-2 rounded border border-border/60 bg-background px-2.5 py-1"
              >
                <span>
                  #{ev.sequence} <strong>{ev.eventType}</strong> — {ev.safeSummary}
                </span>
                <span className="text-muted">{formatIstDateTime(ev.occurredAtUtc)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
