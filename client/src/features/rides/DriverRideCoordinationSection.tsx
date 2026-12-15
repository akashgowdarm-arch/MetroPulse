import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Car,
  CheckCircle2,
  KeyRound,
  MessageSquare,
  Send,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import type { ApiClientError } from "@/services/apiClient";
import * as ridesService from "@/services/ridesService";
import { formatIstDateTime, formatPaiseToInr } from "@/utils/format";

export function DriverRideCoordinationSection({ eligible }: { eligible: boolean }) {
  const queryClient = useQueryClient();
  const [codeInputs, setCodeInputs] = useState<Record<string, string>>({});
  const [selectedPartyUserId, setSelectedPartyUserId] = useState<string>("");
  const [chatBody, setChatBody] = useState("");
  const [stationProgress, setStationProgress] = useState("IDN");

  const offersQ = useQuery({
    queryKey: ["driver-ride-offers"],
    queryFn: ridesService.fetchDriverRideOffers,
    enabled: eligible,
  });

  const activeRideQ = useQuery({
    queryKey: ["driver-active-ride"],
    queryFn: ridesService.fetchDriverActiveRide,
    enabled: eligible,
  });

  const activeRide = activeRideQ.data?.ride ?? null;

  const chatQ = useQuery({
    queryKey: ["driver-ride-chat", activeRide?.id, selectedPartyUserId],
    queryFn: () =>
      ridesService.fetchRideChat(
        activeRide!.id,
        selectedPartyUserId || undefined
      ),
    enabled: Boolean(activeRide),
  });

  useEffect(() => {
    const first = chatQ.data?.availablePartyThreads[0];
    if (first && !selectedPartyUserId) {
      setSelectedPartyUserId(first.passengerUserId);
    }
  }, [chatQ.data, selectedPartyUserId]);

  const invalidateRideQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ["driver-ride-offers"] });
    void queryClient.invalidateQueries({ queryKey: ["driver-active-ride"] });
    void queryClient.invalidateQueries({ queryKey: ["driver-positioning-status"] });
    void queryClient.invalidateQueries({ queryKey: ["driver-ride-chat"] });
  };

  useEffect(() => {
    const handler = () => invalidateRideQueries();
    window.addEventListener("mp:rides-socket", handler);
    return () => window.removeEventListener("mp:rides-socket", handler);
  }, []);

  const acceptOfferMut = useMutation({
    mutationFn: (offerId: string) => ridesService.acceptDriverRideOffer(offerId),
    onSuccess: invalidateRideQueries,
  });
  const declineOfferMut = useMutation({
    mutationFn: (offerId: string) =>
      ridesService.declineDriverRideOffer(offerId, "Voluntarily declined by driver."),
    onSuccess: invalidateRideQueries,
  });
  const stageMut = useMutation({
    mutationFn: (action: "en-route" | "arrive" | "boarding-start" | "start" | "complete") =>
      ridesService.transitionDriverRide(activeRide!.id, action, activeRide!.aggregateVersion),
    onSuccess: invalidateRideQueries,
  });
  const boardMut = useMutation({
    mutationFn: (payload: { participantId: string; pickupCode: string }) =>
      ridesService.verifyAndBoardParticipant(activeRide!.id, payload),
    onSuccess: invalidateRideQueries,
  });
  const noShowMut = useMutation({
    mutationFn: (participantId: string) =>
      ridesService.markParticipantNoShow(activeRide!.id, {
        participantId,
        reason: "Passenger did not appear at pickup bay.",
      }),
    onSuccess: invalidateRideQueries,
  });
  const dropOffMut = useMutation({
    mutationFn: (participantId: string) =>
      ridesService.dropOffParticipant(activeRide!.id, participantId),
    onSuccess: invalidateRideQueries,
  });
  const cancelMut = useMutation({
    mutationFn: () =>
      ridesService.cancelRide(activeRide!.id, "Driver cancelled prior to boarding."),
    onSuccess: invalidateRideQueries,
  });
  const interruptMut = useMutation({
    mutationFn: () =>
      ridesService.interruptRide(activeRide!.id, "Driver reported trip interruption."),
    onSuccess: invalidateRideQueries,
  });
  const locProgressMut = useMutation({
    mutationFn: () => ridesService.updateRideLocationProgress(activeRide!.id, stationProgress),
    onSuccess: invalidateRideQueries,
  });
  const chatSendMut = useMutation({
    mutationFn: () =>
      ridesService.sendRideChat(activeRide!.id, {
        body: chatBody.trim(),
        passengerPartyUserId: selectedPartyUserId || undefined,
        clientMessageId: `drv-${Date.now()}`,
      }),
    onSuccess: () => {
      setChatBody("");
      void queryClient.invalidateQueries({ queryKey: ["driver-ride-chat"] });
    },
  });

  if (!eligible) return null;

  const offers = offersQ.data?.offers ?? [];
  const activeErr =
    acceptOfferMut.error ||
    declineOfferMut.error ||
    stageMut.error ||
    boardMut.error ||
    noShowMut.error ||
    dropOffMut.error ||
    cancelMut.error ||
    interruptMut.error ||
    locProgressMut.error ||
    chatSendMut.error;

  return (
    <Card className="space-y-4 border-secondary/30">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Car className="h-4 w-4 text-secondary" />
          <CardTitle className="text-base">
            Phase 8 Real-Time Simulated Ride Offers &amp; Execution
          </CardTitle>
        </div>
        <Badge variant="simulated">Mode: SIMULATED (No Payouts)</Badge>
      </CardHeader>
<a className="inline-block py-3 font-bold underline" href="/driver/safety">Safety, sharing and emergency help · 112</a>

      <Alert variant="info" title="Driver Autonomy & Non-Payment Disclosure">
        Declining a simulated ride offer carries zero penalty. Displayed INR estimates represent fictional policy calculations only — no real trip revenue or payout collection occurs in Phase 8.
      </Alert>

      {activeErr && (
        <Alert variant="error" title="Ride Action Notice">
          {(activeErr as ApiClientError).message}
        </Alert>
      )}

      {/* Pending Driver Offers */}
      {offers.length > 0 && !activeRide && (
        <div className="space-y-3">
          <p className="text-xs font-semibold">Pending Targeted Ride Offers ({offers.length})</p>
          {offers.map((off) => (
            <div
              key={off.id}
              className="rounded-xl border border-warning/40 bg-background p-3.5 text-xs space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="warning">Pending Offer</Badge>
                  <strong>{off.offerCode}</strong>
                  <span>
                    {off.pickupStationCode}/{off.pickupZoneCode} · {off.requiredSeats} seat(s) ({off.requestType})
                  </span>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={acceptOfferMut.isPending}
                    onClick={() => acceptOfferMut.mutate(off.id)}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Accept Offer
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={declineOfferMut.isPending}
                    onClick={() => declineOfferMut.mutate(off.id)}
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Decline
                  </Button>
                </div>
              </div>
              <p className="text-muted">
                {off.routingProvenance === "station_pickup_only"
                  ? "Ask the passenger for their destination at pickup."
                  : <>Est. Total Quote: <strong>{formatPaiseToInr(off.estimatedTotalFarePaise)}</strong> ({off.routingProvenance})</>} · Straight-line distance:{" "}
                {off.straightLineDistanceMeters ?? "N/A"} m · Expires {formatIstDateTime(off.expiresAtUtc)}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Active Assigned Ride Execution */}
      {activeRide ? (
        <div className="space-y-4 rounded-xl border border-primary/40 bg-background p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="warning">
                Active: {activeRide.status} (v{activeRide.aggregateVersion})
              </Badge>
              <strong className="text-sm">{activeRide.rideCode}</strong>
              <Badge variant="simulated">{activeRide.rideType}</Badge>
            </div>
            <div className="flex flex-wrap gap-2">
              {activeRide.status === "assigned" && (
                <Button
                  type="button"
                  size="sm"
                  disabled={stageMut.isPending}
                  onClick={() => stageMut.mutate("en-route")}
                >
                  Mark En Route
                </Button>
              )}
              {(activeRide.status === "assigned" ||
                activeRide.status === "driver_en_route") && (
                <Button
                  type="button"
                  size="sm"
                  disabled={stageMut.isPending}
                  onClick={() => stageMut.mutate("arrive")}
                >
                  Mark Arrived
                </Button>
              )}
              {activeRide.status === "boarding" &&
                !activeRide.participants.some((p) => p.status === "expected") &&
                activeRide.participants.some((p) => p.status === "boarded") && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={stageMut.isPending}
                    onClick={() => stageMut.mutate("start")}
                  >
                    Start Trip
                  </Button>
                )}
              {activeRide.status === "in_progress" &&
                !activeRide.participants.some(
                  (p) => p.status === "expected" || p.status === "boarded"
                ) && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={stageMut.isPending}
                    onClick={() => stageMut.mutate("complete")}
                  >
                    Complete Ride
                  </Button>
                )}
              {!activeRide.participants.some((p) => p.status === "boarded") && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={cancelMut.isPending}
                  onClick={() => cancelMut.mutate()}
                >
                  Cancel Ride
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={interruptMut.isPending}
                onClick={() => interruptMut.mutate()}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                Interrupt
              </Button>
            </div>
          </div>

          {/* Coarse Station Progress Update */}
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor="drv-ride-prog" className="block font-medium mb-1">
                Update Coarse Station Progress
              </label>
              <Select
                id="drv-ride-prog"
                value={stationProgress}
                onChange={(e) => setStationProgress(e.target.value)}
              >
                <option value="IDN">Indiranagar (IDN)</option>
                <option value="KRAM">Krishnarajapura (KRAM)</option>
                <option value="DKIA">Hoodi (DKIA)</option>
                <option value="ITPL">Pattandur Agrahara (ITPL)</option>
                <option value="WHTM">Whitefield (WHTM)</option>
              </Select>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={locProgressMut.isPending}
              onClick={() => locProgressMut.mutate()}
            >
              Update Progress
            </Button>
          </div>

          {/* Per-Party Boarding Verification & Ordered Drop-Offs */}
          <div className="space-y-2">
            <p className="font-semibold">Passenger Parties ({activeRide.participants.length})</p>
            {activeRide.participants.map((part) => (
              <div
                key={part.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface p-2.5"
              >
                <div>
                  <strong>{part.passengerLabel}</strong> · {part.partySize} seat(s) →{" "}
                  {part.coarseDestinationLabel} (Stop #{part.dropoffStopIndex}){" "}
                  <Badge>{part.status}</Badge>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(activeRide.status === "driver_arrived" ||
                    activeRide.status === "boarding") &&
                    part.status === "expected" && (
                      <>
                        <Input
                          aria-label={`Boarding code for ${part.passengerLabel}`}
                          placeholder="6-digit code"
                          maxLength={6}
                          value={codeInputs[part.id] ?? ""}
                          onChange={(e) =>
                            setCodeInputs((prev) => ({
                              ...prev,
                              [part.id]: e.target.value,
                            }))
                          }
                          className="w-28"
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={
                            (codeInputs[part.id] ?? "").length !== 6 || boardMut.isPending
                          }
                          onClick={() =>
                            boardMut.mutate({
                              participantId: part.id,
                              pickupCode: codeInputs[part.id] ?? "",
                            })
                          }
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Verify &amp; Board
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={noShowMut.isPending}
                          onClick={() => noShowMut.mutate(part.id)}
                        >
                          No-Show
                        </Button>
                      </>
                    )}
                  {activeRide.status === "in_progress" && part.status === "boarded" && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={dropOffMut.isPending}
                      onClick={() => dropOffMut.mutate(part.id)}
                    >
                      Drop Off Stop #{part.dropoffStopIndex}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Private Driver-to-Party Chat */}
          <div className="space-y-2 rounded-lg border border-border bg-surface p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5 text-secondary" />
                Private Driver-to-Party Chat
              </p>
              {(chatQ.data?.availablePartyThreads.length ?? 0) > 1 && (
                <Select
                  aria-label="Select passenger party chat thread"
                  value={selectedPartyUserId}
                  onChange={(e) => setSelectedPartyUserId(e.target.value)}
                >
                  {chatQ.data?.availablePartyThreads.map((th) => (
                    <option key={th.passengerUserId} value={th.passengerUserId}>
                      {th.label}
                    </option>
                  ))}
                </Select>
              )}
            </div>
            <div className="max-h-32 overflow-y-auto space-y-1">
              {(chatQ.data?.messages ?? []).map((m) => (
                <div
                  key={m.id}
                  className={`rounded px-2 py-1 ${
                    m.senderIsSelf ? "bg-secondary/15 ml-6" : "bg-background mr-6"
                  }`}
                >
                  <strong>{m.senderIsSelf ? "You" : "Passenger"}:</strong> {m.body}
                </div>
              ))}
            </div>
            {chatQ.data?.thread?.status === "open" && (
              <div className="flex gap-2">
                <Input
                  aria-label="Driver message to selected passenger party"
                  placeholder="Send arrival note to selected party..."
                  value={chatBody}
                  onChange={(e) => setChatBody(e.target.value)}
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={!chatBody.trim() || chatSendMut.isPending}
                  onClick={() => chatSendMut.mutate()}
                >
                  <Send className="h-3.5 w-3.5" />
                  Send
                </Button>
              </div>
            )}
          </div>
        </div>
      ) : (
        offers.length === 0 && (
          <p className="text-xs text-muted">
            No pending ride offers or active assigned ride right now. Remain online with consented location to receive eligible simulated requests.
          </p>
        )
      )}
    </Card>
  );
}
