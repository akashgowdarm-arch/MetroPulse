import { useSearchParams } from "react-router-dom";
import { LinePicker } from "@/features/network/NetworkPlanner";
import { lines, pilot, stops, type Line } from "@/features/network/network";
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

export function PassengerIndividualRequestTab({
  onConvertedOrConfirmed,
}: {
  onConvertedOrConfirmed: () => void;
}) {
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const [line, setLine] = useState<Line>(()=>lines.find(l=>l===params.get("line")) ?? "Purple");
  const [stationCode, setStationCode] = useState(()=>{
    const name = params.get("station") ?? "";
    return stops[line].includes(name) ? pilot[name] ?? name : "";
  });
  const [preview, setPreview] = useState(false);
  const [requestKey, setRequestKey] = useState("");

  const stationsQ = useQuery({
    queryKey: ["ride-stations"],
    queryFn: () => metroService.fetchMetroStations({ limit: 50 }),
  });

  const bookMut = useMutation({
    mutationFn: (idempotencyKey: string) =>
      ridesService.bookStationAuto({ pickupStationCode: stationCode, idempotencyKey }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["my-ride-requests"] });
      onConvertedOrConfirmed();
    },
  });

  const stations = stationsQ.data?.stations ?? [];
  const outside = stops[line].includes(stationCode) && !pilot[stationCode];
  const available = stations.some(s=>s.stationCode===stationCode);
  function resetStation(value:string) {
    setStationCode(value);
    setRequestKey("");
    setPreview(false);
    bookMut.reset();
  }

  return (
    <Card className="space-y-4">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <Car className="h-4 w-4 text-primary" /> Request an auto at your metro station
        </CardTitle>
        <Badge variant="simulated">Simulation only</Badge>
      </CardHeader>
      <LinePicker line={line} disabled={bookMut.isPending} change={l=>{
        if (line!==l) {setLine(l);resetStation("");}
      }}/>
      <p className="text-sm text-muted">Try a pickup at any station. Only the Indiranagar–Whitefield pilot sends simulated requests. No real auto is called.</p>
      {!outside && line==="Purple" && stationsQ.isError && <Alert variant="error">Could not load metro stations. Try refreshing.</Alert>}
      {bookMut.isError && <Alert variant="error">{(bookMut.error as ApiClientError).message}</Alert>}
      <div>
        <label htmlFor="indiv-station" className="block font-medium">Pickup metro station</label>
        <Select
          id="indiv-station"
          value={stationCode}
          disabled={bookMut.isPending}
          onChange={e=>resetStation(e.target.value)}
          className="mt-2 h-12 text-base"
        >
          <option value="">Select the station you’re at</option>
          {stops[line].map(name=><option key={name} value={pilot[name] ?? name}>{name}</option>)}
        </Select>
      </div>
      {outside ? <div className="space-y-3">
        <Alert variant="info" title="Pickup preview only">This station is outside the booking pilot. No request will be sent.</Alert>
        {preview && <div role="status" className="rounded-xl bg-primary/10 p-5">
          <p className="mp-line">Demo · {line} Line</p>
          <h3 className="mt-2 text-xl font-bold">{stationCode}</h3>
          <p className="mt-2 text-sm">Check the signs for the auto stand. Share your destination at pickup. This preview has no driver or fare.</p>
        </div>}
        <Button className="w-full" size="lg" onClick={()=>setPreview(!preview)}>{preview?"Close preview":"Preview pickup"}</Button>
      </div> : <>
      {stationCode && !available && stationsQ.isSuccess && <Alert variant="info">This pickup is currently unavailable.</Alert>}
      <Button
        type="button"
        size="lg" className="w-full"
        disabled={!available || bookMut.isPending}
        onClick={() => {
          const key = requestKey || crypto.randomUUID();
          setRequestKey(key);
          bookMut.mutate(key);
        }}
      >
        {bookMut.isPending ? "Requesting…" : "Book Auto"}
      </Button>
      </>}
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
                  Station {rq.pickupStationCode} · Bay {rq.pickupZoneCode} ·{" "}
                  {rq.fareSnapshot.routingProvenance === "station_pickup_only" ? (
                    rq.status === "no_driver" ? "No nearby driver available" : "Tell the driver your destination at pickup"
                  ) : (
                    <>Est. Your Share: <strong>{formatPaiseToInr(rq.selfParty?.acceptedSharePaise ?? rq.fareSnapshot.totalEstimatedPaise)}</strong>{" "}
                    (Fictional {rq.fareSnapshot.provenance}) · Consented {rq.consentedPartiesCount}/{rq.totalPartiesCount}</>
                  )} · Expires{" "}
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
