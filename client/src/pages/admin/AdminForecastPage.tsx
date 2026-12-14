import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, AlertTriangle, CheckCircle2, Cpu, Database, RefreshCw, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { ConfirmDialog } from "@/components/ui/Modal";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import type { ApiClientError } from "@/services/apiClient";
import * as forecastService from "@/services/forecastService";
import type { AdminForecastModelRecord } from "@/types/forecast";
import { formatIstDateTime } from "@/utils/format";

export function AdminForecastPage() {
  const queryClient = useQueryClient();
  const [activateTarget, setActivateTarget] =
    useState<AdminForecastModelRecord | null>(null);
  const [actionReason, setActionReason] = useState("");

  const modelsQ = useQuery({
    queryKey: ["admin-forecast-models"],
    queryFn: forecastService.fetchAdminForecastModels,
  });
  const qualityQ = useQuery({
    queryKey: ["admin-forecast-quality"],
    queryFn: forecastService.fetchAdminForecastDataQuality,
  });

  const syncMutation = useMutation({
    mutationFn: forecastService.syncAdminForecastModels,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-forecast-models"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-forecast-quality"] });
    },
  });

  const activateMutation = useMutation({
    mutationFn: forecastService.activateAdminForecastModel,
    onSuccess: () => {
      setActivateTarget(null);
      setActionReason("");
      void queryClient.invalidateQueries({ queryKey: ["admin-forecast-models"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-forecast-quality"] });
    },
  });

  const sys = modelsQ.data?.systemStatus;
  const models = modelsQ.data?.models ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold">
            ML Demand Forecasting &amp; Model Governance
          </h1>
          <p className="text-xs text-muted">
            Inspect model registry validation metrics, observation partitions, real-world readiness gates, and safe activation controls.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={syncMutation.isPending}
          onClick={() => syncMutation.mutate()}
        >
          <RefreshCw className="h-4 w-4" />
          {syncMutation.isPending ? "Syncing..." : "Sync Local Registry"}
        </Button>
      </div>

      {sys && (
        <Alert
          variant={sys.realOperationalActive ? "success" : "warning"}
          title={`ML Mode: ${sys.allowedDataMode} · Real Operational Forecasting: ${
            sys.realOperationalActive ? "ACTIVE" : "BLOCKED / INACTIVE"
          }`}
        >
          <div className="space-y-1 text-xs">
            <p>
              FastAPI Reachable: {sys.mlServiceReachable ? "Yes" : "No"} · Active Simulated Model:{" "}
              {sys.mlReadiness?.active_model_version ?? "None"} ({sys.mlReadiness?.active_algorithm ?? "—"}) · Real Observations in DB:{" "}
              {sys.observations.realCount} · Simulated Observations: {sys.observations.simulatedCount}.
            </p>
            <p>{sys.phase6ReadinessNote}</p>
          </div>
        </Alert>
      )}

      {(syncMutation.isError || activateMutation.isError) && (
        <Alert variant="error">
          {((syncMutation.error || activateMutation.error) as ApiClientError)?.message ??
            "Action failed."}
        </Alert>
      )}

      {/* Registry Inventory & Evaluation Metrics */}
      <Card className="space-y-4">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-primary" />
              <CardTitle>Registered Forecasting Models ({models.length})</CardTitle>
            </div>
            <Badge variant="simulated">
              Active Sim: {modelsQ.data?.registryPointers.activeSimulatedVersion ?? "None"}
            </Badge>
          </div>
        </CardHeader>

        {modelsQ.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : modelsQ.isError ? (
          <ErrorState
            message={(modelsQ.error as ApiClientError).message}
            onRetry={() => void modelsQ.refetch()}
          />
        ) : models.length === 0 ? (
          <EmptyState
            title="No synced model artifacts in MongoDB"
            description="Run Python training in ml-service and click Sync Local Registry."
          />
        ) : (
          <div className="space-y-3">
            {models.map((m) => {
              const test15 = m.metricsSummary?.selectedTestByHorizon?.["15"];
              const cov15 = m.metricsSummary?.intervalCoverageByHorizon?.["15"];
              return (
                <div
                  key={m.modelVersion}
                  className="space-y-2 rounded-xl border border-border bg-background p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold">{m.modelVersion}</span>
                      <Badge variant={m.dataMode === "REAL" ? "success" : "simulated"}>
                        {m.dataMode}
                      </Badge>
                      <Badge variant={m.status === "active" ? "success" : "primary"}>
                        {m.status}
                      </Badge>
                    </div>
                    <span className="text-[11px] text-muted">
                      Registered: {formatIstDateTime(m.registeredAtUtc)}
                    </span>
                  </div>

                  <p className="text-[11px] text-muted">
                    Algorithm: <strong>{m.algorithm}</strong> · Schema: v
                    {m.featureSchemaVersion} · SHA-256:{" "}
                    <span className="font-mono">{m.artifactSha256.slice(0, 12)}...</span>
                  </p>

                  {m.metricsSummary?.selectionReason && (
                    <p className="text-[11px] text-muted">{m.metricsSummary.selectionReason}</p>
                  )}

                  {test15 && (
                    <div className="grid gap-2 pt-1 sm:grid-cols-4">
                      <div className="rounded-lg border border-border p-2">
                        <span className="text-[10px] text-muted">15m Test MAE</span>
                        <p className="font-semibold">{test15.mae ?? "—"} req</p>
                      </div>
                      <div className="rounded-lg border border-border p-2">
                        <span className="text-[10px] text-muted">15m Test RMSE</span>
                        <p className="font-semibold">{test15.rmse ?? "—"} req</p>
                      </div>
                      <div className="rounded-lg border border-border p-2">
                        <span className="text-[10px] text-muted">15m WAPE / Bias</span>
                        <p className="font-semibold">
                          {test15.wape ?? "—"} / {test15.signedBias ?? "—"}
                        </p>
                      </div>
                      <div className="rounded-lg border border-border p-2">
                        <span className="text-[10px] text-muted">15m 80% Int Coverage</span>
                        <p className="font-semibold">
                          {cov15?.empiricalCoverage !== null &&
                          cov15?.empiricalCoverage !== undefined
                            ? `${(cov15.empiricalCoverage * 100).toFixed(1)}% (w=${cov15.meanIntervalWidth})`
                            : "—"}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-1">
                    {m.dataMode === "SIMULATED" && m.status !== "active" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setActivateTarget(m);
                          setActionReason("");
                        }}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Activate SIMULATED
                      </Button>
                    )}
                    {m.dataMode === "SIMULATED" && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-warning">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Blocked from REAL operational promotion
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Observation Partitions & Audit Diagnostics */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-3">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-secondary" />
            <CardTitle className="text-sm">Observation &amp; Cache Partitions</CardTitle>
          </div>
          {qualityQ.isLoading ? (
            <Skeleton className="h-24 w-full" />
          ) : qualityQ.data ? (
            <div className="space-y-2 text-xs">
              {qualityQ.data.observationBreakdown.length === 0 ? (
                <p className="text-muted">
                  Zero demand observations ingested in MongoDB yet (ML runs safely in cold-start/time-slot profile mode).
                </p>
              ) : (
                qualityQ.data.observationBreakdown.map((b, i) => (
                  <div
                    key={`${b.dataMode}-${b.coverageState}-${i}`}
                    className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2"
                  >
                    <span>
                      {b.dataMode} · {b.coverageState}
                    </span>
                    <span className="font-semibold">{b.count} rows</span>
                  </div>
                ))
              )}
              {qualityQ.data.cachedForecastBreakdown.map((c, i) => (
                <div
                  key={`${c.dataMode}-${c.freshnessStatus}-${i}`}
                  className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2"
                >
                  <span>
                    Cached Forecasts ({c.dataMode} · {c.freshnessStatus})
                  </span>
                  <span className="font-semibold">{c.count} rows</span>
                </div>
              ))}
            </div>
          ) : null}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-primary" />
            <CardTitle className="text-sm">Recent Forecast Governance Audits</CardTitle>
          </div>
          {qualityQ.data?.recentForecastAudits.length ? (
            <div className="space-y-2 text-xs">
              {qualityQ.data.recentForecastAudits.slice(0, 5).map((a) => (
                <div
                  key={a._id}
                  className="rounded-lg border border-border bg-background px-3 py-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold">{a.actionType}</span>
                    <Badge variant={a.result === "success" ? "success" : "error"}>
                      {a.result}
                    </Badge>
                  </div>
                  <p className="mt-1 text-[11px] text-muted">
                    Target: {a.targetId ?? a.targetResource} ·{" "}
                    {formatIstDateTime(a.timestampUtc)}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-2 text-xs text-muted">
              <AlertTriangle className="h-4 w-4" />
              No forecast governance audit events recorded yet.
            </div>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={Boolean(activateTarget)}
        title={`Activate ${activateTarget?.modelVersion ?? ""}?`}
        description="Updates active MongoDB model pointer for SIMULATED demo mode. SIMULATED artifacts cannot be activated as REAL."
        confirmLabel="Confirm Activation"
        confirmVariant="primary"
        isPending={activateMutation.isPending}
        onClose={() => setActivateTarget(null)}
        onConfirm={() => {
          if (!activateTarget || actionReason.trim().length < 5) return;
          activateMutation.mutate({
            modelVersion: activateTarget.modelVersion,
            targetMode: activateTarget.dataMode,
            reason: actionReason.trim(),
          });
        }}
      >
        <Input
          aria-label="Activation reason"
          placeholder="Reason (e.g., Validated 70-day simulated release)"
          value={actionReason}
          onChange={(e) => setActionReason(e.target.value)}
        />
      </ConfirmDialog>
    </div>
  );
}
