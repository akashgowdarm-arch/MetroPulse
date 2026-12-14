import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, Settings2, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { ConfirmDialog } from "@/components/ui/Modal";
import { ErrorState, Skeleton } from "@/components/ui/StateViews";
import type { ApiClientError } from "@/services/apiClient";
import * as poolingService from "@/services/poolingService";
import { formatIstDateTime, formatPaiseToInr } from "@/utils/format";

export function AdminPoolingPage() {
  const queryClient = useQueryClient();
  const [minScore, setMinScore] = useState(45);
  const [poolSeats, setPoolSeats] = useState(9);
  const [baseFarePaise, setBaseFarePaise] = useState(3000);
  const [perKmPaise, setPerKmPaise] = useState(1500);
  const [attributionMethod, setAttributionMethod] = useState<
    "segment_seat_proportional" | "equal_party_split"
  >("segment_seat_proportional");
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const diagQ = useQuery({
    queryKey: ["admin-pooling-diagnostics"],
    queryFn: poolingService.fetchAdminPoolingDiagnostics,
  });

  useEffect(() => {
    if (diagQ.data) {
      setMinScore(diagQ.data.activePoolingPolicy.minCompatibilityScore);
      setPoolSeats(diagQ.data.activePoolingPolicy.simulatedPoolSeatsPerZoneWindow);
      if (diagQ.data.activeSimFarePolicy) {
        setBaseFarePaise(diagQ.data.activeSimFarePolicy.baseFarePaise);
        setPerKmPaise(diagQ.data.activeSimFarePolicy.perKmRatePaise);
        setAttributionMethod(diagQ.data.activeSimFarePolicy.attributionMethod);
      }
    }
  }, [diagQ.data]);

  const updateMutation = useMutation({
    mutationFn: poolingService.updateAdminPoolingPolicy,
    onSuccess: () => {
      setConfirmOpen(false);
      setReason("");
      void queryClient.invalidateQueries({ queryKey: ["admin-pooling-diagnostics"] });
    },
  });

  const reconcileMutation = useMutation({
    mutationFn: poolingService.reconcileAdminPooling,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-pooling-diagnostics"] });
    },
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
        message={(diagQ.error as ApiClientError)?.message ?? "Unable to load pooling diagnostics."}
        onRetry={() => void diagQ.refetch()}
      />
    );
  }

  const d = diagQ.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">
            Micro-Pooling &amp; Fare Allocation Governance
          </h1>
          <p className="text-xs text-muted">
            Inspect operational release blockers, active capacity holds, reconciliation sweeps, and simulation fare policies.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={d.gate.realOperationalEnabled ? "success" : "simulated"}>
            Mode: {d.gate.effectiveMode}
          </Badge>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={reconcileMutation.isPending}
            onClick={() => reconcileMutation.mutate()}
          >
            <RefreshCw className="h-4 w-4" />
            Reconcile Expired Holds
          </Button>
        </div>
      </div>

      <Alert
        variant="warning"
        title="REAL Operational Pooling LOCKED (Fail-Closed)"
      >
        <ul className="list-disc pl-4 space-y-0.5">
          {d.gate.blockingReasons.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      </Alert>

      {(updateMutation.isError || reconcileMutation.isError) && (
        <Alert variant="error">
          {((updateMutation.error || reconcileMutation.error) as ApiClientError)?.message}
        </Alert>
      )}
      {reconcileMutation.isSuccess && (
        <Alert variant="success">
          Reconciliation complete: {reconcileMutation.data.reconciled.expiredProposals} expired proposals,{" "}
          {reconcileMutation.data.reconciled.releasedHolds} released holds.
        </Alert>
      )}

      {/* Diagnostics Counts */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">Active Capacity Holds</p>
          <p className="mt-1 text-xl font-bold">{d.activeHoldsCount}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Pooling Policy Version</p>
          <p className="mt-1 text-sm font-bold">{d.activePoolingPolicy.versionTag}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Sim Fare Base / Km</p>
          <p className="mt-1 text-sm font-bold">
            {d.activeSimFarePolicy
              ? `${formatPaiseToInr(d.activeSimFarePolicy.baseFarePaise)} / ${formatPaiseToInr(
                  d.activeSimFarePolicy.perKmRatePaise
                )}`
              : "Unset"}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Pool Seat Cap / Zone Window</p>
          <p className="mt-1 text-xl font-bold">
            {d.activePoolingPolicy.simulatedPoolSeatsPerZoneWindow}
          </p>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* State Counts & Active Pools */}
        <Card className="space-y-3">
          <CardHeader>
            <CardTitle className="text-base">
              Aggregate Intents, Proposals &amp; Pool Counters
            </CardTitle>
          </CardHeader>
          <div className="space-y-2 text-xs">
            <p className="font-semibold">Intents by Mode &amp; State</p>
            {d.intentCounts.length === 0 ? (
              <p className="text-muted">No pooling intents logged yet.</p>
            ) : (
              d.intentCounts.map((ic, i) => (
                <div
                  key={i}
                  className="flex justify-between rounded-lg border border-border bg-background px-3 py-1.5"
                >
                  <span>
                    {ic._id.dataMode} · {ic._id.state}
                  </span>
                  <Badge>{ic.count}</Badge>
                </div>
              ))
            )}

            <p className="pt-2 font-semibold">Proposals by Mode &amp; State</p>
            {d.proposalCounts.length === 0 ? (
              <p className="text-muted">No pooling proposals logged yet.</p>
            ) : (
              d.proposalCounts.map((pc, i) => (
                <div
                  key={i}
                  className="flex justify-between rounded-lg border border-border bg-background px-3 py-1.5"
                >
                  <span>
                    {pc._id.dataMode} · {pc._id.state}
                  </span>
                  <Badge>{pc.count}</Badge>
                </div>
              ))
            )}
          </div>
        </Card>

        {/* Policy Update Form */}
        <Card className="space-y-4">
          <CardHeader className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-primary" />
              <CardTitle className="text-base">
                Simulation Policy &amp; Tariff Tuning
              </CardTitle>
            </div>
            <ShieldAlert className="h-4 w-4 text-warning" />
          </CardHeader>

          <div className="grid gap-3 sm:grid-cols-2 text-xs">
            <div>
              <label htmlFor="admin-pool-score" className="block font-medium">
                Min Compatibility Score (0-100)
              </label>
              <Input
                id="admin-pool-score"
                type="number"
                value={minScore}
                onChange={(e) => setMinScore(Number(e.target.value))}
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="admin-pool-seats" className="block font-medium">
                Simulated Zone Pool Seats
              </label>
              <Input
                id="admin-pool-seats"
                type="number"
                value={poolSeats}
                onChange={(e) => setPoolSeats(Number(e.target.value))}
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="admin-fare-base" className="block font-medium">
                Sim Base Fare (Paise)
              </label>
              <Input
                id="admin-fare-base"
                type="number"
                value={baseFarePaise}
                onChange={(e) => setBaseFarePaise(Number(e.target.value))}
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="admin-fare-km" className="block font-medium">
                Sim Per-Km Rate (Paise)
              </label>
              <Input
                id="admin-fare-km"
                type="number"
                value={perKmPaise}
                onChange={(e) => setPerKmPaise(Number(e.target.value))}
                className="mt-1"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="admin-fare-attr" className="block font-medium">
                Fare Attribution Policy
              </label>
              <Select
                id="admin-fare-attr"
                value={attributionMethod}
                onChange={(e) =>
                  setAttributionMethod(
                    e.target.value as "segment_seat_proportional" | "equal_party_split"
                  )
                }
                className="mt-1"
              >
                <option value="segment_seat_proportional">
                  Segment Seat-Proportional Split
                </option>
                <option value="equal_party_split">Equal Party Split</option>
              </Select>
            </div>
          </div>

          <div className="space-y-1 text-xs">
            <label htmlFor="admin-pool-reason" className="block font-medium">
              Audit Reason (min 5 characters)
            </label>
            <Input
              id="admin-pool-reason"
              placeholder="e.g. Tune segment proportional threshold after corridor benchmark"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <Button
            type="button"
            disabled={reason.trim().length < 5 || updateMutation.isPending}
            onClick={() => setConfirmOpen(true)}
          >
            Publish Pooling Policy
          </Button>
        </Card>
      </div>

      {/* Audit Stream */}
      <Card className="space-y-2">
        <CardHeader>
          <CardTitle className="text-sm">Recent Pooling Governance Audits</CardTitle>
        </CardHeader>
        <div className="space-y-1.5 text-xs">
          {d.recentAudits.slice(0, 6).map((a) => (
            <div
              key={a._id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2"
            >
              <span>
                <strong>{a.actionType}</strong> · {a.targetResource} ({a.result})
              </span>
              <span className="text-[11px] text-muted">
                {formatIstDateTime(a.timestampUtc)}
              </span>
            </div>
          ))}
        </div>
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() =>
          updateMutation.mutate({
            minCompatibilityScore: minScore,
            simulatedPoolSeatsPerZoneWindow: poolSeats,
            baseFarePaise,
            perKmRatePaise: perKmPaise,
            attributionMethod,
            reason: reason.trim(),
          })
        }
        title="Publish updated simulation pooling & fare policy?"
        description="Creates new versioned pooling and fictional simulation fare policies with an immutable audit record."
        confirmLabel="Publish Policy"
        isPending={updateMutation.isPending}
      />
    </div>
  );
}
