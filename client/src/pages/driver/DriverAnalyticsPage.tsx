import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  BarChart3,
  Clock,
  Download,
  IndianRupee,
  RefreshCw,
} from "lucide-react";
import { Suspense, lazy, useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import { getTranslator } from "@/i18n/translations";
import type { ApiClientError } from "@/services/apiClient";
import * as analyticsService from "@/services/analyticsService";
import type { AnalyticsDataMode } from "@/types/analytics";
import { formatIstDateTime, formatPaiseToInr } from "@/utils/format";

const TrendChart = lazy(() =>
  import("recharts").then((m) => ({
    default: ({
      data,
    }: {
      data: Array<{ dateIst: string; completedRidesCount: number; estimatedFareInr: number }>;
    }) => (
      <m.ResponsiveContainer width="100%" height={240}>
        <m.BarChart data={data}>
          <m.CartesianGrid strokeDasharray="3 3" opacity={0.25} />
          <m.XAxis dataKey="dateIst" tick={{ fontSize: 11 }} />
          <m.YAxis tick={{ fontSize: 11 }} />
          <m.Tooltip />
          <m.Bar dataKey="completedRidesCount" name="Completed Rides" fill="#06b6d4" />
        </m.BarChart>
      </m.ResponsiveContainer>
    ),
  }))
);

function formatDurationSeconds(sec: number | null | undefined): string {
  if (sec === null || sec === undefined) return "Unavailable";
  if (sec < 60) return `${sec}s`;
  const mins = Math.round(sec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = (sec / 3600).toFixed(1);
  return `${hrs}h`;
}

export function DriverAnalyticsPage() {
  const { user } = useAuth();
  const t = getTranslator(user?.preferredLanguage);
  const queryClient = useQueryClient();
  const [dataMode, setDataMode] = useState<AnalyticsDataMode>("SIMULATED");
  const [days, setDays] = useState<number>(7);
  const [showChart, setShowChart] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [exportErr, setExportErr] = useState<string | null>(null);

  const summaryQ = useQuery({
    queryKey: ["driver-analytics-summary", user?.id, dataMode, days],
    queryFn: () =>
      analyticsService.fetchDriverAnalyticsSummary({
        dataMode,
        days,
        comparePrevious: true,
      }),
    enabled: Boolean(user?.id),
  });

  const trendsQ = useQuery({
    queryKey: ["driver-analytics-trends", user?.id, dataMode, days],
    queryFn: () => analyticsService.fetchDriverAnalyticsTrends({ dataMode, days }),
    enabled: Boolean(user?.id),
  });

  const ridesQ = useQuery({
    queryKey: ["driver-analytics-rides", user?.id, dataMode, days],
    queryFn: () =>
      analyticsService.fetchDriverAnalyticsRides({ dataMode, days, limit: 10 }),
    enabled: Boolean(user?.id),
  });

  useEffect(() => {
    const handler = () => {
      void queryClient.invalidateQueries({ queryKey: ["driver-analytics-summary"] });
      void queryClient.invalidateQueries({ queryKey: ["driver-analytics-trends"] });
      void queryClient.invalidateQueries({ queryKey: ["driver-analytics-rides"] });
    };
    window.addEventListener("mp:analytics-socket", handler);
    return () => window.removeEventListener("mp:analytics-socket", handler);
  }, [queryClient]);

  const handleExportCsv = async () => {
    setExportMsg(null);
    setExportErr(null);
    try {
      const csv = await analyticsService.downloadAnalyticsCsv(
        "/drivers/me/analytics/export",
        { dataMode, days }
      );
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `metropulse-driver-analytics-${dataMode.toLowerCase()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setExportMsg("Exported descriptive CSV report safely.");
    } catch (err) {
      setExportErr(
        (err as ApiClientError)?.message ?? "Unable to export analytics CSV."
      );
    }
  };

  if (!user || summaryQ.isLoading || (summaryQ.isPending && !summaryQ.isError)) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (summaryQ.isError || !summaryQ.data) {
    return (
      <ErrorState
        message={
          (summaryQ.error as ApiClientError)?.message ??
          "Failed to load driver analytics."
        }
        onRetry={() => void summaryQ.refetch()}
      />
    );
  }

  const d = summaryQ.data;
  const trends = trendsQ.data?.points ?? [];
  const rides = ridesQ.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-secondary" />
            <h1 className="text-2xl font-bold">{t.analyticsTitle}</h1>
          </div>
          <p className="mt-1 text-xs text-muted">
            Definition {d.definitionVersion} · Window {d.window.startDateIst} to{" "}
            {d.window.endDateIst} (Asia/Kolkata) · Fresh as of{" "}
            {formatIstDateTime(d.computedAtUtc)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={d.dataMode === "SIMULATED" ? "simulated" : "warning"}>
            Mode: {d.dataMode}
          </Badge>
          <select
            aria-label="Analytics mode selector"
            className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
            value={dataMode}
            onChange={(e) => setDataMode(e.target.value as AnalyticsDataMode)}
          >
            <option value="SIMULATED">SIMULATED</option>
            <option value="REAL">REAL (Read-Only)</option>
          </select>
          <select
            aria-label="Analytics period selector"
            className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            <option value={7}>Last 7 Days</option>
            <option value={30}>Last 30 Days</option>
            <option value={90}>Last 90 Days</option>
          </select>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void summaryQ.refetch()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void handleExportCsv()}>
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
        </div>
      </div>

      <Alert variant={d.dataMode === "SIMULATED" ? "warning" : "info"} title="Descriptive Provenance & Estimate-Only Disclosure">
        <p className="text-xs">{d.disclaimer}</p>
        <p className="mt-1 text-[11px] text-muted">{t.analyticsEstimateBanner}</p>
      </Alert>

      {exportMsg && <Alert variant="success" title="CSV Export Ready">{exportMsg}</Alert>}
      {exportErr && <Alert variant="error" title="Export Failed">{exportErr}</Alert>}

      {d.emptyStateMessage && (
        <EmptyState
          title="No completed rides in this period"
          description={`${d.emptyStateMessage} (${d.dataMode} mode, ${d.window.startDateIst} to ${d.window.endDateIst}).`}
        />
      )}

      {/* Primary KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted">Covered Online Time</span>
            <Clock className="h-4 w-4 text-primary" />
          </div>
          <p className="text-xl font-bold">
            {d.activity.availabilityCoverage === "unavailable"
              ? "Unavailable"
              : formatDurationSeconds(d.activity.coveredOnlineSeconds)}
          </p>
          <p className="text-[11px] text-muted">
            Idle: {formatDurationSeconds(d.activity.idleSeconds)} · Occupied:{" "}
            {formatDurationSeconds(d.activity.occupiedSeconds)}
          </p>
        </Card>

        <Card className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted">Vehicle Utilization</span>
            <Activity className="h-4 w-4 text-secondary" />
          </div>
          <p className="text-xl font-bold">
            {d.activity.utilizationRate !== null
              ? `${(d.activity.utilizationRate * 100).toFixed(1)}%`
              : "Unavailable"}
          </p>
          <p className="text-[11px] text-muted">
            Occupied / Covered Online ({d.activity.availabilityCoverage})
          </p>
        </Card>

        <Card className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted">Estimated Fare Activity</span>
            <IndianRupee className="h-4 w-4 text-success" />
          </div>
          <p className="text-xl font-bold">
            {formatPaiseToInr(d.fareActivity.completedRideEstimatedFareTotalPaise)}
          </p>
          <p className="text-[11px] text-muted">
            {d.fareActivity.completedRidesCount} completed rides ·{" "}
            {d.fareActivity.completedRideEstimatedFareAvgPaise !== null
              ? `Avg ${formatPaiseToInr(d.fareActivity.completedRideEstimatedFareAvgPaise)}/ride`
              : "No completed fare sample"}
          </p>
        </Card>

        <Card className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-muted">Completion &amp; Positioning</span>
            <Badge variant="secondary">
              {d.reliability.completedPooledRidesCount} pooled
            </Badge>
          </div>
          <p className="text-xl font-bold">
            {d.reliability.rideCompletionRate !== null
              ? `${(d.reliability.rideCompletionRate * 100).toFixed(0)}%`
              : "Unavailable"}
          </p>
          <p className="text-[11px] text-muted">
            Pos. accepted: {d.positioningSummary.recommendationsAccepted}/
            {d.positioningSummary.recommendationsIssued} · Arrivals:{" "}
            {d.positioningSummary.arrivalsRecorded}
          </p>
        </Card>
      </div>

      {/* Estimated Fare Activity Breakdown */}
      <Card className="space-y-2">
        <CardHeader className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{d.fareActivity.title}</CardTitle>
          <Badge variant="simulated">Real Cash / Payout: Unavailable</Badge>
        </CardHeader>
        <div className="grid gap-3 text-xs sm:grid-cols-3">
          <div className="rounded-lg border border-border bg-background p-3">
            <p className="text-muted">Completed Estimated Fare Total</p>
            <p className="mt-1 font-semibold">
              {formatPaiseToInr(d.fareActivity.completedRideEstimatedFareTotalPaise)}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-background p-3">
            <p className="text-muted">Estimated / Covered Online Hr</p>
            <p className="mt-1 font-semibold">
              {d.fareActivity.estimatedFarePerCoveredOnlineHourPaise !== null
                ? `${formatPaiseToInr(d.fareActivity.estimatedFarePerCoveredOnlineHourPaise)}/hr`
                : "Unavailable (0 online seconds)"}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-background p-3">
            <p className="text-muted">Quoted Cancelled/Interrupted (Excluded)</p>
            <p className="mt-1 font-semibold">
              {formatPaiseToInr(d.fareActivity.quotedCancelledOrInterruptedPaise)}
            </p>
          </div>
        </div>
        <p className="text-[11px] text-muted">
          Policy tags: {d.fareActivity.policyVersionTags.join(", ") || "None"} · Expenses, taxes, and payout settlement remain uncollected.
        </p>
      </Card>

      {/* Low-Data List + Lazy Recharts Toggle */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Daily Activity Breakdown (IST)</CardTitle>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setShowChart((v) => !v)}
          >
            {showChart ? "Hide Chart (Low-Data Table)" : "Load Visual Chart"}
          </Button>
        </div>

        {showChart && trends.length > 0 && (
          <Suspense fallback={<Skeleton className="h-56 w-full" />}>
            <TrendChart
              data={trends.map((pt) => ({
                dateIst: pt.dateIst,
                completedRidesCount: pt.completedRidesCount,
                estimatedFareInr: Number((pt.estimatedFareTotalPaise / 100).toFixed(2)),
              }))}
            />
          </Suspense>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-muted">
              <tr>
                <th className="py-2 pr-3">Date (IST)</th>
                <th className="py-2 pr-3">Covered Online</th>
                <th className="py-2 pr-3">Occupied</th>
                <th className="py-2 pr-3">Idle</th>
                <th className="py-2 pr-3">Completed Rides</th>
                <th className="py-2">Est. Fare Total</th>
              </tr>
            </thead>
            <tbody>
              {trends.map((pt) => (
                <tr key={pt.dateIst} className="border-b border-border/50">
                  <td className="py-2 pr-3 font-mono">{pt.dateIst}</td>
                  <td className="py-2 pr-3">{formatDurationSeconds(pt.coveredOnlineSeconds)}</td>
                  <td className="py-2 pr-3">{formatDurationSeconds(pt.occupiedSeconds)}</td>
                  <td className="py-2 pr-3">{formatDurationSeconds(pt.idleSeconds)}</td>
                  <td className="py-2 pr-3">{pt.completedRidesCount}</td>
                  <td className="py-2">{formatPaiseToInr(pt.estimatedFareTotalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Authorized Recent Rides */}
      <Card className="space-y-3">
        <CardTitle className="text-base">Recent Ride Activity ({rides.length})</CardTitle>
        {rides.length === 0 ? (
          <p className="text-xs text-muted">
            No {dataMode} rides recorded in this window.
          </p>
        ) : (
          <div className="space-y-2 text-xs">
            {rides.map((r) => (
              <div
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5"
              >
                <div>
                  <span className="font-mono font-semibold">{r.rideCode}</span> ·{" "}
                  <span>{r.pickupStationCode} ({r.pickupZoneCode})</span> ·{" "}
                  <Badge variant={r.rideType === "pooled" ? "primary" : "secondary"}>
                    {r.rideType}
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={r.status === "completed" ? "success" : "warning"}>
                    {r.status}
                  </Badge>
                  <span className="font-semibold">
                    {formatPaiseToInr(r.totalEstimatedFarePaise)}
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
