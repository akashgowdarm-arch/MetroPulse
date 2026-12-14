import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Database, MapPin, Plus, ShieldAlert, TrainFront } from "lucide-react";
import { useState } from "react";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import type { ApiClientError } from "@/services/apiClient";
import * as metroService from "@/services/metroService";
import type { PickupZoneDTO } from "@/types/metro";
import { formatIstDateTime } from "@/utils/format";

function reviewStatusVariant(status: string) {
  if (status === "field_verified" || status === "approved") return "success" as const;
  if (status === "reviewed") return "primary" as const;
  if (status === "rejected" || status === "deactivated" || status === "archived") {
    return "error" as const;
  }
  return "warning" as const;
}

export function AdminMetroPage() {
  const queryClient = useQueryClient();
  const [stationFilter, setStationFilter] = useState("");
  const [zoneStatusFilter, setZoneStatusFilter] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [newZoneCode, setNewZoneCode] = useState("");
  const [newZoneStation, setNewZoneStation] = useState("IDN");
  const [newZoneName, setNewZoneName] = useState("");
  const [newZoneLat, setNewZoneLat] = useState("12.9784");
  const [newZoneLng, setNewZoneLng] = useState("77.6385");
  const [newZoneType, setNewZoneType] = useState<
    "auto_bay" | "shuttle_bay" | "mixed_last_mile"
  >("auto_bay");
  const [newZoneCapacity, setNewZoneCapacity] = useState("");
  const [deactivateTarget, setDeactivateTarget] = useState<PickupZoneDTO | null>(null);
  const [deactivateReason, setDeactivateReason] = useState("");

  const sourcesQ = useQuery({
    queryKey: ["admin-metro-sources"],
    queryFn: metroService.fetchAdminMetroSources,
  });

  const stationsQ = useQuery({
    queryKey: ["admin-metro-stations"],
    queryFn: () =>
      metroService.fetchMetroStations({ limit: 50, includeArchived: true }),
  });

  const zonesQ = useQuery({
    queryKey: ["admin-metro-pickup-zones", stationFilter, zoneStatusFilter],
    queryFn: () =>
      metroService.fetchAdminPickupZones({
        stationCode: stationFilter || undefined,
        reviewStatus: zoneStatusFilter || undefined,
        limit: 100,
      }),
  });

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin-metro-sources"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-metro-stations"] });
    void queryClient.invalidateQueries({ queryKey: ["admin-metro-pickup-zones"] });
  };

  const stationMutation = useMutation({
    mutationFn: ({
      code,
      reviewState,
    }: {
      code: string;
      reviewState: "reviewed" | "approved";
    }) =>
      metroService.updateAdminStation(code, {
        reviewState,
        reviewReason: `Admin verified corridor station ${code}`,
      }),
    onSuccess: invalidateAll,
  });

  const zoneUpdateMutation = useMutation({
    mutationFn: ({
      zoneCode,
      payload,
    }: {
      zoneCode: string;
      payload: Parameters<typeof metroService.updateAdminPickupZone>[1];
    }) => metroService.updateAdminPickupZone(zoneCode, payload),
    onSuccess: () => {
      setDeactivateTarget(null);
      setDeactivateReason("");
      invalidateAll();
    },
  });

  const zoneCreateMutation = useMutation({
    mutationFn: metroService.createAdminPickupZone,
    onSuccess: () => {
      setCreateOpen(false);
      setNewZoneCode("");
      setNewZoneName("");
      setNewZoneCapacity("");
      invalidateAll();
    },
  });

  const stations = stationsQ.data?.stations ?? [];
  const zones = zonesQ.data?.pickupZones ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold">
            Metro Registry, Sources &amp; Pickup Zones
          </h1>
          <p className="text-xs text-muted">
            Govern Purple Line stations, BMRCL data source status, and field-verified pickup bays with immutable audit logging.
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          New Pickup Zone
        </Button>
      </div>

      {/* Data Sources & Provider Health */}
      {sourcesQ.isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : sourcesQ.isError ? (
        <ErrorState
          message={(sourcesQ.error as ApiClientError).message}
          onRetry={() => void sourcesQ.refetch()}
        />
      ) : sourcesQ.data ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="h-4 w-4 text-primary" />
              <CardTitle className="text-sm">
                Active Source &amp; Provider Governance
              </CardTitle>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="primary">
                Configured: {sourcesQ.data.activeProviderSelection.configuredMode}
              </Badge>
              <Badge variant="success">
                Effective: {sourcesQ.data.activeProviderSelection.effectiveMode}
              </Badge>
            </div>
          </div>

          <div className="grid gap-3 text-xs sm:grid-cols-3">
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="font-semibold">BMRCL GTFS Dataset</p>
              <p className="mt-1 text-muted">
                {sourcesQ.data.sourceMetadata.publisher} ·{" "}
                {sourcesQ.data.sourceMetadata.license}
              </p>
              <p className="text-[11px] text-muted">
                Version: {sourcesQ.data.sourceMetadata.feedVersion} (
                {sourcesQ.data.sourceMetadata.feedStartDate}–
                {sourcesQ.data.sourceMetadata.feedEndDate})
              </p>
            </div>
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="font-semibold">Registry Counts</p>
              <p className="mt-1 text-muted">
                Stations: {sourcesQ.data.databaseSummary.totalStations}
              </p>
              <p className="text-[11px] text-muted">
                Zones:{" "}
                {Object.entries(
                  sourcesQ.data.databaseSummary.pickupZonesByStatus
                )
                  .map(([k, v]) => `${k}=${v}`)
                  .join(", ") || "0"}
              </p>
            </div>
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="font-semibold">Latest Source Import</p>
              {sourcesQ.data.recentImports[0] ? (
                <>
                  <p className="mt-1 text-muted">
                    {sourcesQ.data.recentImports[0].status} · v
                    {sourcesQ.data.recentImports[0].datasetVersion}
                  </p>
                  <p className="text-[11px] text-muted">
                    {formatIstDateTime(sourcesQ.data.recentImports[0].executedAtUtc)}
                  </p>
                </>
              ) : (
                <p className="mt-1 text-muted">No CLI import recorded yet.</p>
              )}
            </div>
          </div>
        </Card>
      ) : null}

      {(stationMutation.isError || zoneUpdateMutation.isError) && (
        <Alert variant="error">
          {((stationMutation.error || zoneUpdateMutation.error) as ApiClientError)
            ?.message ?? "Operation failed."}
        </Alert>
      )}

      {/* Stations Table */}
      <Card className="space-y-4">
        <CardHeader>
          <div className="flex items-center gap-2">
            <TrainFront className="h-4 w-4 text-secondary" />
            <CardTitle>
              Indiranagar–Whitefield Stations ({stations.length})
            </CardTitle>
          </div>
        </CardHeader>

        {stationsQ.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : stations.length === 0 ? (
          <EmptyState
            title="No stations imported"
            description="Run npm run import:metro -- --apply on the backend to populate the 16 Purple Line stations."
          />
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {stations.map((s) => (
              <div
                key={s.stationCode}
                className="flex items-center justify-between gap-2 rounded-xl border border-border bg-background p-3 text-xs"
              >
                <div>
                  <p className="font-semibold">
                    #{s.corridorOrder} {s.canonicalName} ({s.stationCode})
                  </p>
                  <p className="text-[11px] text-muted">
                    GeoJSON: [{s.location.coordinates[0].toFixed(4)},{" "}
                    {s.location.coordinates[1].toFixed(4)}] · v{s.version}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={reviewStatusVariant(s.reviewState)}>
                    {s.reviewState}
                  </Badge>
                  {s.reviewState !== "approved" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={stationMutation.isPending}
                      onClick={() =>
                        stationMutation.mutate({
                          code: s.stationCode,
                          reviewState: "approved",
                        })
                      }
                    >
                      Approve
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Pickup Zones Manager */}
      <Card className="space-y-4">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-primary" />
            <CardTitle>Pickup Zone Review Queue ({zones.length})</CardTitle>
          </div>
          <div className="flex flex-wrap gap-2">
            <Select
              aria-label="Filter pickup zones by station"
              value={stationFilter}
              onChange={(e) => setStationFilter(e.target.value)}
            >
              <option value="">All Stations</option>
              {stations.map((s) => (
                <option key={s.stationCode} value={s.stationCode}>
                  {s.stationCode} — {s.canonicalName}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Filter pickup zones by review status"
              value={zoneStatusFilter}
              onChange={(e) => setZoneStatusFilter(e.target.value)}
            >
              <option value="">All Statuses</option>
              <option value="candidate">Candidate</option>
              <option value="reviewed">Reviewed</option>
              <option value="field_verified">Field Verified</option>
              <option value="rejected">Rejected</option>
              <option value="deactivated">Deactivated</option>
            </Select>
          </div>
        </div>

        {zonesQ.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : zones.length === 0 ? (
          <EmptyState
            title="No matching pickup zones"
            description="Adjust station/status filters or create a new reviewed pickup zone."
          />
        ) : (
          <div className="space-y-2">
            {zones.map((z) => (
              <div
                key={z.zoneCode}
                className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-background p-3 text-xs sm:flex-row sm:items-center"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{z.name}</span>
                    <span className="font-mono text-[11px] text-muted">
                      {z.zoneCode} · {z.stationCode}
                    </span>
                    <Badge variant={reviewStatusVariant(z.reviewStatus)}>
                      {z.reviewStatus}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted">
                    Type: {z.suggestedPickupType} · Suitability:{" "}
                    {z.vehicleSuitability.join(", ")} · Capacity:{" "}
                    {z.capacity ?? "null (unverified)"}
                  </p>
                  {z.reviewReason && (
                    <p className="text-[11px] text-muted">
                      Note: {z.reviewReason}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {z.reviewStatus !== "field_verified" &&
                    z.reviewStatus !== "deactivated" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={zoneUpdateMutation.isPending}
                        onClick={() =>
                          zoneUpdateMutation.mutate({
                            zoneCode: z.zoneCode,
                            payload: {
                              reviewStatus: "field_verified",
                              operationalStatus: "active",
                              capacity: z.capacity ?? 4,
                              reviewReason: `Verified pickup bay via admin metro governance console`,
                            },
                          })
                        }
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Field Verify
                      </Button>
                    )}

                  {z.reviewStatus !== "deactivated" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setDeactivateTarget(z);
                        setDeactivateReason("");
                      }}
                    >
                      <ShieldAlert className="h-3.5 w-3.5 text-error" />
                      Deactivate
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Create Pickup Zone Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Station Pickup Zone"
      >
        <div className="space-y-3 text-xs">
          {zoneCreateMutation.isError && (
            <Alert variant="error">
              {(zoneCreateMutation.error as ApiClientError).message}
            </Alert>
          )}
          <div>
            <label htmlFor="pz-code" className="font-semibold">
              Zone Code
            </label>
            <Input
              id="pz-code"
              placeholder="PZ-IDN-02"
              value={newZoneCode}
              onChange={(e) => setNewZoneCode(e.target.value.toUpperCase())}
              className="mt-1"
            />
          </div>
          <div>
            <label htmlFor="pz-station" className="font-semibold">
              Parent Station
            </label>
            <Select
              id="pz-station"
              value={newZoneStation}
              onChange={(e) => setNewZoneStation(e.target.value)}
              className="mt-1"
            >
              {stations.map((s) => (
                <option key={s.stationCode} value={s.stationCode}>
                  {s.stationCode} — {s.canonicalName}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label htmlFor="pz-name" className="font-semibold">
              Bay Name / Gate Description
            </label>
            <Input
              id="pz-name"
              placeholder="Indiranagar Gate B Auto Bay"
              value={newZoneName}
              onChange={(e) => setNewZoneName(e.target.value)}
              className="mt-1"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="pz-lat" className="font-semibold">
                Latitude
              </label>
              <Input
                id="pz-lat"
                value={newZoneLat}
                onChange={(e) => setNewZoneLat(e.target.value)}
                className="mt-1"
              />
            </div>
            <div>
              <label htmlFor="pz-lng" className="font-semibold">
                Longitude
              </label>
              <Input
                id="pz-lng"
                value={newZoneLng}
                onChange={(e) => setNewZoneLng(e.target.value)}
                className="mt-1"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="pz-type" className="font-semibold">
                Bay Type
              </label>
              <Select
                id="pz-type"
                value={newZoneType}
                onChange={(e) =>
                  setNewZoneType(
                    e.target.value as
                      | "auto_bay"
                      | "shuttle_bay"
                      | "mixed_last_mile"
                  )
                }
                className="mt-1"
              >
                <option value="auto_bay">Auto Bay</option>
                <option value="shuttle_bay">Shuttle Bay</option>
                <option value="mixed_last_mile">Mixed Last-Mile</option>
              </Select>
            </div>
            <div>
              <label htmlFor="pz-cap" className="font-semibold">
                Capacity (optional)
              </label>
              <Input
                id="pz-cap"
                type="number"
                placeholder="Leave blank if unverified"
                value={newZoneCapacity}
                onChange={(e) => setNewZoneCapacity(e.target.value)}
                className="mt-1"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCreateOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                zoneCreateMutation.isPending || !newZoneCode || !newZoneName
              }
              onClick={() =>
                zoneCreateMutation.mutate({
                  zoneCode: newZoneCode,
                  stationCode: newZoneStation,
                  name: newZoneName,
                  coordinates: [Number(newZoneLng), Number(newZoneLat)],
                  suggestedPickupType: newZoneType,
                  vehicleSuitability: ["auto_rickshaw", "shared_shuttle"],
                  capacity: newZoneCapacity ? Number(newZoneCapacity) : null,
                  reviewStatus: "reviewed",
                  reviewReason: "Created by admin via Metro Governance Console",
                })
              }
            >
              {zoneCreateMutation.isPending ? "Creating..." : "Create Zone"}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Soft Deactivate Confirmation */}
      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        title={`Soft-Deactivate ${deactivateTarget?.zoneCode ?? ""}?`}
        description="This preserves historical reference while hiding the bay from public pickup guidance. Provide a mandatory administrative reason below."
        confirmLabel="Confirm Deactivation"
        confirmVariant="primary"
        isPending={zoneUpdateMutation.isPending}
        onClose={() => setDeactivateTarget(null)}
        onConfirm={() => {
          if (!deactivateTarget || deactivateReason.trim().length < 3) return;
          zoneUpdateMutation.mutate({
            zoneCode: deactivateTarget.zoneCode,
            payload: {
              reviewStatus: "deactivated",
              operationalStatus: "inactive",
              reviewReason: deactivateReason.trim(),
            },
          });
        }}
      >
        <Input
          aria-label="Deactivation reason"
          placeholder="Reason (e.g., road construction / gate closed)"
          value={deactivateReason}
          onChange={(e) => setDeactivateReason(e.target.value)}
        />
      </ConfirmDialog>
    </div>
  );
}
