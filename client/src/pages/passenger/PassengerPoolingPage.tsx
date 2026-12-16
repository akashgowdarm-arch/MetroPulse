import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2,
  Compass,
  IndianRupee,
  RefreshCw,
  Route,
  Users,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Alert } from "@/components/ui/Alert";
import { CorridorDisruptionBanner } from "@/components/disruptions/CorridorDisruptionBanner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import {
  PassengerActiveRidePanel,
  PassengerIndividualRequestTab,
} from "@/features/rides/PassengerActiveRidePanel";
import type { ApiClientError } from "@/services/apiClient";
import * as metroService from "@/services/metroService";
import * as poolingService from "@/services/poolingService";
import * as ridesService from "@/services/ridesService";
import { formatIstDateTime, formatPaiseToInr } from "@/utils/format";

const DESTINATION_PRESETS = [
  {
    id: "itpl_cluster",
    label: "ITPL Main Road Cluster (Whitefield)",
    lat: 12.9866,
    lng: 77.7367,
  },
  {
    id: "hoodi_industrial",
    label: "Hoodi Circle Industrial Cluster",
    lat: 12.9912,
    lng: 77.7165,
  },
  {
    id: "bagmane_cluster",
    label: "CV Raman Nagar / Bagmane Area",
    lat: 12.9806,
    lng: 77.6612,
  },
  {
    id: "brookefield_cluster",
    label: "Brookefield / Kundalahalli Gate",
    lat: 12.9669,
    lng: 77.7185,
  },
] as const;

const createIntentFormSchema = z.object({
  pickupStationCode: z.string().min(2),
  pickupZoneCode: z.string().min(2),
  presetId: z.string().min(1),
  destinationDisplayArea: z.string().trim().min(2).max(120),
  destinationLat: z.coerce.number().min(12.75).max(13.2),
  destinationLng: z.coerce.number().min(77.35).max(77.9),
  partySize: z.coerce.number().int().min(1).max(3),
  departureOffsetMinutes: z.coerce.number().int().min(2).max(120),
  departureFlexMinutes: z.coerce.number().int().min(5).max(30),
  maxExtraDetourMinutes: z.coerce.number().int().min(0).max(30),
  maxExtraDetourMeters: z.coerce.number().int().min(0).max(6000),
  sharingOptIn: z.boolean(),
});

type CreateIntentFormValues = z.infer<typeof createIntentFormSchema>;

export function PassengerPoolingPage() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<"pooling" | "individual" | "active_ride">("individual");
  const [selectedStation, setSelectedStation] = useState("IDN");
  const [lastNoMatch, setLastNoMatch] = useState<{
    reasons: string[];
    message: string;
  } | null>(null);

  const policyQ = useQuery({
    queryKey: ["pooling-active-policy"],
    queryFn: poolingService.fetchActivePoolingPolicy,
  });

  const stationsQ = useQuery({
    queryKey: ["pooling-stations"],
    queryFn: () => metroService.fetchMetroStations({ limit: 50 }),
  });

  const zonesQ = useQuery({
    queryKey: ["pooling-station-zones", selectedStation],
    queryFn: () => metroService.fetchStationPickupZones(selectedStation, true),
    enabled: Boolean(selectedStation),
  });

  const intentsQ = useQuery({
    queryKey: ["my-pooling-intents"],
    queryFn: poolingService.fetchMyPoolingIntents,
  });

  const proposalsQ = useQuery({
    queryKey: ["my-pooling-proposals"],
    queryFn: poolingService.fetchMyPoolingProposals,
  });

  const form = useForm<z.input<typeof createIntentFormSchema>, unknown, CreateIntentFormValues>({
    resolver: zodResolver(createIntentFormSchema),
    defaultValues: {
      pickupStationCode: "IDN",
      pickupZoneCode: "IDN-PZ1",
      presetId: DESTINATION_PRESETS[0].id,
      destinationDisplayArea: DESTINATION_PRESETS[0].label,
      destinationLat: DESTINATION_PRESETS[0].lat,
      destinationLng: DESTINATION_PRESETS[0].lng,
      partySize: 1,
      departureOffsetMinutes: 10,
      departureFlexMinutes: 15,
      maxExtraDetourMinutes: 10,
      maxExtraDetourMeters: 2500,
      sharingOptIn: true,
    },
  });

  const zones = zonesQ.data?.pickupZones ?? [];
  useEffect(() => {
    if (zones.length > 0) {
      form.setValue("pickupZoneCode", zones[0].zoneCode);
    }
  }, [zones, form]);

  useEffect(() => {
    const onSocket = () => {
      void queryClient.invalidateQueries({ queryKey: ["my-pooling-intents"] });
      void queryClient.invalidateQueries({ queryKey: ["my-pooling-proposals"] });
    };
    window.addEventListener("mp:pooling-socket", onSocket);
    return () => window.removeEventListener("mp:pooling-socket", onSocket);
  }, [queryClient]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["my-pooling-intents"] });
    void queryClient.invalidateQueries({ queryKey: ["my-pooling-proposals"] });
  };

  const createMutation = useMutation({
    mutationFn: (values: CreateIntentFormValues) =>
      poolingService.createPoolingIntent({
        pickupStationCode: values.pickupStationCode,
        pickupZoneCode: values.pickupZoneCode,
        destinationLat: values.destinationLat,
        destinationLng: values.destinationLng,
        destinationDisplayArea: values.destinationDisplayArea,
        partySize: values.partySize,
        requestedDepartureUtc: new Date(
          Date.now() + values.departureOffsetMinutes * 60_000
        ).toISOString(),
        departureFlexMinutes: values.departureFlexMinutes,
        maxExtraDetourMinutes: values.maxExtraDetourMinutes,
        maxExtraDetourMeters: values.maxExtraDetourMeters,
        sharingOptIn: values.sharingOptIn,
      }),
    onSuccess: () => {
      setLastNoMatch(null);
      invalidateAll();
    },
  });

  const matchMutation = useMutation({
    mutationFn: (intentId: string) => poolingService.generatePoolingMatches(intentId),
    onSuccess: (res) => {
      if (!res.matched) {
        setLastNoMatch({
          reasons: res.noMatchReasons,
          message:
            res.disclosure ||
            "No compatible co-rider intent matched within your detour and time window.",
        });
      } else {
        setLastNoMatch(null);
      }
      invalidateAll();
    },
  });

  const cancelIntentMutation = useMutation({
    mutationFn: (intentId: string) => poolingService.cancelPoolingIntent(intentId),
    onSuccess: invalidateAll,
  });

  const acceptMutation = useMutation({
    mutationFn: ({
      proposalId,
      quoteVersion,
    }: {
      proposalId: string;
      quoteVersion: number;
    }) =>
      poolingService.acceptPoolingProposal(proposalId, {
        quoteVersion,
        idempotencyKey: `accept-${proposalId}-v${quoteVersion}`,
      }),
    onSuccess: invalidateAll,
  });

  const declineMutation = useMutation({
    mutationFn: (proposalId: string) =>
      poolingService.declinePoolingProposal(proposalId, "Passenger declined proposal"),
    onSuccess: invalidateAll,
  });

  const cancelProposalMutation = useMutation({
    mutationFn: (proposalId: string) =>
      poolingService.cancelPoolingProposal(proposalId, "Passenger cancelled plan"),
    onSuccess: invalidateAll,
  });

  const convertToRideMutation = useMutation({
    mutationFn: ({
      proposalId,
      quoteVersion,
    }: {
      proposalId: string;
      quoteVersion: number;
    }) =>
      ridesService.convertPoolingProposalToRideRequest({
        proposalId,
        quoteVersion,
        confirmDispatchNow: true,
        idempotencyKey: `handoff-${proposalId}-v${quoteVersion}`,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["my-ride-requests"] });
      void queryClient.invalidateQueries({ queryKey: ["my-rides"] });
      setActiveTab("active_ride");
    },
  });

  const activeError =
    createMutation.error ||
    matchMutation.error ||
    cancelIntentMutation.error ||
    acceptMutation.error ||
    declineMutation.error ||
    cancelProposalMutation.error ||
    convertToRideMutation.error;

  const gate = policyQ.data?.gate ?? intentsQ.data?.gate;
  const farePolicy = policyQ.data?.farePolicy;
  const stations = stationsQ.data?.stations ?? [];
  const intents = intentsQ.data?.intents ?? [];
  const proposals = proposalsQ.data?.proposals ?? [];

  return (
    <div className="space-y-6">
      {/* Header & Mode Banner */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Compass className="h-5 w-5 text-primary" />
            <h1 className="text-2xl font-bold">
              {activeTab === "pooling" ? "Shared Last-Mile Micro-Pooling & Fare Estimator" : "Metro station rides"}
            </h1>
            <Badge variant={gate?.effectiveMode === "REAL" ? "success" : "simulated"}>
              Mode: {gate?.effectiveMode ?? "SIMULATED"}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted">
            {activeTab === "pooling"
              ? "Consent-based planning workspace: compare solo vs shared INR paise estimates, verify detour limits, and confirm explicit co-rider terms."
              : "Request a pickup at your station or check your ride status."}
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={invalidateAll}>
          <RefreshCw className="h-4 w-4" />
          Refresh Plans
        </Button>
      </div>

      {/* Phase 7 Planning + Phase 8 Dispatch Workspace Tabs */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Passenger ride planning views">
        <Button
          type="button"
          size="sm"
          role="tab"
          aria-selected={activeTab === "individual"}
          variant={activeTab === "individual" ? "primary" : "outline"}
          onClick={() => setActiveTab("individual")}
        >
          Station Pickup
        </Button>
        <Button
          type="button"
          size="sm"
          role="tab"
          aria-selected={activeTab === "pooling"}
          variant={activeTab === "pooling" ? "primary" : "outline"}
          onClick={() => setActiveTab("pooling")}
        >
          Shared Pooling (Phase 7)
        </Button>
        <Button
          type="button"
          size="sm"
          role="tab"
          aria-selected={activeTab === "active_ride"}
          variant={activeTab === "active_ride" ? "primary" : "outline"}
          onClick={() => setActiveTab("active_ride")}
        >
          Active Ride &amp; Chat (Phase 8)
        </Button>
      </div>

      <CorridorDisruptionBanner stationCode={selectedStation} compact />

      {activeTab === "individual" && (
        <PassengerIndividualRequestTab
          onConvertedOrConfirmed={() => setActiveTab("active_ride")}
        />
      )}

      {activeTab === "active_ride" && <PassengerActiveRidePanel />}

      {activeTab === "pooling" && (intentsQ.isLoading || proposalsQ.isLoading ? (
        <div className="space-y-4"><Skeleton className="h-24 w-full" /><Skeleton className="h-56 w-full" /></div>
      ) : intentsQ.isError || proposalsQ.isError ? (
        <ErrorState
          message={((intentsQ.error ?? proposalsQ.error) as ApiClientError)?.message ?? "Unable to load pooling planner."}
          onRetry={() => { void intentsQ.refetch(); void proposalsQ.refetch(); }}
        />
      ) : (
        <>

      <Alert
        variant="warning"
        title="Simulated Planning Only — No Live Driver Dispatch or Payment"
      >
        <p>
          Matches and quotes currently use{" "}
          <strong>fictional simulation tariffs</strong> and{" "}
          <strong>synthetic corridor circuity routing</strong> (not live road navigation or regulated Karnataka auto rates). Accepting a proposal creates a planning commitment for Phase 8 handoff only — no driver is dispatched and no payment is collected.
        </p>
      </Alert>

      {activeError && (
        <Alert variant="error" title="Request Notice">
          {(activeError as ApiClientError).message}
        </Alert>
      )}

      {lastNoMatch && (
        <Alert variant="info" title="No Compatible Match Found">
          <p>{lastNoMatch.message}</p>
          {lastNoMatch.reasons.length > 0 && (
            <p className="mt-1 text-[11px] font-mono">
              Reasons: {lastNoMatch.reasons.join(", ")}
            </p>
          )}
        </Alert>
      )}

      {/* Create Pooling Planning Intent Form */}
      <Card className="space-y-4">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Route className="h-4 w-4 text-primary" />
            <CardTitle className="text-base">Plan Last-Mile Journey</CardTitle>
          </div>
          {farePolicy && (
            <Badge variant="simulated">
              Tariff {farePolicy.versionTag} · {farePolicy.attributionMethod}
            </Badge>
          )}
        </CardHeader>

        <form
          onSubmit={form.handleSubmit((values) => createMutation.mutate(values))}
          className="space-y-4"
          noValidate
        >
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            <div>
              <label htmlFor="pool-station" className="block font-medium">
                Pickup Metro Station
              </label>
              <Select
                id="pool-station"
                value={selectedStation}
                onChange={(e) => {
                  const code = e.target.value;
                  setSelectedStation(code);
                  form.setValue("pickupStationCode", code);
                }}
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
              <label htmlFor="pool-zone" className="block font-medium">
                Pickup Zone (Candidate / Verified)
              </label>
              <Select
                id="pool-zone"
                {...form.register("pickupZoneCode")}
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
              <label htmlFor="pool-dest-preset" className="block font-medium">
                Destination Cluster / Landmark
              </label>
              <Select
                id="pool-dest-preset"
                value={form.watch("presetId")}
                onChange={(e) => {
                  const preset = DESTINATION_PRESETS.find((p) => p.id === e.target.value);
                  if (preset) {
                    form.setValue("presetId", preset.id);
                    form.setValue("destinationDisplayArea", preset.label);
                    form.setValue("destinationLat", preset.lat);
                    form.setValue("destinationLng", preset.lng);
                  }
                }}
                className="mt-1"
              >
                {DESTINATION_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
              <p className="mt-1 text-[11px] text-muted">
                Coarse landmark label only — avoid residential home addresses.
              </p>
            </div>

            <div>
              <label htmlFor="pool-party-size" className="block font-medium">
                Party Size (Seats Needed)
              </label>
              <Select
                id="pool-party-size"
                {...form.register("partySize")}
                className="mt-1"
              >
                <option value={1}>1 passenger</option>
                <option value={2}>2 passengers</option>
                <option value={3}>3 passengers (solo vehicle capacity)</option>
              </Select>
            </div>

            <div>
              <label htmlFor="pool-dep-offset" className="block font-medium">
                Departure Window (Minutes From Now)
              </label>
              <Input
                id="pool-dep-offset"
                type="number"
                min={2}
                max={120}
                {...form.register("departureOffsetMinutes")}
                className="mt-1"
              />
            </div>

            <div>
              <label htmlFor="pool-detour-min" className="block font-medium">
                Max Extra Detour (Minutes)
              </label>
              <Input
                id="pool-detour-min"
                type="number"
                min={0}
                max={30}
                {...form.register("maxExtraDetourMinutes")}
                className="mt-1"
              />
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-background p-3 text-xs">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-primary"
              checked={form.watch("sharingOptIn")}
              onChange={(e) => form.setValue("sharingOptIn", e.target.checked)}
            />
            <span>
              <strong>Explicit Micro-Pooling Opt-In:</strong> Allow MetroPulse to evaluate compatible shared rides from the same metro pickup bay respecting my party size and max detour limits. Unchecking saves a solo estimate comparison only.
            </span>
          </label>

          <Button type="submit" disabled={createMutation.isPending}>
            {createMutation.isPending ? "Saving Plan..." : "Create Planning Intent"}
          </Button>
        </form>
      </Card>

      {/* Active Proposals & Consent Workflow */}
      <Card className="space-y-4">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            <CardTitle className="text-base">
              Shared Journey Proposals &amp; Quote Consent ({proposals.length})
            </CardTitle>
          </div>
          <span className="text-[11px] text-muted">
            Private peer identities and exact pins remain hidden.
          </span>
        </CardHeader>

        {proposals.length === 0 ? (
          <EmptyState
            title="No shared proposals yet"
            description="Create a sharing-opted intent above and click Find Shared Match when another compatible commuter plan is open at the same bay."
          />
        ) : (
          <div className="space-y-4">
            {proposals.map((prop) => {
              const self = prop.selfQuote;
              return (
                <div
                  key={prop.id}
                  className="rounded-xl border border-border bg-background p-4 text-xs space-y-3"
                >
                  <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={
                            prop.state === "ready_for_phase8_handoff"
                              ? "success"
                              : prop.state === "pending_consent"
                                ? "primary"
                                : "warning"
                          }
                        >
                          {prop.state === "ready_for_phase8_handoff"
                            ? "Planning Group Ready (Phase 8 Handoff)"
                            : prop.state}
                        </Badge>
                        <span className="font-mono font-bold">
                          {prop.proposalCode} (Quote v{prop.quoteVersion})
                        </span>
                        <Badge variant="simulated">{prop.dataMode}</Badge>
                        {prop.isSimulatedZoneFallback && (
                          <Badge variant="warning">
                            Zone: {prop.pickupZoneReviewStatus}
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-muted">
                        Station {prop.pickupStationCode} ({prop.pickupZoneCode}) · Score{" "}
                        {prop.compatibilityScore}/100 · Occupancy{" "}
                        {prop.requiredSeats}/{prop.assumedVehicleCapacity} seats · Consent{" "}
                        {prop.acceptedCount}/{prop.participantCount} accepted · Deadline{" "}
                        {formatIstDateTime(prop.consentDeadlineUtc)}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {prop.state === "pending_consent" &&
                        self?.consentStatus === "pending" && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              disabled={acceptMutation.isPending}
                              onClick={() =>
                                acceptMutation.mutate({
                                  proposalId: prop.id,
                                  quoteVersion: prop.quoteVersion,
                                })
                              }
                            >
                              <CheckCircle2 className="h-4 w-4" />
                              Accept Shared Plan
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={declineMutation.isPending}
                              onClick={() => declineMutation.mutate(prop.id)}
                            >
                              <XCircle className="h-4 w-4" />
                              Decline
                            </Button>
                          </>
                        )}
                      {prop.state === "ready_for_phase8_handoff" && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={convertToRideMutation.isPending}
                          onClick={() =>
                            convertToRideMutation.mutate({
                              proposalId: prop.id,
                              quoteVersion: prop.quoteVersion,
                            })
                          }
                        >
                          Convert to Dispatch Handoff
                        </Button>
                      )}
                      {prop.active && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={cancelProposalMutation.isPending}
                          onClick={() => cancelProposalMutation.mutate(prop.id)}
                        >
                          Cancel Plan
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Solo vs Shared Transparent Fare Breakdown */}
                  {self && (
                    <div className="grid gap-2 sm:grid-cols-4 rounded-lg border border-border bg-surface p-3">
                      <div>
                        <p className="text-[11px] text-muted">Your Solo Est. (Fictional)</p>
                        <p className="mt-0.5 text-sm font-semibold">
                          {self.soloEstimatedPaise !== null
                            ? formatPaiseToInr(self.soloEstimatedPaise)
                            : "Unavailable"}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-muted">
                          Your Shared Est. ({self.partySize} seat{self.partySize > 1 ? "s" : ""})
                        </p>
                        <p className="mt-0.5 text-sm font-bold text-primary">
                          {self.sharedEstimatedPaise !== null
                            ? formatPaiseToInr(self.sharedEstimatedPaise)
                            : "Unavailable"}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-muted">Estimated Savings vs Solo</p>
                        <p className="mt-0.5 text-sm font-semibold">
                          {self.savingsAvailable && self.estimatedSavingsPaise !== null
                            ? `${formatPaiseToInr(self.estimatedSavingsPaise)} saved`
                            : "No savings over solo"}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-muted">Group Total / Detour</p>
                        <p className="mt-0.5 text-sm font-semibold">
                          {formatPaiseToInr(prop.fareSummary.totalGroupPaise)} · +
                          {self.additionalDurationMinutes} min (+
                          {self.additionalDistanceMeters} m)
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Sanitized Ordered Stops */}
                  <div className="space-y-1 text-[11px]">
                    <p className="font-semibold">
                      Sanitized Route Order ({prop.routeSummary.routingProvenance} ·{" "}
                      {prop.routeSummary.routingProviderId}):
                    </p>
                    <p className="text-muted">{prop.routeSummary.routingDisclaimer}</p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {prop.routeSummary.stops.map((st) => (
                        <Badge key={st.stopIndex} variant="default">
                          #{st.stopIndex + 1} {st.action === "pickup" ? "Pickup" : "Drop"}:{" "}
                          {st.displayLabel} ({st.onboardSeatsAfter} onboard)
                        </Badge>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* My Pooling Intents List */}
      <Card className="space-y-3">
        <CardHeader className="flex items-center gap-2">
          <IndianRupee className="h-4 w-4 text-primary" />
          <CardTitle className="text-base">
            My Pooling Plans &amp; Solo Comparisons ({intents.length})
          </CardTitle>
        </CardHeader>

        {intents.length === 0 ? (
          <p className="text-xs text-muted">
            No pooling planning intents created yet.
          </p>
        ) : (
          <div className="space-y-2.5 text-xs">
            {intents.map((intent) => (
              <div
                key={intent._id}
                className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-background p-3 sm:flex-row sm:items-center"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={
                        intent.state === "committed"
                          ? "success"
                          : intent.state === "proposed"
                            ? "primary"
                            : intent.active
                              ? "default"
                              : "warning"
                      }
                    >
                      {intent.state}
                    </Badge>
                    <span className="font-semibold">
                      {intent.pickupStationCode} ({intent.pickupZoneCode}) →{" "}
                      {intent.destinationDisplayArea}
                    </span>
                    <Badge variant="simulated">{intent.dataMode}</Badge>
                  </div>
                  <p className="mt-1 text-[11px] text-muted">
                    Party: {intent.partySize} seat(s) · Sharing Opt-In:{" "}
                    {intent.sharingOptIn ? "Yes" : "No (Solo Only)"} · Solo Baseline:{" "}
                    {intent.soloBaselineEstimate.totalPaise !== null
                      ? `${formatPaiseToInr(intent.soloBaselineEstimate.totalPaise)} (${
                          intent.soloBaselineEstimate.durationMinutes
                        } min)`
                      : "Unavailable"}{" "}
                    · Departs {formatIstDateTime(intent.requestedDepartureUtc)}
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  {intent.active &&
                    intent.sharingOptIn &&
                    intent.state === "open" && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={matchMutation.isPending}
                        onClick={() => matchMutation.mutate(intent._id)}
                      >
                        Find Shared Match
                      </Button>
                    )}
                  {intent.active && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={cancelIntentMutation.isPending}
                      onClick={() => cancelIntentMutation.mutate(intent._id)}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
        </>
      ))}
    </div>
  );
}
