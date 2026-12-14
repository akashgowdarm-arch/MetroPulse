import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Lock, RefreshCw, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { ConfirmDialog } from "@/components/ui/Modal";
import { Skeleton } from "@/components/ui/StateViews";
import type { ApiClientError } from "@/services/apiClient";
import * as commutesService from "@/services/commutesService";

export function AdminCommutesPage() {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState("");
  const [horizonDays, setHorizonDays] = useState("14");
  const [matchingLead, setMatchingLead] = useState("45");
  const [dispatchLead, setDispatchLead] = useState("20");
  const [confirmSave, setConfirmSave] = useState(false);
  const [reconcileResult, setReconcileResult] = useState<string | null>(null);

  const diagQ = useQuery({
    queryKey: ["admin-commutes-diagnostics"],
    queryFn: commutesService.fetchAdminCommuteDiagnostics,
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin-commutes-diagnostics"] });
  };

  const reconcileMutation = useMutation({
    mutationFn: (dryRun: boolean) =>
      commutesService.adminReconcileCommutes({ reason: reason.trim(), dryRun }),
    onSuccess: (res) => {
      setReconcileResult(
        `${res.dryRun ? "Dry-Run Preview" : "Reconciliation"}: ${JSON.stringify(res.summary)}`
      );
      invalidate();
    },
  });

  const policyMutation = useMutation({
    mutationFn: () =>
      commutesService.adminUpdateCommutePolicy({
        defaultHorizonDays: Number(horizonDays),
        matchingLeadMinutes: Number(matchingLead),
        dispatchLeadMinutes: Number(dispatchLead),
        reason: reason.trim(),
      }),
    onSuccess: () => {
      setConfirmSave(false);
      invalidate();
    },
  });

  const realAttemptMutation = useMutation({
    mutationFn: () =>
      commutesService.adminUpdateCommutePolicy({
        allowRealOperationalCommutes: true,
        reason: reason.trim(),
      }),
    onSuccess: invalidate,
  });

  const diag = diagQ.data;
  const activeError =
    reconcileMutation.error || policyMutation.error || realAttemptMutation.error;
  const validReason = reason.trim().length >= 5;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Recurring Commutes Governance & Scheduler</h1>
          <p className="text-xs text-muted">
            Monitor bounded commute occurrence generation, lease health, failure codes, and Phase 9 release gates.
          </p>
        </div>
        {diag && (
          <Badge variant={diag.gate.realOperationalEnabled ? "success" : "simulated"}>
            {diag.gate.realOperationalEnabled
              ? "REAL ACTIVE"
              : "SIMULATED ONLY · REAL LOCKED"}
          </Badge>
        )}
      </div>

      {activeError && (
        <Alert variant="error" title="Governance Action Blocked">
          {(activeError as ApiClientError).message}
        </Alert>
      )}
      {reconcileResult && <Alert variant="info">{reconcileResult}</Alert>}

      {diagQ.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : diag ? (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="space-y-3 border-amber-300/60 dark:border-amber-800/60">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-amber-600" />
                <CardTitle className="text-sm">
                  REAL Operational Commutes Gate ({diag.gate.effectiveMode})
                </CardTitle>
              </div>
              <p className="text-xs text-muted">
                Policy version: <strong>{diag.policy.versionTag}</strong> · Reverse direction:{" "}
                <strong>{diag.policy.reverseDirectionMode}</strong>
              </p>
              <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
                {diag.gate.blockingReasons.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!validReason || realAttemptMutation.isPending}
                onClick={() => realAttemptMutation.mutate()}
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Verify Real-Mode Gate Lock
              </Button>
            </Card>

            <Card className="space-y-3">
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-primary" />
                <CardTitle className="text-sm">Scheduler Worker & Counts</CardTitle>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded border border-border p-2">
                  <p className="text-[11px] text-muted">Lease Status</p>
                  <p className="font-semibold">
                    {diag.schedulerHealth.lease?.status ?? "idle"} (attempts:{" "}
                    {diag.schedulerHealth.lease?.attemptCount ?? 0})
                  </p>
                </div>
                <div className="rounded border border-border p-2">
                  <p className="text-[11px] text-muted">Upcoming Signal</p>
                  <p className="font-semibold">
                    {diag.upcomingSignalSummary.totalUpcomingOccurrences} occurrence(s) in{" "}
                    {diag.upcomingSignalSummary.bucketCount} window(s)
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {diag.occurrenceBreakdown.map((o) => (
                  <Badge key={o.status} variant="default">
                    {o.status}: {o.count}
                  </Badge>
                ))}
              </div>
            </Card>
          </div>

          <Card className="space-y-4">
            <CardHeader>
              <CardTitle className="text-sm">
                Audited Policy Tuning & Bounded Reconciliation
              </CardTitle>
              <p className="text-xs text-muted">
                Policy edits affect only unconsented future occurrences. Every change or manual reconciliation requires an audit reason (min 5 chars).
              </p>
            </CardHeader>

            <div className="grid gap-3 sm:grid-cols-4">
              <div>
                <label htmlFor="admin-commute-reason" className="block text-xs font-medium">
                  Audit Reason (Required)
                </label>
                <Input
                  id="admin-commute-reason"
                  placeholder="e.g. Tune corridor matching window"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="mt-1"
                />
              </div>
              <div>
                <label htmlFor="admin-commute-horizon" className="block text-xs font-medium">
                  Horizon Days (7–30)
                </label>
                <Input
                  id="admin-commute-horizon"
                  type="number"
                  value={horizonDays}
                  onChange={(e) => setHorizonDays(e.target.value)}
                  className="mt-1"
                />
              </div>
              <div>
                <label htmlFor="admin-commute-match-lead" className="block text-xs font-medium">
                  Match Lead (min)
                </label>
                <Input
                  id="admin-commute-match-lead"
                  type="number"
                  value={matchingLead}
                  onChange={(e) => setMatchingLead(e.target.value)}
                  className="mt-1"
                />
              </div>
              <div>
                <label htmlFor="admin-commute-dispatch-lead" className="block text-xs font-medium">
                  Dispatch Lead (min)
                </label>
                <Input
                  id="admin-commute-dispatch-lead"
                  type="number"
                  value={dispatchLead}
                  onChange={(e) => setDispatchLead(e.target.value)}
                  className="mt-1"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!validReason || reconcileMutation.isPending}
                onClick={() => reconcileMutation.mutate(true)}
              >
                Dry-Run Reconcile Preview
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!validReason || reconcileMutation.isPending}
                onClick={() => reconcileMutation.mutate(false)}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Run Bounded Scheduler Tick
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!validReason || policyMutation.isPending}
                onClick={() => setConfirmSave(true)}
              >
                Publish Policy Version
              </Button>
            </div>
          </Card>

          <Card className="space-y-2">
            <CardTitle className="text-sm">Recent Safe Worker Error Codes</CardTitle>
            {diag.recentErrors.length === 0 ? (
              <p className="text-xs text-muted">No occurrence errors logged.</p>
            ) : (
              <div className="space-y-1.5 text-xs">
                {diag.recentErrors.map((e) => (
                  <div
                    key={e.occurrenceCode}
                    className="flex items-center justify-between rounded border border-border px-3 py-1.5"
                  >
                    <span>
                      <strong>{e.occurrenceCode}</strong> · {e.stationCode} ({e.status}) —{" "}
                      {e.lastErrorCode}
                    </span>
                    <span className="text-[11px] text-muted">retries: {e.retryCount}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </>
      ) : null}

      <ConfirmDialog
        open={confirmSave}
        title="Confirm Commute Policy Version Update"
        description="Updates apply only to newly materialized or unconsented future occurrences. Already consented or handed-off journeys retain their prior terms."
        confirmLabel="Publish Policy"
        onClose={() => setConfirmSave(false)}
        onConfirm={() => policyMutation.mutate()}
        isPending={policyMutation.isPending}
      />
    </div>
  );
}
