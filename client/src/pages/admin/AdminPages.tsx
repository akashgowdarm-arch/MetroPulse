import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  Car,
  CheckCircle2,
  Compass,
  Eye,
  FileText,
  KeyRound,
  ShieldAlert,
  UserCheck,
  Users,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { ConfirmDialog, Modal } from "@/components/ui/Modal";
import {
  EmptyState,
  ErrorState,
  PaginationControls,
  Skeleton,
} from "@/components/ui/StateViews";
import * as adminService from "@/services/adminService";
import { apiClient, type ApiClientError } from "@/services/apiClient";
import * as driverService from "@/services/driverService";
import type { UserRole } from "@/types/auth";
import { formatIstDateTime } from "@/utils/format";

function reviewBadge(status: string) {
  if (status === "approved" || status === "active") return "success" as const;
  if (status === "rejected" || status === "suspended") return "error" as const;
  return "warning" as const;
}

export function AdminOverviewPage() {
  const usersQ = useQuery({
    queryKey: ["admin-kpi-users"],
    queryFn: () => adminService.fetchAdminUsers({ page: 1, limit: 1 }),
  });
  const driversQ = useQuery({
    queryKey: ["admin-kpi-drivers"],
    queryFn: () =>
      adminService.fetchAdminDrivers({
        page: 1,
        limit: 1,
        verificationStatus: "under_review",
      }),
  });
  const vehiclesQ = useQuery({
    queryKey: ["admin-kpi-vehicles"],
    queryFn: () =>
      adminService.fetchAdminVehicles({
        page: 1,
        limit: 1,
        verificationStatus: "pending",
      }),
  });
  const operatorsQ = useQuery({
    queryKey: ["admin-kpi-operators"],
    queryFn: () =>
      adminService.fetchAdminOperators({
        page: 1,
        limit: 1,
        verificationStatus: "under_review",
      }),
  });

  const anyError =
    usersQ.isError || driversQ.isError || vehiclesQ.isError || operatorsQ.isError;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Platform Administration Console</h1>
        <p className="text-xs text-muted">
          Live operational counts from authorized administrator endpoints.
        </p>
      </div>

      {anyError && (
        <ErrorState
          message="Failed to fetch one or more administrator summary counts."
          onRetry={() => {
            void usersQ.refetch();
            void driversQ.refetch();
            void vehiclesQ.refetch();
            void operatorsQ.refetch();
          }}
        />
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            label: "Registered Users",
            count: usersQ.data?.pagination.total,
            loading: usersQ.isLoading,
            to: "/admin/users",
            icon: Users,
          },
          {
            label: "Drivers Under Review",
            count: driversQ.data?.pagination.total,
            loading: driversQ.isLoading,
            to: "/admin/drivers",
            icon: UserCheck,
          },
          {
            label: "Vehicles Pending",
            count: vehiclesQ.data?.pagination.total,
            loading: vehiclesQ.isLoading,
            to: "/admin/vehicles",
            icon: Car,
          },
          {
            label: "Operators Under Review",
            count: operatorsQ.data?.pagination.total,
            loading: operatorsQ.isLoading,
            to: "/admin/operators",
            icon: Building2,
          },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Link key={kpi.label} to={kpi.to}>
              <Card className="transition-colors hover:border-primary/40">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted">{kpi.label}</span>
                  <Icon className="h-4 w-4 text-primary" />
                </div>
                <p className="mt-2 font-mono text-2xl font-bold">
                  {kpi.loading ? "…" : (kpi.count ?? 0)}
                </p>
              </Card>
            </Link>
          );
        })}
      </div>

      <Card className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <CardTitle>Audit Trail &amp; Security Controls</CardTitle>
          <p className="text-xs text-muted">
            Every review decision, account suspension, and session revocation is logged immutably.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link to="/admin/audit-logs">Open Audit Logs</Link>
        </Button>
      </Card>
    </div>
  );
}

export function AdminUsersPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [role, setRole] = useState<UserRole | "">("");
  const [status, setStatus] = useState<string>("");
  const [statusModal, setStatusModal] = useState<{
    userId: string;
    email: string;
    nextStatus: "active" | "suspended";
  } | null>(null);
  const [reason, setReason] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<{
    userId: string;
    email: string;
  } | null>(null);

  const usersQuery = useQuery({
    queryKey: ["admin-users", page, role, status],
    queryFn: () => adminService.fetchAdminUsers({ page, limit: 10, role, status }),
  });

  const statusMutation = useMutation({
    mutationFn: (p: { userId: string; status: "active" | "suspended"; reason?: string }) =>
      adminService.updateAdminUserStatus(p.userId, {
        status: p.status,
        reason: p.reason,
      }),
    onSuccess: () => {
      setStatusModal(null);
      setReason("");
      void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
      void queryClient.invalidateQueries({ queryKey: ["admin-kpi-users"] });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: adminService.revokeAdminUserSessions,
    onSuccess: () => {
      setRevokeTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["admin-audit-logs"] });
    },
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <h1 className="text-2xl font-bold">Platform Users</h1>
        <div className="flex flex-wrap gap-2">
          <Select
            aria-label="Filter by role"
            value={role}
            onChange={(e) => {
              setRole(e.target.value as UserRole | "");
              setPage(1);
            }}
            className="w-40"
          >
            <option value="">All roles</option>
            <option value="passenger">Passenger</option>
            <option value="driver">Driver</option>
            <option value="operator">Operator</option>
            <option value="admin">Admin</option>
          </Select>
          <Select
            aria-label="Filter by account status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="w-44"
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </Select>
        </div>
      </div>

      {statusMutation.isError && (
        <Alert variant="error">
          {(statusMutation.error as ApiClientError).message}
        </Alert>
      )}
      {revokeMutation.isSuccess && (
        <Alert variant="success">User authentication sessions revoked.</Alert>
      )}

      <Card>
        {usersQuery.isLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : usersQuery.isError ? (
          <ErrorState
            message={(usersQuery.error as ApiClientError).message}
            onRetry={() => void usersQuery.refetch()}
          />
        ) : !usersQuery.data || usersQuery.data.users.length === 0 ? (
          <EmptyState
            title="No users match your filters"
            description="Adjust role or status filters to view matching accounts."
          />
        ) : (
          <div className="space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border text-muted">
                  <tr>
                    <th className="py-2 pr-3">Name &amp; Email</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">Created (IST)</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {usersQuery.data.users.map((u) => (
                    <tr key={u.id}>
                      <td className="py-3 pr-3">
                        <p className="font-semibold">{u.fullName}</p>
                        <p className="text-[11px] text-muted">{u.email}</p>
                      </td>
                      <td className="py-3 pr-3 capitalize">{u.role}</td>
                      <td className="py-3 pr-3">
                        <Badge variant={reviewBadge(u.status)}>{u.status}</Badge>
                      </td>
                      <td className="py-3 pr-3 text-[11px] text-muted">
                        {formatIstDateTime(u.createdAt)}
                      </td>
                      <td className="py-3 text-right">
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setRevokeTarget({ userId: u.id, email: u.email })
                            }
                          >
                            <KeyRound className="h-3 w-3" />
                            Revoke
                          </Button>
                          <Button
                            size="sm"
                            variant={u.status === "suspended" ? "primary" : "outline"}
                            onClick={() =>
                              setStatusModal({
                                userId: u.id,
                                email: u.email,
                                nextStatus:
                                  u.status === "suspended" ? "active" : "suspended",
                              })
                            }
                          >
                            {u.status === "suspended" ? "Restore" : "Suspend"}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationControls
              page={usersQuery.data.pagination.page}
              limit={usersQuery.data.pagination.limit}
              total={usersQuery.data.pagination.total}
              onPageChange={setPage}
            />
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={Boolean(statusModal)}
        onClose={() => setStatusModal(null)}
        onConfirm={() => {
          if (statusModal) {
            statusMutation.mutate({
              userId: statusModal.userId,
              status: statusModal.nextStatus,
              reason: reason.trim() || undefined,
            });
          }
        }}
        title={`${statusModal?.nextStatus === "suspended" ? "Suspend" : "Restore"} ${statusModal?.email ?? "user"}?`}
        description="Suspending immediately increments tokenVersion, revokes refresh sessions, and disconnects active sockets."
        confirmLabel={
          statusModal?.nextStatus === "suspended" ? "Suspend Account" : "Restore Account"
        }
        isPending={statusMutation.isPending}
      >
        <div>
          <label htmlFor="adm-status-reason" className="block text-xs font-medium">
            Administrative reason (logged in AuditLogs)
          </label>
          <Input
            id="adm-status-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Policy or verification review note"
            className="mt-1.5"
          />
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        onConfirm={() => {
          if (revokeTarget) revokeMutation.mutate(revokeTarget.userId);
        }}
        title={`Revoke sessions for ${revokeTarget?.email ?? "user"}?`}
        description="All refresh tokens and active Socket.IO connections for this user will be terminated."
        confirmLabel="Revoke Sessions"
        isPending={revokeMutation.isPending}
      />
    </div>
  );
}

export function AdminVerificationQueuePage({
  queueType,
}: {
  queueType: "drivers" | "vehicles" | "operators";
}) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<driverService.VerificationStatus | "">("");
  const [reviewItem, setReviewItem] = useState<{
    id: string;
    title: string;
    subtitle: string;
    currentStatus: string;
    documentIds: string[];
  } | null>(null);
  const [decision, setDecision] = useState<"approved" | "rejected" | "suspended">("approved");
  const [rejectionReason, setRejectionReason] = useState("");
  const [docPreviewUrl, setDocPreviewUrl] = useState<string | null>(null);
  const [docPreviewError, setDocPreviewError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (docPreviewUrl) URL.revokeObjectURL(docPreviewUrl);
    };
  }, [docPreviewUrl]);

  const queueQuery = useQuery({
    queryKey: [`admin-${queueType}`, page, statusFilter],
    queryFn: async () => {
      if (queueType === "drivers") {
        return adminService.fetchAdminDrivers({
          page,
          limit: 10,
          verificationStatus: statusFilter,
        });
      }
      if (queueType === "vehicles") {
        return adminService.fetchAdminVehicles({
          page,
          limit: 10,
          verificationStatus: statusFilter,
        });
      }
      return adminService.fetchAdminOperators({
        page,
        limit: 10,
        verificationStatus: statusFilter,
      });
    },
  });

  const reviewMutation = useMutation({
    mutationFn: async () => {
      if (!reviewItem) return;
      const payload = {
        decision,
        ...(decision === "rejected" ? { rejectionReason } : {}),
      };
      if (queueType === "drivers") {
        return adminService.reviewAdminDriver(reviewItem.id, payload);
      }
      if (queueType === "vehicles") {
        return adminService.reviewAdminVehicle(reviewItem.id, payload);
      }
      return adminService.reviewAdminOperator(reviewItem.id, payload);
    },
    onSuccess: () => {
      closeReviewModal();
      void queryClient.invalidateQueries({ queryKey: [`admin-${queueType}`] });
      void queryClient.invalidateQueries({ queryKey: [`admin-kpi-${queueType}`] });
    },
  });

  const closeReviewModal = () => {
    setReviewItem(null);
    setRejectionReason("");
    setDocPreviewError(null);
    if (docPreviewUrl) {
      URL.revokeObjectURL(docPreviewUrl);
      setDocPreviewUrl(null);
    }
  };

  const previewSignedDoc = async (docId: string) => {
    setDocPreviewError(null);
    try {
      const access = await driverService.fetchDocumentSignedAccess(docId);
      const tokenPath = access.accessPath.split("/api/v1")[1];
      const blobResp = await apiClient.get(tokenPath, { responseType: "blob" });
      if (docPreviewUrl) URL.revokeObjectURL(docPreviewUrl);
      setDocPreviewUrl(URL.createObjectURL(blobResp.data as Blob));
    } catch (err) {
      setDocPreviewError(
        err instanceof Error ? err.message : "Failed to load signed document."
      );
    }
  };

  const titleMap = {
    drivers: "Driver Verification Queue",
    vehicles: "Vehicle Verification Queue",
    operators: "Mobility Operator Verification Queue",
  };

  const rows: Array<{
    id: string;
    title: string;
    subtitle: string;
    status: string;
    rejectionReason?: string | null;
    documentIds: string[];
    updatedAt: string;
  }> = (() => {
    if (!queueQuery.data) return [];
    if (queueType === "drivers" && "drivers" in queueQuery.data) {
      return queueQuery.data.drivers.map((d) => ({
        id: d._id,
        title: d.userId?.fullName ?? "Driver",
        subtitle: `${d.userId?.email ?? ""} · ${d.driverCategory} · Licence: ${d.licenseNumberMasked ?? "none"}`,
        status: d.verificationStatus,
        rejectionReason: d.reviewInfo?.rejectionReason,
        documentIds: d.documentIds ?? [],
        updatedAt: d.updatedAt,
      }));
    }
    if (queueType === "vehicles" && "vehicles" in queueQuery.data) {
      return queueQuery.data.vehicles.map((v) => ({
        id: v._id,
        title: v.registrationNumber,
        subtitle: `${v.vehicleCategory} · Seats: ${v.seatingCapacity} · Owner: ${v.ownerUserId?.email ?? ""}`,
        status: v.verificationStatus,
        rejectionReason: v.reviewInfo?.rejectionReason,
        documentIds: v.documentIds ?? [],
        updatedAt: v.updatedAt,
      }));
    }
    if (queueType === "operators" && "operators" in queueQuery.data) {
      return queueQuery.data.operators.map((o) => ({
        id: o._id,
        title: o.organizationName,
        subtitle: `${o.operatorCategory} · ${o.contactEmail}`,
        status: o.verificationStatus,
        rejectionReason: o.reviewInfo?.rejectionReason,
        documentIds: o.documentIds ?? [],
        updatedAt: o.updatedAt,
      }));
    }
    return [];
  })();

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <h1 className="text-2xl font-bold">{titleMap[queueType]}</h1>
        <Select
          aria-label="Filter verification status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as driverService.VerificationStatus | "");
            setPage(1);
          }}
          className="sm:w-52"
        >
          <option value="">All verification statuses</option>
          <option value="pending">Pending</option>
          <option value="under_review">Under Review</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="suspended">Suspended</option>
        </Select>
      </div>

      <Card>
        {queueQuery.isLoading ? (
          <Skeleton className="h-44 w-full" />
        ) : queueQuery.isError ? (
          <ErrorState
            message={(queueQuery.error as ApiClientError).message}
            onRetry={() => void queueQuery.refetch()}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No verification applications match filters"
            description="Select another verification status filter above."
          />
        ) : (
          <div className="space-y-3">
            {rows.map((row) => (
              <div
                key={row.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-background p-4 sm:flex-row sm:items-center"
              >
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold">{row.title}</span>
                    <Badge variant={reviewBadge(row.status)}>{row.status}</Badge>
                    <Badge variant="default">
                      Docs: {row.documentIds.length}
                    </Badge>
                  </div>
                  <p className="text-muted">{row.subtitle}</p>
                  {row.rejectionReason && (
                    <p className="text-error">
                      Rejection reason: {row.rejectionReason}
                    </p>
                  )}
                  <p className="text-[11px] text-muted">
                    Updated: {formatIstDateTime(row.updatedAt)}
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    setDecision("approved");
                    setReviewItem({
                      id: row.id,
                      title: row.title,
                      subtitle: row.subtitle,
                      currentStatus: row.status,
                      documentIds: row.documentIds,
                    });
                  }}
                >
                  Review
                </Button>
              </div>
            ))}
            <PaginationControls
              page={queueQuery.data!.pagination.page}
              limit={queueQuery.data!.pagination.limit}
              total={queueQuery.data!.pagination.total}
              onPageChange={setPage}
            />
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(reviewItem)}
        onClose={closeReviewModal}
        title={`Review: ${reviewItem?.title ?? ""}`}
        description={reviewItem?.subtitle}
      >
        <div className="space-y-4 text-xs">
          {reviewMutation.isError && (
            <Alert variant="error">
              {(reviewMutation.error as ApiClientError).message}
            </Alert>
          )}
          {docPreviewError && <Alert variant="error">{docPreviewError}</Alert>}

          <div>
            <p className="mb-1.5 font-semibold">
              Attached Private Documents ({reviewItem?.documentIds.length ?? 0})
            </p>
            {reviewItem && reviewItem.documentIds.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {reviewItem.documentIds.map((docId, idx) => (
                  <Button
                    key={docId}
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void previewSignedDoc(docId)}
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Document #{idx + 1}
                  </Button>
                ))}
              </div>
            ) : (
              <p className="text-muted">No documents attached.</p>
            )}
          </div>

          {docPreviewUrl && (
            <img
              src={docPreviewUrl}
              alt="Signed verification document preview"
              className="max-h-56 w-full rounded-lg border border-border object-contain"
            />
          )}

          <div>
            <p className="mb-1.5 font-semibold">Decision</p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant={decision === "approved" ? "primary" : "outline"}
                onClick={() => setDecision("approved")}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Approve
              </Button>
              <Button
                type="button"
                size="sm"
                variant={decision === "rejected" ? "secondary" : "outline"}
                onClick={() => setDecision("rejected")}
              >
                <XCircle className="h-3.5 w-3.5" />
                Reject
              </Button>
              <Button
                type="button"
                size="sm"
                variant={decision === "suspended" ? "secondary" : "outline"}
                onClick={() => setDecision("suspended")}
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Suspend
              </Button>
            </div>
          </div>

          {decision === "rejected" && (
            <div>
              <label htmlFor="adm-reject-reason" className="block font-medium">
                Rejection reason (required)
              </label>
              <Input
                id="adm-reject-reason"
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Explain missing or unclear document details"
                className="mt-1.5"
              />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={closeReviewModal}>
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={
                reviewMutation.isPending ||
                (decision === "rejected" && rejectionReason.trim().length < 3)
              }
              onClick={() => reviewMutation.mutate()}
            >
              {reviewMutation.isPending ? "Saving..." : "Confirm Decision"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export function AdminAuditLogsPage() {
  const [page, setPage] = useState(1);
  const [targetResource, setTargetResource] = useState("");

  const logsQuery = useQuery({
    queryKey: ["admin-audit-logs", page, targetResource],
    queryFn: () =>
      adminService.fetchAdminAuditLogs({
        page,
        limit: 15,
        targetResource: targetResource || undefined,
      }),
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-primary" />
          <h1 className="text-2xl font-bold">Immutable Audit Logs</h1>
        </div>
        <Select
          aria-label="Filter by resource"
          value={targetResource}
          onChange={(e) => {
            setTargetResource(e.target.value);
            setPage(1);
          }}
          className="sm:w-56"
        >
          <option value="">All resources</option>
          <option value="Users">Users</option>
          <option value="DriverProfiles">DriverProfiles</option>
          <option value="Vehicles">Vehicles</option>
          <option value="MobilityOperators">MobilityOperators</option>
          <option value="OperatorMemberships">OperatorMemberships</option>
          <option value="VerificationDocuments">VerificationDocuments</option>
          <option value="RefreshSessions">RefreshSessions</option>
        </Select>
      </div>

      <Card>
        {logsQuery.isLoading ? (
          <Skeleton className="h-48 w-full" />
        ) : logsQuery.isError ? (
          <ErrorState
            message={(logsQuery.error as ApiClientError).message}
            onRetry={() => void logsQuery.refetch()}
          />
        ) : !logsQuery.data || logsQuery.data.logs.length === 0 ? (
          <EmptyState
            title="No audit events found"
            description="Administrative and security events appear here automatically."
          />
        ) : (
          <div className="space-y-2">
            {logsQuery.data.logs.map((log) => (
              <div
                key={log._id}
                className="rounded-xl border border-border bg-background p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold">
                      {log.actionType}
                    </span>
                    <Badge
                      variant={
                        log.result === "success"
                          ? "success"
                          : log.result === "denied"
                            ? "error"
                            : "warning"
                      }
                    >
                      {log.result}
                    </Badge>
                    <Badge variant="default">{log.targetResource}</Badge>
                  </div>
                  <span className="text-[11px] text-muted">
                    {formatIstDateTime(log.timestampUtc)}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-muted">
                  Actor role: {log.actorRole} · Correlation: {log.correlationId}
                </p>
              </div>
            ))}
            <PaginationControls
              page={logsQuery.data.pagination.page}
              limit={logsQuery.data.pagination.limit}
              total={logsQuery.data.pagination.total}
              onPageChange={setPage}
            />
          </div>
        )}
      </Card>
    </div>
  );
}

export function AdminPlanningPage() {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Compass className="h-5 w-5 text-secondary" />
          <h1 className="text-2xl font-bold">Planned Administration Modules</h1>
        </div>
        <Badge variant="simulated">Phases 4–12</Badge>
      </div>
      <Alert variant="info" title="Deferred Administrative Tools">
        Station &amp; pickup-zone governance is live in <Link to="/admin/metro" className="font-semibold underline">Metro &amp; Zones</Link> (Phase 4), ML demand model oversight is live in <Link to="/admin/forecast" className="font-semibold underline">Forecast &amp; ML</Link> (Phase 5), and corridor analytics &amp; pilot readiness are live in <Link to="/admin/analytics" className="font-semibold underline">Analytics &amp; Pilot</Link> (Phase 11). Safety report moderation (Phase 12) remains deferred.
      </Alert>
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Corridor Trip &amp; Utilization Analytics (Phase 11)</CardTitle>
          </CardHeader>
          <p className="text-xs text-muted">
            Live in <Link to="/admin/analytics" className="font-semibold underline">/admin/analytics</Link>.
          </p>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Safety Report &amp; Complaint Moderation (Phase 12)</CardTitle>
          </CardHeader>
          <p className="text-xs text-muted">
            Reserved navigation slot; zero synthetic statistics displayed.
          </p>
        </Card>
      </div>
    </div>
  );
}
