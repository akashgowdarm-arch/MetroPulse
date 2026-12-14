import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Copy,
  List,
  Pause,
  Play,
  Plus,
  RefreshCw,
  SkipForward,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Alert } from "@/components/ui/Alert";
import { CorridorDisruptionBanner } from "@/components/disruptions/CorridorDisruptionBanner";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { ConfirmDialog } from "@/components/ui/Modal";
import { EmptyState, Skeleton } from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import { getTranslator } from "@/i18n/translations";
import type { ApiClientError } from "@/services/apiClient";
import * as commutesService from "@/services/commutesService";
import * as metroService from "@/services/metroService";
import type {
  CommuteDirection,
  CommuteLegLabel,
  CommuteOccurrenceDTO,
  CommuteRidePreference,
  ScheduledCommuteDTO,
} from "@/types/commutes";
import { formatIstDateTime, formatPaiseToInr } from "@/utils/format";

const WEEKDAY_LABELS = [
  { day: 1, short: "Mon" },
  { day: 2, short: "Tue" },
  { day: 3, short: "Wed" },
  { day: 4, short: "Thu" },
  { day: 5, short: "Fri" },
  { day: 6, short: "Sat" },
  { day: 0, short: "Sun" },
];

const DEST_PRESETS = [
  { id: "bagmane", label: "Bagmane Tech Park Gate", lat: 12.9806, lng: 77.6612 },
  { id: "itpl", label: "ITPL Main Road Cluster (Whitefield)", lat: 12.9866, lng: 77.7367 },
  { id: "hoodi", label: "Hoodi Circle Industrial Cluster", lat: 12.9912, lng: 77.7165 },
  { id: "brookefield", label: "Brookefield / Kundalahalli Gate", lat: 12.9669, lng: 77.7185 },
] as const;

function todayIstYyyyMmDd(): string {
  const istMs = Date.now() + 330 * 60_000;
  const d = new Date(istMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function addDaysLocal(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

function occurrenceStatusBadge(status: CommuteOccurrenceDTO["status"]) {
  switch (status) {
    case "fulfilled":
      return "success" as const;
    case "handed_off":
    case "consented":
      return "primary" as const;
    case "review_available":
      return "simulated" as const;
    case "blocked":
    case "expired":
      return "warning" as const;
    case "skipped":
    case "cancelled":
      return "default" as const;
    default:
      return "default" as const;
  }
}

export function PassengerCommutesPage() {
  const { user } = useAuth();
  const t = getTranslator(user?.preferredLanguage);
  const queryClient = useQueryClient();

  const initialStart = useMemo(() => todayIstYyyyMmDd(), []);
  const [viewMode, setViewMode] = useState<"list" | "calendar">("list");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<ScheduledCommuteDTO | null>(null);

  // Create template form state
  const [nickname, setNickname] = useState("Morning Metro Egress");
  const [legLabel, setLegLabel] = useState<CommuteLegLabel>("morning");
  const [direction, setDirection] = useState<CommuteDirection>("station_to_destination");
  const [stationCode, setStationCode] = useState("KRAM");
  const [pickupZoneCode, setPickupZoneCode] = useState("");
  const [presetId, setPresetId] = useState<string>("bagmane");
  const [destinationDisplayArea, setDestinationDisplayArea] = useState<string>(DEST_PRESETS[0].label);
  const [destinationLat, setDestinationLat] = useState<number>(DEST_PRESETS[0].lat);
  const [destinationLng, setDestinationLng] = useState<number>(DEST_PRESETS[0].lng);
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [localTimeHHMM, setLocalTimeHHMM] = useState("09:00");
  const [startDateLocal, setStartDateLocal] = useState(initialStart);
  const [endDateLocal, setEndDateLocal] = useState(() => addDaysLocal(initialStart, 29));
  const [flexMinutes, setFlexMinutes] = useState("10");
  const [partySize, setPartySize] = useState("1");
  const [ridePreference, setRidePreference] = useState<CommuteRidePreference>("either");
  const [maxDetourMin] = useState("10");
  const [maxFareInr, setMaxFareInr] = useState("");
  const [remindersEnabled, setRemindersEnabled] = useState(true);
  const [planningConsent, setPlanningConsent] = useState(true);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [overrideTarget, setOverrideTarget] = useState<CommuteOccurrenceDTO | null>(null);
  const [overrideTime, setOverrideTime] = useState("09:30");

  const statusQ = useQuery({
    queryKey: ["commutes-status"],
    queryFn: commutesService.fetchCommuteStatus,
  });

  const stationsQ = useQuery({
    queryKey: ["commute-stations"],
    queryFn: () => metroService.fetchMetroStations({ limit: 50 }),
  });

  const zonesQ = useQuery({
    queryKey: ["commute-zones", stationCode],
    queryFn: () => metroService.fetchStationPickupZones(stationCode, true),
    enabled: Boolean(stationCode),
  });

  const commutesQ = useQuery({
    queryKey: ["my-commutes", user?.id],
    queryFn: commutesService.fetchMyCommutes,
    enabled: Boolean(user),
  });

  const occurrencesQ = useQuery({
    queryKey: ["my-commute-occurrences", user?.id, selectedTemplateId],
    queryFn: () => commutesService.fetchUpcomingOccurrences(selectedTemplateId ?? undefined),
    enabled: Boolean(user),
  });

  const suggestionsQ = useQuery({
    queryKey: ["my-commute-suggestions", selectedTemplateId],
    queryFn: () => commutesService.fetchMatchSuggestions(selectedTemplateId!),
    enabled: Boolean(selectedTemplateId),
  });

  useEffect(() => {
    const zones = zonesQ.data?.pickupZones ?? [];
    if (zones.length > 0 && !zones.some((z) => z.zoneCode === pickupZoneCode)) {
      setPickupZoneCode(zones[0].zoneCode);
    }
  }, [zonesQ.data, pickupZoneCode]);

  useEffect(() => {
    const list = commutesQ.data?.commutes ?? [];
    if (list.length > 0 && !selectedTemplateId) {
      setSelectedTemplateId(list[0].id);
    }
  }, [commutesQ.data, selectedTemplateId]);

  useEffect(() => {
    const handler = () => {
      void queryClient.invalidateQueries({ queryKey: ["my-commutes"] });
      void queryClient.invalidateQueries({ queryKey: ["my-commute-occurrences"] });
      void queryClient.invalidateQueries({ queryKey: ["my-commute-suggestions"] });
    };
    window.addEventListener("mp:commutes-socket", handler);
    return () => window.removeEventListener("mp:commutes-socket", handler);
  }, [queryClient]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["my-commutes"] });
    void queryClient.invalidateQueries({ queryKey: ["my-commute-occurrences"] });
    void queryClient.invalidateQueries({ queryKey: ["my-commute-suggestions"] });
  };

  const previewMutation = useMutation({
    mutationFn: () =>
      commutesService.previewCommuteDates({
        startDateLocal,
        endDateLocal,
        weekdays,
        localTimeHHMM,
        timezone: "Asia/Kolkata",
      }),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      commutesService.createScheduledCommute({
        nickname: nickname.trim(),
        legLabel,
        direction,
        timezone: "Asia/Kolkata",
        weekdays,
        localTimeHHMM,
        startDateLocal,
        endDateLocal,
        departureFlexMinutes: Number(flexMinutes),
        stationCode,
        pickupZoneCode: pickupZoneCode || "PZ-KRM-01",
        destinationLat,
        destinationLng,
        destinationDisplayArea,
        partySize: Number(partySize),
        ridePreference,
        maxExtraDetourMinutes: Number(maxDetourMin),
        maxEstimatedFarePaise: maxFareInr.trim()
          ? Math.round(Number(maxFareInr) * 100)
          : null,
        remindersEnabled,
        planningConsentGranted: planningConsent,
      }),
    onSuccess: (res) => {
      setSelectedTemplateId(res.commute.id);
      setFeedbackMsg(
        `Created template ${res.commute.commuteCode} (${res.materializedCount} dated occurrences generated inside 14-day rolling horizon).`
      );
      invalidateAll();
    },
  });

  const pauseMutation = useMutation({
    mutationFn: (id: string) => commutesService.pauseScheduledCommute(id),
    onSuccess: invalidateAll,
  });

  const resumeMutation = useMutation({
    mutationFn: (id: string) => commutesService.resumeScheduledCommute(id),
    onSuccess: invalidateAll,
  });

  const duplicateMutation = useMutation({
    mutationFn: (tpl: ScheduledCommuteDTO) =>
      commutesService.duplicateScheduledCommute(tpl.id, {
        nickname: `${tpl.nickname} · Return/Alt`,
        legLabel: tpl.legLabel === "morning" ? "evening" : "morning",
        localTimeHHMM: tpl.legLabel === "morning" ? "18:30" : "09:00",
      }),
    onSuccess: (res) => {
      setSelectedTemplateId(res.commute.id);
      invalidateAll();
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => commutesService.archiveScheduledCommute(id),
    onSuccess: (res) => {
      setArchiveTarget(null);
      setSelectedTemplateId(null);
      setFeedbackMsg(res.notice);
      invalidateAll();
    },
  });

  const reviewMutation = useMutation({
    mutationFn: (occId: string) => commutesService.reviewCommuteOccurrence(occId),
    onSuccess: invalidateAll,
  });

  const preparePoolMutation = useMutation({
    mutationFn: (occId: string) => commutesService.prepareOccurrencePool(occId),
    onSuccess: invalidateAll,
  });

  const skipMutation = useMutation({
    mutationFn: (occId: string) =>
      commutesService.skipCommuteOccurrence(occId, "Skipped via commute calendar"),
    onSuccess: invalidateAll,
  });

  const overrideMutation = useMutation({
    mutationFn: (payload: { occId: string; expectedVersion: number; localTimeHHMM: string }) =>
      commutesService.overrideCommuteOccurrence(payload.occId, {
        expectedVersion: payload.expectedVersion,
        localTimeHHMM: payload.localTimeHHMM,
        reason: "Adjusted departure time for this date",
      }),
    onSuccess: () => {
      setOverrideTarget(null);
      invalidateAll();
    },
  });

  const confirmMutation = useMutation({
    mutationFn: (occ: CommuteOccurrenceDTO) =>
      commutesService.confirmCommuteOccurrence(occ.id, {
        expectedVersion: occ.version,
        expectedQuoteHash: occ.reviewSnapshot!.quoteHash,
        choice: occ.reviewSnapshot?.sharedEstimatedPaise != null && occ.ridePreference !== "solo" ? "shared" : "solo",
        perOccurrenceConsentGranted: true,
        dispatchNow: false,
      }),
    onSuccess: (res) => {
      setFeedbackMsg(res.notice ?? "Occurrence consent recorded cleanly.");
      invalidateAll();
    },
  });

  const activeErr =
    createMutation.error ||
    pauseMutation.error ||
    resumeMutation.error ||
    archiveMutation.error ||
    reviewMutation.error ||
    preparePoolMutation.error ||
    skipMutation.error ||
    overrideMutation.error ||
    confirmMutation.error;

  const toggleDay = (d: number) => {
    setWeekdays((prev) =>
      prev.includes(d)
        ? prev.length > 1
          ? prev.filter((x) => x !== d)
          : prev
        : [...prev, d].sort((a, b) => a - b)
    );
  };

  const applyPresetLeg = (leg: CommuteLegLabel) => {
    setLegLabel(leg);
    if (leg === "morning") {
      setNickname("Morning Tech-Park Leg");
      setLocalTimeHHMM("09:00");
      setDirection("station_to_destination");
    } else if (leg === "evening") {
      setNickname("Evening Return Leg");
      setLocalTimeHHMM("18:30");
    }
  };

  const templates = commutesQ.data?.commutes ?? [];
  const occurrences = occurrencesQ.data?.occurrences ?? [];

  return (
    <div className="space-y-6">
      {/* Header & Provenance Banner */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{t.commutePlannerTitle}</h1>
          <p className="text-xs text-muted">
            Define independent morning/evening schedules, review dated quotes, and opt into each ride intentionally.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="simulated">
            {statusQ.data?.dataMode ?? "SIMULATED"} · Asia/Kolkata
          </Badge>
          <Button
            type="button"
            size="sm"
            variant={viewMode === "list" ? "primary" : "outline"}
            onClick={() => setViewMode("list")}
          >
            <List className="h-3.5 w-3.5" />
            List
          </Button>
          <Button
            type="button"
            size="sm"
            variant={viewMode === "calendar" ? "primary" : "outline"}
            onClick={() => setViewMode("calendar")}
          >
            <Calendar className="h-3.5 w-3.5" />
            Calendar
          </Button>
        </div>
      </div>

      <Alert variant="warning" title="Planning Preference Only — Never an Automatic Booking">
        {t.commuteSimulatedBanner} Each dated trip requires fresh quote review & explicit confirmation before dispatching a simulated request.
      </Alert>

      <CorridorDisruptionBanner compact />

      {activeErr && (
        <Alert variant="error" title="Schedule Action Notice">
          {(activeErr as ApiClientError).message}
        </Alert>
      )}
      {feedbackMsg && <Alert variant="success">{feedbackMsg}</Alert>}

      {/* Create Schedule Template Card */}
      <Card className="space-y-4">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-sm">Create Recurring Commute Leg</CardTitle>
            <div className="flex gap-1.5">
              {(["morning", "evening", "custom"] as const).map((leg) => (
                <Button
                  key={leg}
                  type="button"
                  size="sm"
                  variant={legLabel === leg ? "primary" : "outline"}
                  onClick={() => applyPresetLeg(leg)}
                >
                  {leg === "morning" ? "Morning Leg" : leg === "evening" ? "Evening Leg" : "Custom"}
                </Button>
              ))}
            </div>
          </div>
          <p className="text-xs text-muted">
            Round trips must be created as separate independent morning & evening templates with separate times and consent.
          </p>
        </CardHeader>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="commute-nickname" className="block text-xs font-medium">
              Template Nickname
            </label>
            <Input
              id="commute-nickname"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              className="mt-1"
            />
          </div>

          <div>
            <label htmlFor="commute-direction" className="block text-xs font-medium">
              Journey Direction
            </label>
            <Select
              id="commute-direction"
              value={direction}
              onChange={(e) => setDirection(e.target.value as CommuteDirection)}
              className="mt-1"
            >
              <option value="station_to_destination">
                Station → Destination (Dispatchable Simulated)
              </option>
              <option value="destination_to_station">
                Destination → Station (Planning-Only Feeder)
              </option>
            </Select>
          </div>

          <div>
            <label htmlFor="commute-station" className="block text-xs font-medium">
              Purple Line Station
            </label>
            <Select
              id="commute-station"
              value={stationCode}
              onChange={(e) => setStationCode(e.target.value)}
              className="mt-1"
            >
              {(stationsQ.data?.stations ?? []).map((s) => (
                <option key={s.stationCode} value={s.stationCode}>
                  {s.canonicalName} ({s.stationCode})
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label htmlFor="commute-zone" className="block text-xs font-medium">
              Candidate Pickup Zone
            </label>
            <Select
              id="commute-zone"
              value={pickupZoneCode}
              onChange={(e) => setPickupZoneCode(e.target.value)}
              className="mt-1"
            >
              {(zonesQ.data?.pickupZones ?? []).map((z) => (
                <option key={z.zoneCode} value={z.zoneCode}>
                  {z.name} ({z.zoneCode})
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label htmlFor="commute-preset" className="block text-xs font-medium">
              Coarse Landmark Destination
            </label>
            <Select
              id="commute-preset"
              value={presetId}
              onChange={(e) => {
                const p = DEST_PRESETS.find((x) => x.id === e.target.value);
                if (p) {
                  setPresetId(p.id);
                  setDestinationDisplayArea(p.label);
                  setDestinationLat(p.lat);
                  setDestinationLng(p.lng);
                }
              }}
              className="mt-1"
            >
              {DEST_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label htmlFor="commute-time" className="block text-xs font-medium">
              Local Time (IST HH:mm)
            </label>
            <Input
              id="commute-time"
              type="time"
              value={localTimeHHMM}
              onChange={(e) => setLocalTimeHHMM(e.target.value)}
              className="mt-1"
            />
          </div>

          <div>
            <label htmlFor="commute-start" className="block text-xs font-medium">
              Start Date (IST)
            </label>
            <Input
              id="commute-start"
              type="date"
              value={startDateLocal}
              onChange={(e) => setStartDateLocal(e.target.value)}
              className="mt-1"
            />
          </div>

          <div>
            <label htmlFor="commute-end" className="block text-xs font-medium">
              End Date (Max 90d)
            </label>
            <Input
              id="commute-end"
              type="date"
              value={endDateLocal}
              onChange={(e) => setEndDateLocal(e.target.value)}
              className="mt-1"
            />
          </div>

          <div>
            <label htmlFor="commute-pref" className="block text-xs font-medium">
              Ride Preference
            </label>
            <Select
              id="commute-pref"
              value={ridePreference}
              onChange={(e) => setRidePreference(e.target.value as CommuteRidePreference)}
              className="mt-1"
            >
              <option value="either">Either (Solo or Pooled)</option>
              <option value="shared">Shared Micro-Pool Preferred</option>
              <option value="solo">Solo Only</option>
            </Select>
          </div>

          <div>
            <label htmlFor="commute-party" className="block text-xs font-medium">
              Party Size
            </label>
            <Select
              id="commute-party"
              value={partySize}
              onChange={(e) => setPartySize(e.target.value)}
              className="mt-1"
            >
              <option value="1">1 seat</option>
              <option value="2">2 seats</option>
              <option value="3">3 seats</option>
            </Select>
          </div>

          <div>
            <label htmlFor="commute-flex" className="block text-xs font-medium">
              Flexibility (min)
            </label>
            <Input
              id="commute-flex"
              type="number"
              min={5}
              max={30}
              value={flexMinutes}
              onChange={(e) => setFlexMinutes(e.target.value)}
              className="mt-1"
            />
          </div>

          <div>
            <label htmlFor="commute-maxfare" className="block text-xs font-medium">
              Max Est. Fare Cap (₹, optional)
            </label>
            <Input
              id="commute-maxfare"
              type="number"
              placeholder="e.g. 90"
              value={maxFareInr}
              onChange={(e) => setMaxFareInr(e.target.value)}
              className="mt-1"
            />
          </div>
        </div>

        {direction === "destination_to_station" && (
          <Alert variant="info">
            Reverse direction (Destination → Station) is saved strictly as a{" "}
            <strong>planning-only feeder</strong> schedule because current pickup zones model station egress only.
          </Alert>
        )}

        <div className="space-y-2">
          <span className="block text-xs font-medium">Active Weekdays</span>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAY_LABELS.map((w) => {
              const selected = weekdays.includes(w.day);
              return (
                <button
                  key={w.day}
                  type="button"
                  onClick={() => toggleDay(w.day)}
                  aria-pressed={selected}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition ${
                    selected
                      ? "border-primary bg-primary text-white"
                      : "border-border bg-background text-muted hover:text-foreground"
                  }`}
                >
                  {w.short}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={remindersEnabled}
              onChange={(e) => setRemindersEnabled(e.target.checked)}
            />
            <span>Enable in-app schedule review reminders</span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={planningConsent}
              onChange={(e) => setPlanningConsent(e.target.checked)}
            />
            <span>
              I understand this creates planning templates only and never books real rides or charges money.
            </span>
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={previewMutation.isPending}
            onClick={() => previewMutation.mutate()}
          >
            Preview Eligible Dates
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!planningConsent || createMutation.isPending}
            onClick={() => createMutation.mutate()}
          >
            <Plus className="h-4 w-4" />
            {createMutation.isPending ? "Saving..." : "Save Recurring Schedule"}
          </Button>
        </div>

        {previewMutation.data && (
          <div className="rounded-lg border border-border bg-background p-3 text-xs space-y-1">
            <p className="font-semibold">
              Next Eligible Dates ({previewMutation.data.previewDates.length} inside{" "}
              {previewMutation.data.horizonDays}-day rolling window · {previewMutation.data.timezone}):
            </p>
            <div className="flex flex-wrap gap-1.5">
              {previewMutation.data.previewDates.map((d) => (
                <Badge key={d.localDate} variant="default">
                  {d.localDate} (service: {d.serviceDateIst})
                </Badge>
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Templates + Suggestions Split */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <CardHeader>
            <CardTitle className="text-sm">Your Recurring Schedule Templates</CardTitle>
          </CardHeader>
          {commutesQ.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : templates.length === 0 ? (
            <EmptyState
              title="No recurring commutes yet"
              description="Create a morning or evening schedule above to generate dated occurrences inside the 14-day window."
            />
          ) : (
            <div className="space-y-2.5 text-xs">
              {templates.map((tpl) => {
                const isSelected = selectedTemplateId === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    className={`rounded-lg border p-3 space-y-2 ${
                      isSelected ? "border-primary bg-primary/5" : "border-border bg-background"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedTemplateId(tpl.id)}
                        className="text-left font-semibold hover:underline"
                      >
                        {tpl.nickname} · {tpl.commuteCode} (v{tpl.templateVersion})
                      </button>
                      <div className="flex gap-1">
                        <Badge variant={tpl.status === "active" ? "success" : "warning"}>
                          {tpl.status}
                        </Badge>
                        {!tpl.dispatchSupported && <Badge variant="default">Planning-Only</Badge>}
                      </div>
                    </div>
                    <p className="text-[11px] text-muted">
                      {tpl.stationCode} ({tpl.pickupZoneCode}) → {tpl.destinationDisplayArea} ·{" "}
                      {tpl.localTimeHHMM} IST · {tpl.ridePreference} · {tpl.partySize} seat(s)
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {tpl.status === "active" ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => pauseMutation.mutate(tpl.id)}
                        >
                          <Pause className="h-3 w-3" /> Pause
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => resumeMutation.mutate(tpl.id)}
                        >
                          <Play className="h-3 w-3" /> Resume
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => duplicateMutation.mutate(tpl)}
                      >
                        <Copy className="h-3 w-3" /> Duplicate Leg
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setArchiveTarget(tpl)}
                      >
                        <Trash2 className="h-3 w-3" /> Archive
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              <CardTitle className="text-sm">Compatible Multi-Date Suggestions</CardTitle>
            </div>
            <p className="text-xs text-muted">
              Privacy-safe overlap counts across upcoming dates. Zero peer locations exposed; never auto-books.
            </p>
          </CardHeader>
          {!selectedTemplateId ? (
            <p className="text-xs text-muted">Select a template to inspect corridor overlap.</p>
          ) : suggestionsQ.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : (suggestionsQ.data?.suggestions.length ?? 0) === 0 ? (
            <div className="rounded border border-border p-3 text-xs text-muted">
              No overlapping multi-date matches yet (
              {suggestionsQ.data?.noMatchReasons.join(", ") || "pending matching peers"}).
            </div>
          ) : (
            <div className="space-y-2 text-xs">
              {suggestionsQ.data!.suggestions.map((sug) => (
                <div
                  key={sug.suggestionKey}
                  className="rounded-lg border border-border bg-background p-3 space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <strong>
                      {sug.stationCode} ({sug.pickupZoneCode}) · {sug.localTimeWindow}
                    </strong>
                    <Badge variant="success">
                      {sug.compatibleDatesCount} compatible date(s)
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted">
                    Coarse overlap: {sug.coarsePeerCorridorSummary} · Score{" "}
                    {sug.compatibilityScore} · Shared est.{" "}
                    {sug.estimatedSharedPaisePerSeat != null
                      ? formatPaiseToInr(sug.estimatedSharedPaisePerSeat)
                      : "N/A"}{" "}
                    vs Solo{" "}
                    {sug.soloComparablePaise != null
                      ? formatPaiseToInr(sug.soloComparablePaise)
                      : "N/A"}
                  </p>
                  <p className="text-[10px] text-muted">{sug.disclaimer}</p>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Upcoming Occurrences List or Calendar */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-sm">
              Upcoming Dated Occurrences ({occurrences.length})
            </CardTitle>
            <p className="text-xs text-muted">
              Materialized within a bounded 14-day window. Review current fares & confirm per date.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setSelectedTemplateId(null)}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Show All Templates
          </Button>
        </div>

        {occurrencesQ.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : occurrences.length === 0 ? (
          <EmptyState
            title="No active dated occurrences"
            description="Save or resume an active schedule to populate dated occurrences."
          />
        ) : (
          <div
            className={
              viewMode === "calendar"
                ? "grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs"
                : "space-y-2.5 text-xs"
            }
          >
            {occurrences.map((occ) => (
              <div
                key={occ.id}
                className="rounded-lg border border-border bg-background p-3 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">
                      {occ.localDate} · {occ.localTimeHHMM} IST ({occ.legLabel})
                    </p>
                    <p className="text-[11px] text-muted">
                      {occ.occurrenceCode} · Service day: {occ.serviceDateIst} · {occ.stationCode} (
                      {occ.pickupZoneCode}) → {occ.destinationDisplayArea}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {occ.hasDateOverride && <Badge variant="warning">Date Override</Badge>}
                    <Badge variant={occurrenceStatusBadge(occ.status)}>{occ.status}</Badge>
                  </div>
                </div>

                {occ.reviewSnapshot && (
                  <div className="rounded border border-border/80 bg-surface p-2 text-[11px] space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong>Est. Solo:</strong>{" "}
                        {formatPaiseToInr(occ.reviewSnapshot.soloEstimatedPaise)}
                        {occ.reviewSnapshot.sharedEstimatedPaise != null && (
                          <>
                            {" "}
                            · <strong>Est. Shared:</strong>{" "}
                            {formatPaiseToInr(occ.reviewSnapshot.sharedEstimatedPaise)}
                          </>
                        )}
                      </span>
                      <span className="text-muted">
                        {(occ.reviewSnapshot.routeDistanceMeters / 1000).toFixed(1)} km ·{" "}
                        {occ.reviewSnapshot.routeDurationMinutes}m ({occ.reviewSnapshot.provenance})
                      </span>
                    </div>
                    <p className="text-muted">
                      Quote valid until {formatIstDateTime(occ.reviewSnapshot.validUntilUtc)} · Policy{" "}
                      {occ.reviewSnapshot.farePolicyVersionTag}
                    </p>
                    {occ.reviewSnapshot.blockedReason && (
                      <p className="flex items-center gap-1 text-amber-600 dark:text-amber-400">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        {occ.reviewSnapshot.blockedReason}
                      </p>
                    )}
                  </div>
                )}

                {occ.closedReason && (
                  <p className="text-[11px] text-muted">Notice: {occ.closedReason}</p>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {occ.active && !["handed_off", "fulfilled", "handoff_pending"].includes(occ.status) && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={reviewMutation.isPending}
                        onClick={() => reviewMutation.mutate(occ.id)}
                      >
                        Review Current Quote
                      </Button>
                      {occ.dispatchSupported && occ.ridePreference !== "solo" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={preparePoolMutation.isPending}
                          onClick={() => preparePoolMutation.mutate(occ.id)}
                        >
                          Prepare Pool Match
                        </Button>
                      )}
                      {occ.status === "review_available" &&
                        occ.dispatchSupported &&
                        occ.reviewSnapshot &&
                        !occ.reviewSnapshot.blockedReason && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={confirmMutation.isPending}
                            onClick={() => confirmMutation.mutate(occ)}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {t.commuteConfirmPerOccurrence}
                          </Button>
                        )}
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setOverrideTarget(occ);
                          setOverrideTime(occ.localTimeHHMM);
                        }}
                      >
                        <CalendarClock className="h-3 w-3" /> Change Time
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => skipMutation.mutate(occ.id)}
                      >
                        <SkipForward className="h-3 w-3" /> Skip Date
                      </Button>
                    </>
                  )}
                  {(occ.status === "handed_off" || occ.status === "fulfilled") && (
                    <Link
                      to="/passenger/rides"
                      className="inline-flex items-center gap-1 rounded-md border border-primary px-2.5 py-1 text-xs font-medium text-primary hover:bg-primary/5"
                    >
                      Open Active Ride & Chat →
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Date-only Override Modal */}
      {overrideTarget && (
        <Card className="border-primary space-y-3">
          <CardTitle className="text-sm">
            Change Departure Time Only for {overrideTarget.localDate}
          </CardTitle>
          <p className="text-xs text-muted">
            Updates this date only via an explicit exception and clears any prior un-dispatched quote so you can re-confirm safely.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Input
              aria-label="Override date departure time"
              type="time"
              value={overrideTime}
              onChange={(e) => setOverrideTime(e.target.value)}
              className="w-40"
            />
            <Button
              type="button"
              size="sm"
              disabled={overrideMutation.isPending}
              onClick={() =>
                overrideMutation.mutate({
                  occId: overrideTarget.id,
                  expectedVersion: overrideTarget.version,
                  localTimeHHMM: overrideTime,
                })
              }
            >
              Save Single-Date Change
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setOverrideTarget(null)}
            >
              Cancel
            </Button>
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title="Archive Recurring Schedule?"
        description="Archiving cancels future unconsented occurrences. Any already dispatched or active Phase 8 simulated ride remains intact under normal ride cancellation rules."
        confirmLabel="Archive Schedule"
        confirmVariant="primary"
        onClose={() => setArchiveTarget(null)}
        onConfirm={() => {
          if (archiveTarget) archiveMutation.mutate(archiveTarget.id);
        }}
        isPending={archiveMutation.isPending}
      />
    </div>
  );
}
