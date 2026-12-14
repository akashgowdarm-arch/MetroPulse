import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { ErrorState, Skeleton } from "@/components/ui/StateViews";
import type { ApiClientError } from "@/services/apiClient";
import * as analyticsService from "@/services/analyticsService";
import type { AnalyticsDataMode } from "@/types/analytics";
import { formatIstDateTime, formatPaiseToInr } from "@/utils/format";

export function AdminAnalyticsPage() {
  const queryClient = useQueryClient();
  const [dataMode, setDataMode] = useState<AnalyticsDataMode>("SIMULATED");
  const [days, setDays] = useState<number>(7);
  const [horizonMinutes, setHorizonMinutes] = useState<5 | 15 | 30 | undefined>(15);
  const [reason, setReason] = useState("Admin bounded Phase 11 analytics check");
  const [reconcileMsg, setReconcileMsg] = useState<string | null>(null);

  const overviewQ = useQuery({
    queryKey: ["admin-analytics-overview", dataMode, days, horizonMinutes],
    queryFn: () =>
      analyticsService.fetchAdminAnalyticsOverview({
        dataMode,
        days,
      }),
  });

  const qualityQ = useQuery({
    queryKey: ["admin-analytics-data-quality", dataMode],
    queryFn: () =>
      analyticsService.fetchAdminAnalyticsDataQuality({ dataMode, limit: 15 }),
  });

  const readinessQ = useQuery({
    queryKey: ["admin-analytics-pilot-readiness"],
    queryFn: () => analyticsService.fetchAdminPilotReadiness(),
  });

  useEffect(() => {
    const handler = () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-analytics-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-analytics-data-quality"] });
    };
    window.addEventListener("mp:analytics-socket", handler);
    return () => window.removeEventListener("mp:analytics-socket", handler);
  }, [queryClient]);

  const reconcileMut = useMutation({
    mutationFn: (dryRun: boolean) =>
      analyticsService.reconcileAdminAnalytics({
        dataMode,
        days,
        dryRun,
        reason,
      }),
    onSuccess: (res) => {
      setReconcileMsg(
        `${res.dryRun ? "Dry-Run Preview" : "Reconciliation Executed"}: scanned ${res.run?.bucketsScanned ?? 0} buckets, recomputed ${res.run?.bucketsRecomputed ?? 0}, skipped ${res.run?.staleSkipped ?? 0}.`
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-analytics-overview"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-analytics-data-quality"] });
    },
  });

  if (overviewQ.isLoading || readinessQ.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (overviewQ.isError || !overviewQ.data) {
    return (
      <ErrorState
        message={
          (overviewQ.error as ApiClientError)?.message ??
          "Failed to load admin analytics."
        }
        onRetry={() => void overviewQ.refetch()}
      />
    );
  }

  const ov = overviewQ.data;
  const dq = qualityQ.data;
  const pilot = readinessQ.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-secondary" />
            <h1 className="text-2xl font-bold">
              Corridor Analytics, Forecast Quality &amp; Pilot Readiness (Phase 11)
            </h1>
          </div>
          <p className="mt-1 text-xs text-muted">
            Definition {ov.definitionVersion} · Corridor Indiranagar–Whitefield ·{" "}
            {ov.window.startDateIst} to {ov.window.endDateIst} (Asia/Kolkata)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={ov.dataMode === "SIMULATED" ? "simulated" : "warning"}>
            Mode: {ov.dataMode}
          </Badge>
          <select
            aria-label="Admin analytics mode"
            className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
            value={dataMode}
            onChange={(e) => setDataMode(e.target.value as AnalyticsDataMode)}
          >
            <option value="SIMULATED">SIMULATED</option>
            <option value="REAL">REAL (Read-Only)</option>
          </select>
          <select
            aria-label="Admin analytics period"
            className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value={7}>Last 7 Days</option>
            <option value={30}>Last 30 Days</option>
            <option value={90}>Last 90 Days</option>
          </select>
          <select
            aria-label="Forecast horizon filter"
            className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
            value={horizonMinutes ?? ""}
            onChange={(e) =>
              setHorizonMinutes(
                e.target.value ? (Number(e.target.value) as 5 | 15 | 30) : undefined
              )
            }
          >
            <option value={5}>5m Horizon</option>
            <option value={15}>15m Horizon</option>
            <option value={30}>30m Horizon</option>
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void overviewQ.refetch()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      <Alert
        variant="warning"
        title={`Real Operational Release Gate: FAIL-CLOSED LOCKED (${ov.gate.realObservationsCount} real observations)`}
      >
        <p className="text-xs">{ov.disclaimer}</p>
        <ul className="mt-1 list-disc pl-5 text-[11px]">
          {ov.gate.blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      </Alert>

      {/* Corridor Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="space-y-1">
          <span className="text-xs text-muted">Unique Ride Requests</span>
          <p className="text-xl font-bold">{ov.reliability.uniqueRideRequestsCount}</p>
          <p className="text-[11px] text-muted">
            Completed: {ov.reliability.completedRidesCount} · Pooled share:{" "}
            {ov.reliability.pooledRideShare !== null
              ? `${(ov.reliability.pooledRideShare * 100).toFixed(0)}%`
              : "Unavailable"}
          </p>
        </Card>

        <Card className="space-y-1">
          <span className="text-xs text-muted">Historical Wait (Median / P90)</span>
          <p className="text-xl font-bold">
            {ov.reliability.pickupWaitMedianSeconds !== null
              ? `${ov.reliability.pickupWaitMedianSeconds}s / ${ov.reliability.pickupWaitP90Seconds ?? "—"}s`
              : "Unavailable"}
          </p>
          <p className="text-[11px] text-muted">
            Sample n={ov.reliability.pickupWaitSampleCount} · Ops prediction waitEstimateAvailable=false
          </p>
        </Card>

        <Card className="space-y-1">
          <span className="text-xs text-muted">Est. Gross Fare Total ({ov.dataMode})</span>
          <p className="text-xl font-bold">
            {formatPaiseToInr(ov.fareActivity.completedRideEstimatedFareTotalPaise)}
          </p>
          <p className="text-[11px] text-muted">
            Real money status: {ov.fareActivity.realMoneySettledStatus}
          </p>
        </Card>

        <Card className="space-y-1">
          <span className="text-xs text-muted">Forecast Error ({ov.forecastEvaluation.status})</span>
          <p className="text-xl font-bold">
            {ov.forecastEvaluation.mae !== null
              ? `MAE ${ov.forecastEvaluation.mae}`
              : "Unavailable"}
          </p>
          <p className="text-[11px] text-muted">
            Matched windows: {ov.forecastEvaluation.matchedEvaluationRows} · RMSE:{" "}
            {ov.forecastEvaluation.rmse ?? "—"} · WAPE:{" "}
            {ov.forecastEvaluation.wape !== null
              ? `${(ov.forecastEvaluation.wape * 100).toFixed(1)}%`
              : "—"}
          </p>
        </Card>
      </div>

      {/* Commutes, Positioning, Disruptions Context */}
      <div className="grid gap-4 md:grid-cols-3 text-xs">
        <Card className="space-y-1.5">
          <div className="flex items-center gap-1.5 font-semibold">
            <Activity className="h-4 w-4 text-primary" />
            <span>Positioning &amp; Zone Headroom</span>
          </div>
          <p>
            Recommendations: {ov.positioning.recommendationsIssued} · Commitments:{" "}
            {ov.positioning.commitmentsRecorded}
          </p>
          <p>Over-allocated zones: {ov.positioning.overAllocatedZonesCount}</p>
          <p className="text-muted">{ov.positioning.zoneCapacityNote}</p>
        </Card>

        <Card className="space-y-1.5">
          <div className="flex items-center gap-1.5 font-semibold">
            <CheckCircle2 className="h-4 w-4 text-success" />
            <span>Recurring Commute Cohorts</span>
          </div>
          <p>
            Dispatch-eligible occurrences: {ov.commutes.scheduledDispatchEligibleCount} · Fulfilled:{" "}
            {ov.commutes.fulfilledCount}
          </p>
          <p>
            Reverse planning-only cohort (excluded from dispatch failures):{" "}
            {ov.commutes.planningOnlyReverseCount}
          </p>
        </Card>

        <Card className="space-y-1.5">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertTriangle className="h-4 w-4 text-warning" />
            <span>Disruption Impact ({ov.dataMode})</span>
          </div>
          <p>
            Unique incidents: {ov.disruptions.uniqueIncidentsCount} · Affected journeys:{" "}
            {ov.disruptions.affectedJourneysCount}
          </p>
          <p className="text-muted">{ov.disruptions.realFeedNote}</p>
        </Card>
      </div>

      {/* Pilot Readiness Checklist */}
      {pilot && (
        <Card className="space-y-3">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">Pilot Readiness Evidence-Gap Checklist</CardTitle>
            <Badge variant="warning">Real Pilot Ready: False</Badge>
          </CardHeader>
          <p className="text-xs text-muted">{pilot.caveat}</p>
          <div className="space-y-2 text-xs">
            {pilot.checklist.map((item) => (
              <div
                key={item.key}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5"
              >
                <div>
                  <p className="font-semibold">{item.label}</p>
                  <p className="text-muted">{item.blocker}</p>
                </div>
                <Badge variant={item.ready ? "success" : "warning"}>
                  {item.ready ? "Ready" : "Blocker"}
                </Badge>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Reconciliation & Data Quality Controls */}
      <Card className="space-y-3">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">
            Bounded Rollup Reconciliation &amp; Data Quality ({ov.reconciliation.openQualityIssuesCount} open issues)
          </CardTitle>
          <Badge variant="primary">
            Latest run: {ov.reconciliation.latestRun?.status ?? "none"}
          </Badge>
        </CardHeader>

        <div className="flex flex-wrap items-end gap-2 text-xs">
          <label className="flex-1 min-w-[220px] space-y-1">
            <span className="font-medium">Audit Reason (Required)</span>
            <input
              type="text"
              className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={reconcileMut.isPending || reason.trim().length < 5}
            onClick={() => reconcileMut.mutate(true)}
          >
            <Wrench className="h-3.5 w-3.5" />
            Dry-Run Preview
          </Button>
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={reconcileMut.isPending || reason.trim().length < 5}
            onClick={() => reconcileMut.mutate(false)}
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            Execute Rollup Reconcile
          </Button>
        </div>

        {reconcileMsg && (
          <Alert variant="success" title="Reconciliation Result">
            {reconcileMsg}
          </Alert>
        )}

        {dq && (
          <div className="space-y-2 text-xs">
            <p className="font-semibold">
              Recorded Data Quality Ledger ({dq.issues.length}) · Real Observations: {dq.realObservationsCount}
            </p>
            {dq.issues.length === 0 ? (
              <p className="text-muted">No open anomaly flags for {dataMode} mode.</p>
            ) : (
              dq.issues.map((iss) => (
                <div
                  key={iss.dedupKey}
                  className="rounded-lg border border-border bg-background p-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{iss.issueType}</span>
                    <Badge variant="warning">{iss.severity}</Badge>
                  </div>
                  <p className="text-muted mt-0.5">{iss.summary}</p>
                </div>
              ))
            )}
            {dq.recentReconciliationRuns.length > 0 && (
              <p className="text-[11px] text-muted">
                Last run {dq.recentReconciliationRuns[0].runCode} at{" "}
                {formatIstDateTime(dq.recentReconciliationRuns[0].createdAtUtc)} (
                {dq.recentReconciliationRuns[0].durationMs}ms)
              </p>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
