import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, ShieldAlert, Sliders, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { ConfirmDialog } from "@/components/ui/Modal";
import { Input } from "@/components/ui/Input";
import { ErrorState, Skeleton } from "@/components/ui/StateViews";
import type { ApiClientError } from "@/services/apiClient";
import * as ridesService from "@/services/ridesService";
import { formatIstDateTime } from "@/utils/format";

export function AdminRidesPage() {
  const queryClient = useQueryClient();
  const [requestTtlSeconds, setRequestTtlSeconds] = useState(600);
  const [offerTtlSeconds, setOfferTtlSeconds] = useState(45);
  const [maxOfferRounds, setMaxOfferRounds] = useState(4);
  const [reason, setReason] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [actionTarget, setActionTarget] = useState<{
    kind: "cancel_req" | "expire_offer" | "flag_ride";
    id: string;
    label: string;
  } | null>(null);
  const [actionReason, setActionReason] = useState("");

  const diagQ = useQuery({
    queryKey: ["admin-rides-diagnostics"],
    queryFn: ridesService.fetchAdminRidesDiagnostics,
  });

  useEffect(() => {
    if (diagQ.data) {
      setRequestTtlSeconds(diagQ.data.policy.requestTtlSeconds);
      setOfferTtlSeconds(diagQ.data.policy.offerTtlSeconds);
      setMaxOfferRounds(diagQ.data.policy.maxOfferRounds);
    }
  }, [diagQ.data]);

  const invalidate = () =>
    void queryClient.invalidateQueries({ queryKey: ["admin-rides-diagnostics"] });

  const reconcileMutation = useMutation({
    mutationFn: ridesService.reconcileAdminRides,
    onSuccess: invalidate,
  });

  const policyMutation = useMutation({
    mutationFn: ridesService.updateAdminRidePolicy,
    onSuccess: () => {
      setConfirmOpen(false);
      setReason("");
      invalidate();
    },
  });

  const interveneMutation = useMutation({
    mutationFn: async () => {
      if (!actionTarget) return;
      if (actionTarget.kind === "cancel_req") {
        await ridesService.adminCancelRideRequest(actionTarget.id, actionReason.trim());
      } else if (actionTarget.kind === "expire_offer") {
        await ridesService.adminExpireRideOffer(actionTarget.id, actionReason.trim());
      } else {
        await ridesService.adminFlagRideSupport(actionTarget.id, {
          reason: actionReason.trim(),
          markInterrupted: true,
        });
      }
    },
    onSuccess: () => {
      setActionTarget(null);
      setActionReason("");
      invalidate();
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
        message={(diagQ.error as ApiClientError)?.message ?? "Unable to load ride diagnostics."}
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
            Real-Time Ride Coordination Governance
          </h1>
          <p className="text-xs text-muted">
            Monitor release blockers, active driver/vehicle locks, offer timeouts, reconciliation sweeps, and support escalations.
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
            Reconcile Stale Offers &amp; Requests
          </Button>
        </div>
      </div>

      <Alert variant="warning" title="REAL Ride Dispatch LOCKED (Fail-Closed)">
        <ul className="list-disc pl-4 space-y-0.5">
          {d.gate.blockingReasons.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      </Alert>

      {(policyMutation.isError || reconcileMutation.isError || interveneMutation.isError) && (
        <Alert variant="error">
          {
            ((policyMutation.error || reconcileMutation.error || interveneMutation.error) as ApiClientError)
              ?.message
          }
        </Alert>
      )}
      {reconcileMutation.isSuccess && (
        <Alert variant="success">
          Reconciled cleanly: {reconcileMutation.data.reconciled.expiredOffers} expired offers,{" "}
          {reconcileMutation.data.reconciled.expiredRequests} expired requests,{" "}
          {reconcileMutation.data.reconciled.closedChatThreads} closed chat threads.
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">Ride Policy Version</p>
          <p className="mt-1 text-sm font-bold">{d.policy.versionTag}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Active Pending Offers</p>
          <p className="mt-1 text-xl font-bold">{d.activeOffers.length}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Open Ride Requests</p>
          <p className="mt-1 text-xl font-bold">{d.activeRequests.length}</p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Logged Recent Rides</p>
          <p className="mt-1 text-xl font-bold">{d.recentRides.length}</p>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-3">
          <CardHeader>
            <CardTitle className="text-base">
              Active Requests, Pending Offers &amp; Recent Rides (Sanitized)
            </CardTitle>
          </CardHeader>
          <div className="space-y-2 text-xs">
            <p className="font-semibold">Open Ride Requests ({d.activeRequests.length})</p>
            {d.activeRequests.length === 0 ? (
              <p className="text-muted">No open unassigned requests.</p>
            ) : (
              d.activeRequests.map((rq) => (
                <div
                  key={rq.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2"
                >
                  <span>
                    <strong>{rq.requestCode}</strong> · {rq.pickupStationCode}/{rq.pickupZoneCode} ({rq.requiredSeats} seats · {rq.status})
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setActionTarget({
                        kind: "cancel_req",
                        id: rq.id,
                        label: `Cancel unboarded request ${rq.requestCode}`,
                      })
                    }
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel Unboarded
                  </Button>
                </div>
              ))
            )}

            <p className="pt-2 font-semibold">Recent Rides ({d.recentRides.length})</p>
            {d.recentRides.length === 0 ? (
              <p className="text-muted">No simulated rides created yet.</p>
            ) : (
              d.recentRides.map((rd) => (
                <div
                  key={rd.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2"
                >
                  <div>
                    <strong>{rd.rideCode}</strong> ({rd.rideType}) · {rd.pickupStationCode} ·{" "}
                    <Badge>{rd.status}</Badge> (v{rd.aggregateVersion})
                  </div>
                  {["assigned", "driver_en_route", "driver_arrived", "boarding", "in_progress"].includes(
                    rd.status
                  ) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setActionTarget({
                          kind: "flag_ride",
                          id: rd.id,
                          label: `Interrupt / Flag ride ${rd.rideCode} for support`,
                        })
                      }
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      Flag Interrupted
                    </Button>
                  )}
                </div>
              ))
            )}
          </div>
        </Card>

        <Card className="space-y-4">
          <CardHeader className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-primary" />
            <CardTitle className="text-base">Simulation Ride Policy Controls</CardTitle>
          </CardHeader>
          <div className="grid gap-3 sm:grid-cols-2 text-xs">
            <div>
              <label htmlFor="admin-ride-req-ttl" className="block font-medium">
                Request Search TTL (s)
              </label>
              <Input
                id="admin-ride-req-ttl"
                type="number"
                value={requestTtlSeconds}
                onChange={(e) => setRequestTtlSeconds(Number(e.target.value))}
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="admin-ride-offer-ttl" className="block font-medium">
                Driver Offer Timeout (s)
              </label>
              <Input
                id="admin-ride-offer-ttl"
                type="number"
                value={offerTtlSeconds}
                onChange={(e) => setOfferTtlSeconds(Number(e.target.value))}
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="admin-ride-rounds" className="block font-medium">
                Max Driver Offer Rounds
              </label>
              <Input
                id="admin-ride-rounds"
                type="number"
                value={maxOfferRounds}
                onChange={(e) => setMaxOfferRounds(Number(e.target.value))}
                className="mt-1"
              />
            </div>
          </div>

          <div className="space-y-1 text-xs">
            <label htmlFor="admin-ride-policy-reason" className="block font-medium">
              Audit Reason (min 5 characters)
            </label>
            <Input
              id="admin-ride-policy-reason"
              placeholder="e.g. Extend driver offer timeout during evening test wave"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <Button
            type="button"
            disabled={reason.trim().length < 5 || policyMutation.isPending}
            onClick={() => setConfirmOpen(true)}
          >
            Save Ride Policy Version
          </Button>
        </Card>
      </div>

      <Card className="space-y-2">
        <CardHeader>
          <CardTitle className="text-sm">Recent Ride Coordination Audits</CardTitle>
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
          policyMutation.mutate({
            requestTtlSeconds,
            offerTtlSeconds,
            maxOfferRounds,
            reason: reason.trim(),
          })
        }
        title="Publish updated ride coordination policy?"
        description="Creates an immutable Phase 8 policy version in audit logs. REAL dispatch remains blocked until upstream requirements pass."
        confirmLabel="Publish Policy"
        isPending={policyMutation.isPending}
      />

      {actionTarget && (
        <Card className="border-warning/40 space-y-3 text-xs">
          <p className="font-semibold">Confirm Administrative Action: {actionTarget.label}</p>
          <Input
            placeholder="Mandatory audit reason (min 5 chars)"
            value={actionReason}
            onChange={(e) => setActionReason(e.target.value)}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={actionReason.trim().length < 5 || interveneMutation.isPending}
              onClick={() => interveneMutation.mutate()}
            >
              Confirm Audited Action
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setActionTarget(null);
                setActionReason("");
              }}
            >
              Dismiss
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
