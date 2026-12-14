import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Building2,
  Download,
  IndianRupee,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardTitle } from "@/components/ui/Card";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import type { ApiClientError } from "@/services/apiClient";
import * as analyticsService from "@/services/analyticsService";
import * as operatorService from "@/services/operatorService";
import type { AnalyticsDataMode } from "@/types/analytics";
import { formatIstDateTime, formatPaiseToInr } from "@/utils/format";

export function OperatorAnalyticsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [selectedOpId, setSelectedOpId] = useState<string>("");
  const [dataMode, setDataMode] = useState<AnalyticsDataMode>("SIMULATED");
  const [days, setDays] = useState<number>(7);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [exportErr, setExportErr] = useState<string | null>(null);

  const opsQuery = useQuery({
    queryKey: ["my-operators", user?.id],
    queryFn: operatorService.fetchMyOperators,
    enabled: Boolean(user?.id),
  });

  const operators = opsQuery.data?.operators ?? [];
  const activeOp =
    operators.find((o) => o._id === selectedOpId) ??
    operators.find(
      (o) => o.verificationStatus === "approved" && o.operationalStatus === "active"
    ) ??
    operators[0];
  const isVerifiedOp = Boolean(
    activeOp &&
      activeOp.verificationStatus === "approved" &&
      activeOp.operationalStatus === "active"
  );

  const summaryQ = useQuery({
    queryKey: ["operator-analytics-summary", activeOp?._id, dataMode, days],
    queryFn: () =>
      analyticsService.fetchOperatorAnalyticsSummary(activeOp!._id, {
        dataMode,
        days,
      }),
    enabled: isVerifiedOp,
  });

  const stationsQ = useQuery({
    queryKey: ["operator-analytics-stations", activeOp?._id, dataMode, days],
    queryFn: () =>
      analyticsService.fetchOperatorAnalyticsStations(activeOp!._id, {
        dataMode,
        days,
      }),
    enabled: isVerifiedOp,
  });

  const trendsQ = useQuery({
    queryKey: ["operator-analytics-trends", activeOp?._id, dataMode, days],
    queryFn: () =>
      analyticsService.fetchOperatorAnalyticsTrends(activeOp!._id, {
        dataMode,
        days,
      }),
    enabled: isVerifiedOp,
  });

  useEffect(() => {
    const handler = () => {
      void queryClient.invalidateQueries({ queryKey: ["operator-analytics-summary"] });
      void queryClient.invalidateQueries({ queryKey: ["operator-analytics-stations"] });
      void queryClient.invalidateQueries({ queryKey: ["operator-analytics-trends"] });
    };
    window.addEventListener("mp:analytics-socket", handler);
    return () => window.removeEventListener("mp:analytics-socket", handler);
  }, [queryClient]);

  const handleExport = async () => {
    if (!activeOp) return;
    setExportMsg(null);
    setExportErr(null);
    try {
      const csv = await analyticsService.downloadAnalyticsCsv(
        `/operators/${activeOp._id}/analytics/export`,
        { dataMode, days }
      );
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `metropulse-operator-analytics-${activeOp._id}-${dataMode.toLowerCase()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setExportMsg("Exported organization-scoped CSV report safely.");
    } catch (err) {
      setExportErr(
        (err as ApiClientError)?.message ?? "Unable to export operator analytics."
      );
    }
  };

  if (opsQuery.isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  }

  if (!activeOp) {
    return (
      <EmptyState
        title="No mobility operator organization linked"
        description="Create or join a verified Mobility Operator organization to access organization-scoped analytics."
      />
    );
  }

  if (!isVerifiedOp) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Fleet &amp; Corridor Analytics</h1>
        <Alert variant="warning" title="Organization Verification Required">
          Analytics remain restricted until {activeOp.organizationName} is approved and active (status: {activeOp.verificationStatus}).
        </Alert>
      </div>
    );
  }

  if (summaryQ.isLoading || (summaryQ.isPending && !summaryQ.isError)) {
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
          "Failed to load operator analytics."
        }
        onRetry={() => void summaryQ.refetch()}
      />
    );
  }

  const ov = summaryQ.data;
  const stationRows = stationsQ.data?.stations ?? [];
  const trends = trendsQ.data?.points ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-5 w-5 text-secondary" />
            <h1 className="text-2xl font-bold">
              Operator Fleet &amp; Corridor Analytics
            </h1>
          </div>
          <p className="mt-1 text-xs text-muted">
            {ov.organizationName} · {ov.definitionVersion} · Window{" "}
            {ov.window.startDateIst} to {ov.window.endDateIst} (IST) · Updated{" "}
            {formatIstDateTime(ov.computedAtUtc)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {operators.length > 1 && (
            <select
              aria-label="Operator organization selector"
              className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
              value={activeOp._id}
              onChange={(e) => setSelectedOpId(e.target.value)}
            >
              {operators.map((op) => (
                <option key={op._id} value={op._id}>
                  {op.organizationName}
                </option>
              ))}
            </select>
          )}
          <select
            aria-label="Operator analytics mode"
            className="rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs"
            value={dataMode}
            onChange={(e) => setDataMode(e.target.value as AnalyticsDataMode)}
          >
            <option value="SIMULATED">SIMULATED</option>
            <option value="REAL">REAL (Read-Only)</option>
          </select>
          <select
            aria-label="Operator analytics period"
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
          <Button type="button" size="sm" variant="outline" onClick={() => void handleExport()}>
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
        </div>
      </div>

      <Alert variant="info" title="Organization Isolation & K-Anonymity Privacy Notice">
        <p className="text-xs">{ov.privacyNotice}</p>
        <p className="mt-1 text-[11px] text-muted">{ov.attributionPolicy}</p>
      </Alert>

      {exportMsg && <Alert variant="success" title="CSV Export Ready">{exportMsg}</Alert>}
      {exportErr && <Alert variant="error" title="Export Failed">{exportErr}</Alert>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="space-y-1">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Attributed Fleet</span>
            <Building2 className="h-4 w-4 text-primary" />
          </div>
          <p className="text-xl font-bold">{ov.fleetSize} vehicles/drivers</p>
          <p className="text-[11px] text-muted">
            Active in window: {ov.activeDriversInWindow}
          </p>
        </Card>

        <Card className="space-y-1">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Fleet Utilization</span>
            <ShieldCheck className="h-4 w-4 text-secondary" />
          </div>
          <p className="text-xl font-bold">
            {ov.fleetAggregateSuppressed
              ? "Suppressed (<k)"
              : ov.activity.utilizationRate !== null
                ? `${(ov.activity.utilizationRate * 100).toFixed(1)}%`
                : "Unavailable"}
          </p>
          <p className="text-[11px] text-muted">
            {ov.activity.suppressionNote ?? `Covered status: ${ov.activity.availabilityCoverage}`}
          </p>
        </Card>

        <Card className="space-y-1">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Estimated Fleet Fare Total</span>
            <IndianRupee className="h-4 w-4 text-success" />
          </div>
          <p className="text-xl font-bold">
            {formatPaiseToInr(ov.fareActivity.completedRideEstimatedFareTotalPaise)}
          </p>
          <p className="text-[11px] text-muted">
            {ov.fareActivity.completedRidesCount} completed rides ({ov.dataMode})
          </p>
        </Card>

        <Card className="space-y-1">
          <span className="text-xs text-muted">Commutes &amp; Disruptions</span>
          <p className="text-xl font-bold">
            {ov.commutes.fulfilledCount}/{ov.commutes.scheduledDispatchEligibleCount} commutes
          </p>
          <p className="text-[11px] text-muted">
            Incidents ({ov.dataMode}): {ov.disruptions.uniqueIncidentsCount} · Affected:{" "}
            {ov.disruptions.affectedJourneysCount}
          </p>
        </Card>
      </div>

      {/* Station Breakdown with K-Anonymity */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Station Cohort Breakdown (k-anonymity k={stationsQ.data?.kAnonymityMin ?? 5})</CardTitle>
          <Badge variant="simulated">{ov.dataMode}</Badge>
        </div>
        {stationRows.length === 0 ? (
          <p className="text-xs text-muted">No station-attributed fleet rides in this window.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {stationRows.map((st) => (
              <div
                key={st.stationCode}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-2.5"
              >
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold">{st.stationCode}</span>
                  <Badge variant={st.suppressed ? "warning" : "success"}>
                    {st.suppressed ? "Suppressed" : `${st.distinctDriversCount} drivers`}
                  </Badge>
                </div>
                {st.suppressed || !st.metrics ? (
                  <span className="text-muted">{st.suppressionReason}</span>
                ) : (
                  <span>
                    {st.metrics.completedRides}/{st.metrics.assignedRides} completed ·{" "}
                    {formatPaiseToInr(st.metrics.estimatedFareTotalPaise)}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Daily Trend Table */}
      <Card className="space-y-3">
        <CardTitle className="text-base">Daily Organization Summary (IST)</CardTitle>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border text-muted">
              <tr>
                <th className="py-2 pr-3">Date (IST)</th>
                <th className="py-2 pr-3">Assigned</th>
                <th className="py-2 pr-3">Completed</th>
                <th className="py-2">Est. Gross Fare</th>
              </tr>
            </thead>
            <tbody>
              {trends.map((pt) => (
                <tr key={pt.dateIst} className="border-b border-border/50">
                  <td className="py-2 pr-3 font-mono">{pt.dateIst}</td>
                  <td className="py-2 pr-3">{pt.ridesAssignedCount ?? 0}</td>
                  <td className="py-2 pr-3">{pt.completedRidesCount}</td>
                  <td className="py-2">{formatPaiseToInr(pt.estimatedFareTotalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
