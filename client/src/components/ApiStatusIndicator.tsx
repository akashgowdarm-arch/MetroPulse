import { Activity, AlertTriangle, CheckCircle2, Database, RefreshCw, Cpu } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useHealthStatus } from "@/hooks/useHealthStatus";

export function ApiStatusIndicator() {
  const { data, isLoading, isError, error, refetch, isFetching } = useHealthStatus();

  if (isLoading) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex items-center justify-between rounded-xl border border-border bg-surface p-4"
      >
        <div className="flex items-center gap-3">
          <Activity className="h-5 w-5 animate-pulse text-primary" />
          <div>
            <p className="text-sm font-medium">Checking backend connectivity...</p>
            <p className="text-xs text-muted">Contacting /api/v1/health</p>
          </div>
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-xl border border-error/40 bg-error/10 p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-error" />
          <div>
            <p className="text-sm font-semibold text-foreground">
              Backend API unreachable
            </p>
            <p className="text-xs text-muted">
              {error?.message ?? "Ensure the Express server is running on port 5000."}
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void refetch()}
          disabled={isFetching}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
          Retry
        </Button>
      </div>
    );
  }

  const dbConnected = data.dependencies.database.status === "connected";
  const mlConnected = data.dependencies.mlService.status === "connected";

  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-xl border border-border bg-surface p-4"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <CheckCircle2
            className={`h-5 w-5 shrink-0 ${
              data.status === "ok" ? "text-success" : "text-warning"
            }`}
          />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-semibold">
                API Status: {data.status === "ok" ? "Connected" : "Degraded"}
              </p>
              <span className="rounded-full border border-secondary/40 bg-secondary/15 px-2 py-0.5 text-[11px] font-medium text-violet-800 dark:text-violet-300">
                Data mode: {data.dataMode}
              </span>
            </div>
            <p className="text-xs text-muted">
              {data.service} v{data.version} · Checked{" "}
              {new Date(data.timestamp).toLocaleTimeString()}
            </p>
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => void refetch()}
          disabled={isFetching}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      <div className="mt-3 grid gap-2 border-t border-border pt-3 sm:grid-cols-2">
        <div className="flex items-center gap-2 text-xs">
          <Database className={`h-4 w-4 ${dbConnected ? "text-success" : "text-warning"}`} />
          <span className="text-muted">MongoDB ({data.dependencies.database.name}):</span>
          <span className="font-medium capitalize">
            {data.dependencies.database.status}
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <Cpu className={`h-4 w-4 ${mlConnected ? "text-success" : "text-muted"}`} />
          <span className="text-muted">ML Service (optional):</span>
          <span className="font-medium capitalize">
            {data.dependencies.mlService.status}
          </span>
        </div>
      </div>
    </div>
  );
}
