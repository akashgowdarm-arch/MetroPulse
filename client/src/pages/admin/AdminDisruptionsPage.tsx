import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  CheckCircle2,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import type { ApiClientError } from "@/services/apiClient";
import * as disruptionsService from "@/services/disruptionsService";
import { formatIstDateTime } from "@/utils/format";

function stateBadge(state?: string) {
  if (state === "published") return "error" as const;
  if (state === "resolved") return "success" as const;
  if (state === "pending_review") return "warning" as const;
  return "default" as const;
}

export function AdminDisruptionsPage() {
  const queryClient = useQueryClient();
  const [dataMode, setDataMode] = useState<"SIMULATED" | "REAL">("REAL");
  const [incidentType, setIncidentType] = useState("delay");
  const [stationsCsv, setStationsCsv] = useState("BYPH,KRAM");
  const [zonesCsv, setZonesCsv] = useState("");
  const [title, setTitle] = useState("BMRCL Scheduled Inspection Notice");
  const [summaryPlainText, setSummaryPlainText] = useState(
    "Informational notice: slow movement near Baiyappanahalli – KR Puram stretch during maintenance inspection."
  );
  const [evidenceUrl, setEvidenceUrl] = useState("https://english.bmrc.co.in/press");
  const [publishImmediately, setPublishImmediately] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);

  const diagQ = useQuery({
    queryKey: ["admin-disruptions-diagnostics"],
    queryFn: disruptionsService.fetchAdminDisruptionDiagnostics,
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin-disruptions-diagnostics"] });
    void queryClient.invalidateQueries({ queryKey: ["disruptions-corridor-overview"] });
  };

  const simulateMut = useMutation({
    mutationFn: (
      keys: Array<
        | "sim_segment_byph_kram"
        | "sim_station_closed_whtm"
        | "sim_reduced_freq_corridor"
        | "sim_zone_restricted_kdhl"
      >
    ) =>
      disruptionsService.triggerAdminSimulatedScenarios({
        scenarioKeys: keys,
        publishImmediately: true,
      }),
    onSuccess: (res) => {
      setFeedback(`Triggered ${(res as { results?: unknown[] }).results?.length ?? 1} simulated disruption scenario(s).`);
      invalidateAll();
    },
  });

  const createNoticeMut = useMutation({
    mutationFn: () => {
      const now = new Date();
      const end = new Date(now.getTime() + 2 * 3600_000);
      return disruptionsService.createAdminManualDisruptionNotice({
        dataMode,
        incidentType,
        affectedStationCodes: stationsCsv
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
        restrictedPickupZoneCodes: zonesCsv
          .split(",")
          .map((z) => z.trim().toUpperCase())
          .filter(Boolean),
        title,
        summaryPlainText,
        effectiveStartUtc: now.toISOString(),
        effectiveEndUtc: end.toISOString(),
        evidenceUrl: evidenceUrl.trim() || undefined,
        publishImmediately,
      });
    },
    onSuccess: () => {
      setFeedback("Manual disruption notice recorded.");
      invalidateAll();
    },
  });

  const transitionMut = useMutation({
    mutationFn: (p: {
      id: string;
      targetState: "published" | "resolved" | "withdrawn";
      expectedVersion?: number;
      resolveConflict?: boolean;
    }) =>
      disruptionsService.transitionAdminDisruption(p.id, {
        targetState: p.targetState,
        expectedVersion: p.expectedVersion,
        reviewNote: `Admin lifecycle action -> ${p.targetState}`,
        resolveConflict: p.resolveConflict,
      }),
    onSuccess: () => {
      setFeedback("Disruption lifecycle transitioned safely.");
      invalidateAll();
    },
  });

  const reconcileMut = useMutation({
    mutationFn: () => disruptionsService.reconcileAdminDisruptions(false),
    onSuccess: (res) => {
      setFeedback(
        `Reconciled cleanly (expired: ${res.summary.expiredCount}, lease: ${String(res.summary.acquiredLease)}).`
      );
      invalidateAll();
    },
  });

  const unlockRealMut = useMutation({
    mutationFn: () =>
      disruptionsService.updateAdminDisruptionPolicy({ allowRealOperational: true }),
    onSuccess: invalidateAll,
  });

  if (diagQ.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (diagQ.isError || !diagQ.data) {
    return (
      <ErrorState
        message={(diagQ.error as ApiClientError)?.message ?? "Failed to load disruption diagnostics."}
        onRetry={() => void diagQ.refetch()}
      />
    );
  }

  const diag = diagQ.data;
  const activeErr =
    simulateMut.error ||
    createNoticeMut.error ||
    transitionMut.error ||
    reconcileMut.error ||
    unlockRealMut.error;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-warning" />
          <h1 className="text-2xl font-bold">
            Disruption Governance &amp; Incident Operations (Phase 10)
          </h1>
          <Badge variant={diag.gate.effectiveMode === "SIMULATED" ? "simulated" : "success"}>
            Gate Mode: {diag.gate.effectiveMode}
          </Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={invalidateAll}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={reconcileMut.isPending}
            onClick={() => reconcileMut.mutate()}
          >
            <Wrench className="h-4 w-4" />
            Run Bounded Reconcile
          </Button>
        </div>
      </div>

      <Alert
        variant="warning"
        title={`Real Operational Disruption Gate: ${diag.gate.allowed ? "UNLOCKED" : "FAIL-CLOSED LOCKED"}`}
      >
        <p className="text-xs">
          Policy: <span className="font-mono">{diag.activePolicy.versionTag}</span> · DISRUPTIONS_ALLOW_REAL_OPERATIONAL={String(diag.gate.flagEnabled)}. Real informational notices are read-only; no real commercial alternatives or dispatch may activate until all blockers resolve:
        </p>
        <ul className="mt-1 list-disc pl-5 text-[11px]">
          {diag.gate.blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
        <div className="mt-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={unlockRealMut.isPending}
            onClick={() => unlockRealMut.mutate()}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Test Real Gate Lock (Should Reject 409)
          </Button>
        </div>
      </Alert>

      {feedback && (
        <Alert variant="success" title="Operation Recorded">
          <div className="flex items-center gap-1.5 text-xs">
            <CheckCircle2 className="h-4 w-4" />
            <span>{feedback}</span>
          </div>
        </Alert>
      )}

      {activeErr && (
        <Alert variant="error" title="Governance Guard Rejected Action">
          {(activeErr as ApiClientError).message}
        </Alert>
      )}

      {/* Deterministic Simulation Scenarios */}
      <Card className="space-y-3">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">
            Isolated SIMULATED Disruption Scenarios (Phase 10 Testing)
          </CardTitle>
          <Badge variant="simulated">Mode: SIMULATED</Badge>
        </CardHeader>
        <p className="text-xs text-muted">
          Triggers deterministic Purple Line simulation scenarios strictly isolated from REAL informational records and ML observations.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={simulateMut.isPending}
            onClick={() => simulateMut.mutate(["sim_station_closed_whtm"])}
          >
            <Play className="h-3.5 w-3.5" />
            Simulate WHTM Terminal Closed
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={simulateMut.isPending}
            onClick={() => simulateMut.mutate(["sim_segment_byph_kram"])}
          >
            <Play className="h-3.5 w-3.5" />
            Simulate BYPH–KRAM Segment Closure
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={simulateMut.isPending}
            onClick={() => simulateMut.mutate(["sim_zone_restricted_kdhl"])}
          >
            <Play className="h-3.5 w-3.5" />
            Simulate KDHL-PZ1 Restricted
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={simulateMut.isPending}
            onClick={() => simulateMut.mutate(["sim_reduced_freq_corridor"])}
          >
            <Play className="h-3.5 w-3.5" />
            Simulate Corridor Reduced Frequency
          </Button>
        </div>
      </Card>

      {/* Manual Reviewed Advisory Intake */}
      <Card className="space-y-3">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">
            Ingest Manual Reviewed Notice
          </CardTitle>
          <Badge variant={dataMode === "REAL" ? "warning" : "simulated"}>
            Target Mode: {dataMode}
          </Badge>
        </CardHeader>
        <div className="grid gap-3 sm:grid-cols-3 text-xs">
          <div>
            <label htmlFor="disruption-data-mode" className="mb-1 block font-medium">Data Mode</label>
            <Select
              id="disruption-data-mode"
              value={dataMode}
              onChange={(e) => setDataMode(e.target.value as "REAL" | "SIMULATED")}
            >
              <option value="REAL">REAL (Read-Only Informational Notice)</option>
              <option value="SIMULATED">SIMULATED (Scenario Planning)</option>
            </Select>
          </div>
          <div>
            <label htmlFor="disruption-incident-type" className="mb-1 block font-medium">Incident Classification</label>
            <Select
              id="disruption-incident-type"
              value={incidentType}
              onChange={(e) => setIncidentType(e.target.value)}
            >
              <option value="delay">delay</option>
              <option value="reduced_frequency">reduced_frequency</option>
              <option value="partial_suspension">partial_suspension</option>
              <option value="station_closed">station_closed</option>
              <option value="segment_closed">segment_closed</option>
              <option value="entrance_restricted">entrance_restricted</option>
              <option value="planned_maintenance">planned_maintenance</option>
              <option value="service_resumed">service_resumed</option>
              <option value="unknown">unknown</option>
            </Select>
          </div>
          <div>
            <label htmlFor="disruption-stations-csv" className="mb-1 block font-medium">Affected Station Codes (CSV)</label>
            <Input
              id="disruption-stations-csv"
              value={stationsCsv}
              onChange={(e) => setStationsCsv(e.target.value)}
              placeholder="BYPH,KRAM"
            />
          </div>
          <div>
            <label htmlFor="disruption-zones-csv" className="mb-1 block font-medium">Restricted Pickup Zones (CSV)</label>
            <Input
              id="disruption-zones-csv"
              value={zonesCsv}
              onChange={(e) => setZonesCsv(e.target.value)}
              placeholder="Optional: KRAM-PZ1"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="disruption-notice-title" className="mb-1 block font-medium">Reviewed Notice Title</label>
            <Input id="disruption-notice-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="disruption-summary-text" className="mb-1 block font-medium">Plain-Text Summary</label>
            <Input
              id="disruption-summary-text"
              value={summaryPlainText}
              onChange={(e) => setSummaryPlainText(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="disruption-evidence-url" className="mb-1 block font-medium">Evidence URL (Allowlisted HTTPS)</label>
            <Input
              id="disruption-evidence-url"
              value={evidenceUrl}
              onChange={(e) => setEvidenceUrl(e.target.value)}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={publishImmediately}
              onChange={(e) => setPublishImmediately(e.target.checked)}
            />
            Publish immediately (human reviewed)
          </label>
          <Button
            type="button"
            size="sm"
            disabled={createNoticeMut.isPending}
            onClick={() => createNoticeMut.mutate()}
          >
            <Plus className="h-3.5 w-3.5" />
            Save Notice
          </Button>
        </div>
      </Card>

      {/* Source Health Registry */}
      <Card className="space-y-3">
        <CardTitle className="text-base">Registered Disruption Data Sources</CardTitle>
        <div className="grid gap-3 md:grid-cols-3 text-xs">
          {diag.sources.map((src) => (
            <div key={src.sourceKey} className="rounded-lg border border-border bg-background p-3 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold">{src.sourceKey}</span>
                <Badge variant={src.lastPollOutcome === "ok" ? "success" : "warning"}>
                  {src.lastPollOutcome}
                </Badge>
              </div>
              <p className="font-medium">{src.publisher}</p>
              <p className="text-[11px] text-muted">{src.lastPollMessage}</p>
              <p className="text-[11px] text-muted">
                Default Mode: {src.defaultDataMode} · Polling: {String(src.pollingEnabled)}
              </p>
            </div>
          ))}
        </div>
      </Card>

      {/* Active & Historical Disruption Ledger */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">
            Disruption Ledger ({diag.disruptions.length}) · Conflicts: {diag.conflictCount}
          </CardTitle>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(diag.lifecycleBreakdown).map(([st, cnt]) => (
              <Badge key={st} variant={stateBadge(st)}>
                {st}: {cnt}
              </Badge>
            ))}
          </div>
        </div>
        {diag.disruptions.length === 0 ? (
          <EmptyState
            title="No disruption records yet"
            description="Trigger a deterministic SIMULATED scenario or add a reviewed notice above."
          />
        ) : (
          <div className="space-y-2">
            {diag.disruptions.map((d) => (
              <div
                key={d.disruptionCode}
                className="rounded-xl border border-border bg-background p-3 text-xs space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-semibold">{d.disruptionCode}</span>
                    <span className="font-semibold">{d.title}</span>
                    <Badge variant={d.dataMode === "SIMULATED" ? "simulated" : "warning"}>
                      {d.dataMode}
                    </Badge>
                    <Badge variant={stateBadge(d.lifecycleState)}>
                      {d.lifecycleState}
                    </Badge>
                    {d.conflictFlag && <Badge variant="error">CONFLICT</Badge>}
                  </div>
                  <span className="text-[11px] text-muted">
                    v{d.version ?? 1} · {formatIstDateTime(d.effectiveStartUtc)}
                  </span>
                </div>
                <p className="text-muted">{d.summaryPlainText}</p>
                <p className="text-[11px] text-muted">
                  Type: {d.incidentType} · Stations: {d.affectedStationCodes.join(", ")} · Zones:{" "}
                  {d.restrictedPickupZoneCodes.join(", ") || "None"} · Source: {d.publisher}
                </p>
                {d.conflictReason && (
                  <p className="text-[11px] text-error font-medium">{d.conflictReason}</p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  {d._id && d.lifecycleState === "pending_review" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="primary"
                      onClick={() =>
                        transitionMut.mutate({
                          id: d._id!,
                          targetState: "published",
                          expectedVersion: d.version,
                          resolveConflict: d.conflictFlag,
                        })
                      }
                    >
                      Publish Reviewed
                    </Button>
                  )}
                  {d._id && (d.lifecycleState === "published" || d.lifecycleState === "expired") && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        transitionMut.mutate({
                          id: d._id!,
                          targetState: "resolved",
                          expectedVersion: d.version,
                        })
                      }
                    >
                      Mark Resolved
                    </Button>
                  )}
                  {d._id && (d.lifecycleState === "published" || d.lifecycleState === "pending_review") && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        transitionMut.mutate({
                          id: d._id!,
                          targetState: "withdrawn",
                          expectedVersion: d.version,
                        })
                      }
                    >
                      Withdraw
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
