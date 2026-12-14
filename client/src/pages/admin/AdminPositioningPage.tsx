import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Settings2, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { ConfirmDialog } from "@/components/ui/Modal";
import { ErrorState, Skeleton } from "@/components/ui/StateViews";
import type { ApiClientError } from "@/services/apiClient";
import * as positioningService from "@/services/positioningService";
import type { PositioningHorizon } from "@/types/positioning";
import { formatIstDateTime } from "@/utils/format";

export function AdminPositioningPage() {
  const queryClient = useQueryClient();
  const [horizon, setHorizon] = useState<PositioningHorizon>(15);
  const [cooldownSeconds, setCooldownSeconds] = useState(480);
  const [maxDeadheadMeters, setMaxDeadheadMeters] = useState(4500);
  const [simZoneCap, setSimZoneCap] = useState(6);
  const [allowReal, setAllowReal] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const diagQ = useQuery({
    queryKey: ["admin-positioning-diagnostics"],
    queryFn: positioningService.fetchAdminPositioningDiagnostics,
  });

  const policiesQ = useQuery({
    queryKey: ["admin-positioning-policies"],
    queryFn: positioningService.fetchAdminPositioningPolicies,
  });

  const supplyQ = useQuery({
    queryKey: ["admin-corridor-supply", horizon],
    queryFn: () =>
      positioningService.fetchCorridorSupply("purple-indiranagar-whitefield", horizon),
  });

  const activePolicy = policiesQ.data?.activePolicy;
  useEffect(() => {
    if (activePolicy) {
      setCooldownSeconds(activePolicy.cooldownSeconds);
      setMaxDeadheadMeters(activePolicy.maxDeadheadMeters);
      setSimZoneCap(activePolicy.simulatedZoneDefaultCapacity);
      setAllowReal(activePolicy.allowRealOperationalPositioning);
    }
  }, [activePolicy]);

  useEffect(() => {
    const onSocketEvent = () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-positioning-diagnostics"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-corridor-supply"] });
    };
    window.addEventListener("mp:positioning-socket", onSocketEvent);
    return () => window.removeEventListener("mp:positioning-socket", onSocketEvent);
  }, [queryClient]);

  const updateMutation = useMutation({
    mutationFn: positioningService.updateAdminPositioningPolicy,
    onSuccess: () => {
      setConfirmOpen(false);
      setReason("");
      void queryClient.invalidateQueries({ queryKey: ["admin-positioning-diagnostics"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-positioning-policies"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-corridor-supply"] });
    },
  });

  if (diagQ.isLoading || policiesQ.isLoading) {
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
        message={(diagQ.error as ApiClientError)?.message ?? "Failed to load admin positioning diagnostics."}
        onRetry={() => void diagQ.refetch()}
      />
    );
  }

  const { gate, counts, zoneStats } = diagQ.data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">
            Driver Positioning Governance &amp; Diagnostics
          </h1>
          <p className="text-xs text-muted">
            Inspect zone readiness, operational lock gates, anti-herding policy weights, and corridor supply snapshots.
          </p>
        </div>
        <Badge variant={gate.realOperationalEnabled ? "success" : "simulated"}>
          Active Mode: {gate.effectiveMode}
        </Badge>
      </div>

      <Alert
        variant={gate.realOperationalEnabled ? "success" : "warning"}
        title={
          gate.realOperationalEnabled
            ? "Real Operational Positioning ACTIVE"
            : "Real Operational Positioning LOCKED (Fail-Closed)"
        }
      >
        {gate.blockingReasons.length === 0 ? (
          <p>All operational prerequisites are satisfied.</p>
        ) : (
          <ul className="list-disc pl-4 space-y-0.5">
            {gate.blockingReasons.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        )}
      </Alert>

      {updateMutation.isError && (
        <Alert variant="error">
          {(updateMutation.error as ApiClientError).message}
        </Alert>
      )}
      {updateMutation.isSuccess && (
        <Alert variant="success">
          Updated positioning policy version: {updateMutation.data.policy.versionTag}
        </Alert>
      )}

      {/* Diagnostics KPI Grid */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">Approved Drivers / Vehicles</p>
          <p className="mt-1 text-xl font-bold">
            {counts.approvedDriversCount} / {counts.approvedActiveVehiclesCount}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Fresh Locations / Commitments</p>
          <p className="mt-1 text-xl font-bold">
            {counts.freshLocationCounts} / {counts.activeCommitmentsCount}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Real vs Sim Demand Obs</p>
          <p className="mt-1 text-xl font-bold">
            {counts.realObsCount} / {counts.simObsCount}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Field-Verified Active Zones</p>
          <p className="mt-1 text-xl font-bold">
            {gate.fieldVerifiedActiveZonesCount}
          </p>
        </Card>
      </div>

      {/* Zone Breakdown + Policy Edit */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-3">
          <CardHeader>
            <CardTitle className="text-base">Pickup Zone Eligibility Breakdown</CardTitle>
          </CardHeader>
          <div className="space-y-2 text-xs">
            {zoneStats.map((zs, i) => (
              <div
                key={i}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2"
              >
                <span>
                  review=<strong>{zs._id.reviewStatus}</strong> · op=
                  <strong>{zs._id.operationalStatus}</strong> · capacity=
                  {zs._id.hasCapacity ? "set" : "null"}
                </span>
                <Badge
                  variant={
                    zs._id.reviewStatus === "field_verified" &&
                    zs._id.operationalStatus === "active"
                      ? "success"
                      : "warning"
                  }
                >
                  {zs.count} zones
                </Badge>
              </div>
            ))}
          </div>
        </Card>

        <Card className="space-y-4">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Settings2 className="h-4 w-4 text-primary" />
              <CardTitle className="text-base">
                Policy Governance ({activePolicy?.versionTag ?? "—"})
              </CardTitle>
            </div>
            {activePolicy?.validatedForRealOperations ? (
              <CheckCircle2 className="h-4 w-4 text-success" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-warning" />
            )}
          </CardHeader>

          <div className="grid gap-3 sm:grid-cols-3 text-xs">
            <div>
              <label htmlFor="pol-cooldown" className="block font-medium">
                Cooldown (sec)
              </label>
              <Input
                id="pol-cooldown"
                type="number"
                value={cooldownSeconds}
                onChange={(e) => setCooldownSeconds(Number(e.target.value))}
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="pol-deadhead" className="block font-medium">
                Max Deadhead (m)
              </label>
              <Input
                id="pol-deadhead"
                type="number"
                value={maxDeadheadMeters}
                onChange={(e) => setMaxDeadheadMeters(Number(e.target.value))}
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="pol-simcap" className="block font-medium">
                Sim Zone Cap
              </label>
              <Input
                id="pol-simcap"
                type="number"
                value={simZoneCap}
                onChange={(e) => setSimZoneCap(Number(e.target.value))}
                className="mt-1"
              />
            </div>
          </div>

          <label className="flex items-start gap-2 rounded-lg border border-border bg-background p-2.5 text-xs">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-primary"
              checked={allowReal}
              onChange={(e) => setAllowReal(e.target.checked)}
            />
            <span>
              Request Real Operational Positioning (blocked server-side unless environment lock, REAL demand data, field-verified zones, and validated service rate are all active).
            </span>
          </label>

          <div className="space-y-2 text-xs">
            <label htmlFor="pol-reason" className="block font-medium">
              Audit Reason (min 5 characters)
            </label>
            <Input
              id="pol-reason"
              placeholder="e.g. Tune anti-churn cooldown to 480s after corridor simulation"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <Button
            type="button"
            disabled={reason.trim().length < 5 || updateMutation.isPending}
            onClick={() => setConfirmOpen(true)}
          >
            Save Policy Version
          </Button>
        </Card>
      </div>

      {/* Corridor Supply Diagnostics */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">
            Corridor Station Supply Snapshots ({supplyQ.data?.dataMode ?? "—"})
          </CardTitle>
          <div className="flex gap-1.5">
            {([5, 15, 30] as const).map((h) => (
              <Button
                key={h}
                type="button"
                size="sm"
                variant={horizon === h ? "primary" : "outline"}
                onClick={() => setHorizon(h)}
              >
                {h}m
              </Button>
            ))}
          </div>
        </div>
        {supplyQ.data && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-muted">
                  <th className="py-2 pr-3">Station</th>
                  <th className="py-2 pr-3">Present Veh (Seats)</th>
                  <th className="py-2 pr-3">Incoming Veh (Seats)</th>
                  <th className="py-2 pr-3">Demand Req</th>
                  <th className="py-2 pr-3">Est. Service Cap</th>
                  <th className="py-2 pr-3">Net Gap</th>
                  <th className="py-2">Coverage</th>
                </tr>
              </thead>
              <tbody>
                {supplyQ.data.stations.map((s) => (
                  <tr key={s.stationCode} className="border-b border-border/60">
                    <td className="py-2 pr-3 font-medium">
                      {s.stationName} ({s.stationCode})
                    </td>
                    <td className="py-2 pr-3">
                      {s.presentVehicles} ({s.presentSeats})
                    </td>
                    <td className="py-2 pr-3">
                      {s.incomingCommittedVehicles} ({s.incomingCommittedSeats})
                    </td>
                    <td className="py-2 pr-3">{s.comparableDemandRequests ?? "—"}</td>
                    <td className="py-2 pr-3">
                      {s.estimatedRequestServingCapacity ?? "Unvalidated"}
                    </td>
                    <td className="py-2 pr-3 font-semibold">
                      {s.demandGapRequests ?? "Unknown"}
                    </td>
                    <td className="py-2">
                      <Badge
                        variant={
                          s.coverageStatus === "observed_population"
                            ? "simulated"
                            : "warning"
                        }
                      >
                        {s.coverageStatus}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Policy Version History */}
      <Card className="space-y-2">
        <CardHeader>
          <CardTitle className="text-sm">Policy Version History</CardTitle>
        </CardHeader>
        <div className="space-y-2 text-xs">
          {(policiesQ.data?.policies ?? []).slice(0, 6).map((p) => (
            <div
              key={p._id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2"
            >
              <span>
                <strong>{p.versionTag}</strong> · cooldown={p.cooldownSeconds}s · deadhead=
                {p.maxDeadheadMeters}m · realFlag={String(p.allowRealOperationalPositioning)}
                {p.updateReason ? ` — "${p.updateReason}"` : ""}
              </span>
              <div className="flex items-center gap-2">
                <Badge variant={p.status === "active" ? "success" : "default"}>
                  {p.status}
                </Badge>
                <span className="text-[11px] text-muted">
                  {formatIstDateTime(p.updatedAt)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() =>
          updateMutation.mutate({
            cooldownSeconds,
            maxDeadheadMeters,
            simulatedZoneDefaultCapacity: simZoneCap,
            allowRealOperationalPositioning: allowReal,
            reason: reason.trim(),
          })
        }
        title="Publish new positioning policy version?"
        description="Creates an audited immutable positioning policy version affecting TTLs, anti-herding thresholds, and operational mode checks."
        confirmLabel="Publish Policy"
        isPending={updateMutation.isPending}
      />
    </div>
  );
}
