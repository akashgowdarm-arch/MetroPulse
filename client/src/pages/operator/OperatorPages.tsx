import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Check, MapPin, Plus, Trash2, UserPlus, Users, X } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { z } from "zod";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, Select } from "@/components/ui/Input";
import { ConfirmDialog } from "@/components/ui/Modal";
import {
  EmptyState,
  ErrorState,
  PaginationControls,
  Skeleton,
} from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import { DocumentUploadPanel } from "@/features/verification/DocumentUploadPanel";
import type { ApiClientError } from "@/services/apiClient";
import * as commutesService from "@/services/commutesService";
import * as disruptionsService from "@/services/disruptionsService";
import * as forecastService from "@/services/forecastService";
import * as metroService from "@/services/metroService";
import * as operatorService from "@/services/operatorService";
import * as poolingService from "@/services/poolingService";
import * as positioningService from "@/services/positioningService";
import * as ridesService from "@/services/ridesService";
import type { PositioningHorizon } from "@/types/positioning";

function opBadgeVariant(status?: string) {
  if (status === "approved" || status === "active") return "success" as const;
  if (status === "rejected" || status === "suspended") return "error" as const;
  return "warning" as const;
}

export function OperatorHomePage() {
  const { user } = useAuth();
  const opsQuery = useQuery({
    queryKey: ["my-operators", user?.id],
    queryFn: operatorService.fetchMyOperators,
    enabled: Boolean(user),
  });

  if (opsQuery.isLoading) return <Skeleton className="h-48 w-full" />;
  if (opsQuery.isError) {
    return (
      <ErrorState
        message={(opsQuery.error as ApiClientError).message}
        onRetry={() => void opsQuery.refetch()}
      />
    );
  }

  const operators = opsQuery.data?.operators ?? [];
  const memberships = opsQuery.data?.memberships ?? [];
  const pendingInvites = memberships.filter((m) => m.status === "invited");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Mobility Operator Workspace</h1>
        <p className="text-xs text-muted">
          Organization isolation enforced per membership. Organizations remain inactive until verified by an administrator.
        </p>
      </div>

      {pendingInvites.length > 0 && (
        <Alert variant="info" title={`You have ${pendingInvites.length} pending membership invitation(s)`}>
          Visit <Link to="/operator/members" className="font-semibold underline">Members &amp; Invites</Link> to accept or decline.
        </Alert>
      )}

      {operators.length === 0 ? (
        <EmptyState
          title="No mobility organizations yet"
          description="Create an organization profile to submit verification and manage fleet memberships."
          action={
            <Button asChild size="sm">
              <Link to="/operator/organizations">Create Organization</Link>
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {operators.map((op) => {
            const myMembership = memberships.find((m) => m.operatorId === op._id);
            return (
              <Card key={op._id} className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold">{op.organizationName}</h2>
                    <p className="text-xs text-muted">
                      {op.operatorCategory} · Role: {myMembership?.membershipRole ?? "owner"}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant={opBadgeVariant(op.verificationStatus)}>
                      {op.verificationStatus}
                    </Badge>
                    <Badge variant={opBadgeVariant(op.operationalStatus)}>
                      {op.operationalStatus}
                    </Badge>
                  </div>
                </div>
                {op.reviewInfo?.rejectionReason && (
                  <p className="text-xs text-error">
                    Rejection reason: {op.reviewInfo.rejectionReason}
                  </p>
                )}
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button asChild size="sm" variant="outline">
                    <Link to="/operator/organizations">Manage Org</Link>
                  </Button>
                  <Button asChild size="sm" variant="outline">
                    <Link to="/operator/members">Members</Link>
                  </Button>
                  <Button asChild size="sm">
                    <Link to="/operator/verification">Verification</Link>
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

const createOrgSchema = z.object({
  organizationName: z.string().trim().min(2, "Enter organization name."),
  operatorCategory: z.enum([
    "shuttle_fleet",
    "auto_collective",
    "corporate_commute",
    "educational_campus",
  ]),
  contactEmail: z.string().trim().email("Enter valid contact email."),
  contactPhone: z
    .string()
    .trim()
    .regex(/^\+?[1-9]\d{7,14}$/, "Use E.164 phone format.")
    .optional()
    .or(z.literal("")),
});

export function OperatorOrganizationsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const opsQuery = useQuery({
    queryKey: ["my-operators", user?.id],
    queryFn: operatorService.fetchMyOperators,
    enabled: Boolean(user),
  });

  const form = useForm<z.infer<typeof createOrgSchema>>({
    resolver: zodResolver(createOrgSchema),
    defaultValues: {
      operatorCategory: "shuttle_fleet",
      contactEmail: user?.email ?? "",
    },
  });

  const createMutation = useMutation({
    mutationFn: operatorService.createOperator,
    onSuccess: () => {
      form.reset({
        organizationName: "",
        operatorCategory: "shuttle_fleet",
        contactEmail: user?.email ?? "",
        contactPhone: "",
      });
      void queryClient.invalidateQueries({ queryKey: ["my-operators", user?.id] });
    },
  });

  return (
    <div className="space-y-6">
      <Card className="space-y-4">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-primary" />
            <CardTitle>Create Mobility Operator Organization</CardTitle>
          </div>
          <p className="text-xs text-muted">
            New organizations begin as pending verification and inactive until approved by an administrator.
          </p>
        </CardHeader>

        {createMutation.isError && (
          <Alert variant="error">
            {(createMutation.error as ApiClientError).message}
          </Alert>
        )}

        <form
          onSubmit={form.handleSubmit((v) =>
            createMutation.mutate({
              organizationName: v.organizationName,
              operatorCategory: v.operatorCategory,
              contactEmail: v.contactEmail,
              contactPhone: v.contactPhone || undefined,
            })
          )}
          className="grid gap-3 sm:grid-cols-2"
          noValidate
        >
          <div>
            <label htmlFor="op-name" className="block text-xs font-medium">
              Organization name
            </label>
            <Input id="op-name" {...form.register("organizationName")} className="mt-1.5" />
            {form.formState.errors.organizationName && (
              <p className="mt-1 text-xs text-error">
                {form.formState.errors.organizationName.message}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="op-cat" className="block text-xs font-medium">
              Category
            </label>
            <Select id="op-cat" {...form.register("operatorCategory")} className="mt-1.5">
              <option value="shuttle_fleet">Shuttle Fleet</option>
              <option value="auto_collective">Auto Collective</option>
              <option value="corporate_commute">Corporate Commute</option>
              <option value="educational_campus">Educational Campus</option>
            </Select>
          </div>
          <div>
            <label htmlFor="op-email" className="block text-xs font-medium">
              Contact email
            </label>
            <Input id="op-email" {...form.register("contactEmail")} className="mt-1.5" />
          </div>
          <div>
            <label htmlFor="op-phone" className="block text-xs font-medium">
              Contact phone (optional)
            </label>
            <Input id="op-phone" {...form.register("contactPhone")} className="mt-1.5" />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={createMutation.isPending}>
              <Plus className="h-4 w-4" />
              {createMutation.isPending ? "Creating..." : "Create Organization"}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="space-y-3">
        <CardTitle>My Organizations</CardTitle>
        {opsQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : (opsQuery.data?.operators.length ?? 0) === 0 ? (
          <EmptyState title="No organizations found" description="Create one above." />
        ) : (
          <div className="space-y-2">
            {opsQuery.data!.operators.map((op) => (
              <div
                key={op._id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background p-3.5 text-xs"
              >
                <div>
                  <p className="font-semibold">{op.organizationName}</p>
                  <p className="text-muted">
                    {op.organizationCode} · {op.contactEmail}
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <Badge variant={opBadgeVariant(op.verificationStatus)}>
                    {op.verificationStatus}
                  </Badge>
                  <Badge variant={opBadgeVariant(op.operationalStatus)}>
                    {op.operationalStatus}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

const inviteSchema = z.object({
  email: z.string().trim().email("Enter member email."),
  membershipRole: z.enum(["manager", "dispatcher", "fleet_driver"]),
});

export function OperatorMembersPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");
  const [page, setPage] = useState(1);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);

  const opsQuery = useQuery({
    queryKey: ["my-operators", user?.id],
    queryFn: operatorService.fetchMyOperators,
    enabled: Boolean(user),
  });

  const operators = opsQuery.data?.operators ?? [];
  const memberships = opsQuery.data?.memberships ?? [];
  const activeOrg =
    operators.find((o) => o._id === selectedOrgId) ?? operators[0];
  const activeOrgId = activeOrg?._id ?? "";
  const myMembership = memberships.find((m) => m.operatorId === activeOrgId);
  const canReadMembers =
    myMembership?.status === "active" &&
    ["owner", "manager", "dispatcher"].includes(myMembership.membershipRole);
  const isVerifiedManager =
    activeOrg?.verificationStatus === "approved" &&
    activeOrg?.operationalStatus === "active" &&
    myMembership?.status === "active" &&
    ["owner", "manager"].includes(myMembership.membershipRole);

  const membersQuery = useQuery({
    queryKey: ["operator-members", activeOrgId, page],
    queryFn: () => operatorService.fetchOperatorMembers(activeOrgId, page, 10),
    enabled: Boolean(activeOrgId && canReadMembers),
  });

  const inviteForm = useForm<z.infer<typeof inviteSchema>>({
    resolver: zodResolver(inviteSchema),
    defaultValues: { membershipRole: "fleet_driver" },
  });

  const inviteMutation = useMutation({
    mutationFn: (v: z.infer<typeof inviteSchema>) =>
      operatorService.inviteOperatorMember(activeOrgId, v),
    onSuccess: () => {
      inviteForm.reset({ email: "", membershipRole: "fleet_driver" });
      void queryClient.invalidateQueries({
        queryKey: ["operator-members", activeOrgId],
      });
    },
  });

  const updateMembershipMutation = useMutation({
    mutationFn: (params: {
      operatorId: string;
      memberId: string;
      status: "active" | "declined" | "removed";
    }) =>
      operatorService.updateOperatorMembership(
        params.operatorId,
        params.memberId,
        { status: params.status }
      ),
    onSuccess: () => {
      setRemoveTarget(null);
      void queryClient.invalidateQueries({ queryKey: ["my-operators", user?.id] });
      void queryClient.invalidateQueries({
        queryKey: ["operator-members", activeOrgId],
      });
    },
  });

  const pendingInvites = memberships.filter((m) => m.status === "invited");

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold">Organization Memberships</h1>
          <p className="text-xs text-muted">
            Scoped strictly to the selected organization and your active membership permissions.
          </p>
        </div>
        {operators.length > 0 && (
          <Select
            aria-label="Select organization"
            value={activeOrgId}
            onChange={(e) => {
              setSelectedOrgId(e.target.value);
              setPage(1);
            }}
            className="sm:w-72"
          >
            {operators.map((op) => (
              <option key={op._id} value={op._id}>
                {op.organizationName} ({op.verificationStatus})
              </option>
            ))}
          </Select>
        )}
      </div>

      {/* Pending Invitations for Current User */}
      {pendingInvites.length > 0 && (
        <Card className="space-y-3">
          <CardTitle>Pending Invitations For You</CardTitle>
          {pendingInvites.map((inv) => (
            <div
              key={inv._id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background p-3 text-xs"
            >
              <span>
                Organization ID: <span className="font-mono">{inv.operatorId}</span> · Role:{" "}
                <span className="font-semibold">{inv.membershipRole}</span>
              </span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={() =>
                    updateMembershipMutation.mutate({
                      operatorId: inv.operatorId,
                      memberId: inv._id,
                      status: "active",
                    })
                  }
                >
                  <Check className="h-3.5 w-3.5" />
                  Accept
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    updateMembershipMutation.mutate({
                      operatorId: inv.operatorId,
                      memberId: inv._id,
                      status: "declined",
                    })
                  }
                >
                  <X className="h-3.5 w-3.5" />
                  Decline
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      {!activeOrg ? (
        <EmptyState
          title="No organization selected"
          description="Create or join an organization to manage memberships."
        />
      ) : (
        <>
          {/* Invite Member Form */}
          <Card className="space-y-4">
            <CardHeader>
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-primary" />
                <CardTitle>Invite Organization Member</CardTitle>
              </div>
            </CardHeader>

            {!isVerifiedManager ? (
              <Alert variant="warning" title="Invitations Restricted">
                Inviting members requires both verified/active organization status and an active owner/manager role (current org status: {activeOrg.verificationStatus}).
              </Alert>
            ) : (
              <>
                {inviteMutation.isError && (
                  <Alert variant="error">
                    {(inviteMutation.error as ApiClientError).message}
                  </Alert>
                )}
                {inviteMutation.isSuccess && (
                  <Alert variant="success">Invitation created.</Alert>
                )}
                <form
                  onSubmit={inviteForm.handleSubmit((v) => inviteMutation.mutate(v))}
                  className="grid gap-3 sm:grid-cols-3"
                  noValidate
                >
                  <Input
                    aria-label="Member email"
                    placeholder="driver@example.com"
                    {...inviteForm.register("email")}
                  />
                  <Select
                    aria-label="Member role"
                    {...inviteForm.register("membershipRole")}
                  >
                    <option value="fleet_driver">Fleet Driver</option>
                    <option value="dispatcher">Dispatcher</option>
                    <option value="manager">Manager</option>
                  </Select>
                  <Button type="submit" disabled={inviteMutation.isPending}>
                    {inviteMutation.isPending ? "Inviting..." : "Send Invite"}
                  </Button>
                </form>
              </>
            )}
          </Card>

          {/* Member Roster */}
          {canReadMembers && (
            <Card className="space-y-3">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-secondary" />
                <CardTitle>Organization Members</CardTitle>
              </div>
              {membersQuery.isLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : membersQuery.isError ? (
                <ErrorState
                  message={(membersQuery.error as ApiClientError).message}
                  onRetry={() => void membersQuery.refetch()}
                />
              ) : !membersQuery.data || membersQuery.data.members.length === 0 ? (
                <EmptyState
                  title="No members yet"
                  description="Invite fleet drivers or dispatchers once verified."
                />
              ) : (
                <>
                  <div className="space-y-2">
                    {membersQuery.data.members.map((m) => {
                      const memberUser =
                        typeof m.userId === "object" ? m.userId : null;
                      return (
                        <div
                          key={m._id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background p-3 text-xs"
                        >
                          <div>
                            <p className="font-semibold">
                              {memberUser?.fullName ?? "User"} ({memberUser?.email ?? ""})
                            </p>
                            <p className="text-muted">
                              Role: {m.membershipRole} · Status: {m.status}
                            </p>
                          </div>
                          {isVerifiedManager &&
                            m.membershipRole !== "owner" &&
                            m.status !== "removed" && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setRemoveTarget(m._id)}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                Remove
                              </Button>
                            )}
                        </div>
                      );
                    })}
                  </div>
                  <PaginationControls
                    page={membersQuery.data.pagination.page}
                    limit={membersQuery.data.pagination.limit}
                    total={membersQuery.data.pagination.total}
                    onPageChange={setPage}
                  />
                </>
              )}
            </Card>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(removeTarget)}
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => {
          if (removeTarget && activeOrgId) {
            updateMembershipMutation.mutate({
              operatorId: activeOrgId,
              memberId: removeTarget,
              status: "removed",
            });
          }
        }}
        title="Remove member from organization?"
        description="This immediately revokes their organization membership permissions."
        confirmLabel="Remove Member"
        isPending={updateMembershipMutation.isPending}
      />
    </div>
  );
}

export function OperatorVerificationPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const opsQuery = useQuery({
    queryKey: ["my-operators", user?.id],
    queryFn: operatorService.fetchMyOperators,
    enabled: Boolean(user),
  });
  const submitMutation = useMutation({
    mutationFn: operatorService.submitOperatorVerification,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["my-operators", user?.id] });
    },
  });

  if (opsQuery.isLoading) return <Skeleton className="h-40 w-full" />;
  const firstOp = opsQuery.data?.operators[0];
  if (!firstOp) {
    return (
      <EmptyState
        title="No organization to verify"
        description="Create an organization profile first."
      />
    );
  }

  return (
    <div className="space-y-6">
      <Card className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold">{firstOp.organizationName} — Verification</h1>
          <p className="text-xs text-muted">
            Submit organization registration documents for administrator review.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={opBadgeVariant(firstOp.verificationStatus)}>
            {firstOp.verificationStatus}
          </Badge>
          {firstOp.verificationStatus !== "approved" &&
            firstOp.verificationStatus !== "suspended" && (
              <Button
                onClick={() => submitMutation.mutate(firstOp._id)}
                disabled={submitMutation.isPending}
              >
                {submitMutation.isPending ? "Submitting..." : "Submit Verification"}
              </Button>
            )}
        </div>
      </Card>

      {submitMutation.isSuccess && (
        <Alert variant="success">{submitMutation.data.message}</Alert>
      )}
      {submitMutation.isError && (
        <Alert variant="error">
          {(submitMutation.error as ApiClientError).message}
        </Alert>
      )}

      <DocumentUploadPanel
        entityType="operator"
        entityId={firstOp._id}
        allowedCategories={[
          { value: "operator_registration", label: "Operator Registration / Permit" },
          { value: "commercial_permit", label: "Commercial Fleet Permit" },
        ]}
      />
    </div>
  );
}

export function OperatorPreviewPage({
  section,
}: {
  section: "fleet" | "analytics";
}) {
  if (section === "fleet") {
    return <OperatorPositioningFleetView />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold capitalize">
          Operator {section} (Planned Phase 11)
        </h1>
        <Badge variant="simulated">Planned Future Module</Badge>
      </div>
      <Alert variant="info" title="Module Not Yet Operational">
        Corporate/campus shuttle route performance analytics are scheduled for Phase 11 and are intentionally inactive in Phase 6.
      </Alert>
      <OperatorCorridorReferenceCard />
      <OperatorDemandOverviewCard />
      <EmptyState
        title={`No live ${section} telemetry`}
        description="MetroPulse does not display fabricated shuttle analytics."
      />
    </div>
  );
}

function OperatorPositioningFleetView() {
  const { user } = useAuth();
  const [horizon, setHorizon] = useState<PositioningHorizon>(15);
  const opsQuery = useQuery({
    queryKey: ["my-operators", user?.id],
    queryFn: operatorService.fetchMyOperators,
    enabled: Boolean(user),
  });

  const approvedOp = opsQuery.data?.operators.find(
    (op) => op.verificationStatus === "approved" && op.operationalStatus === "active"
  );
  const firstOp = approvedOp ?? opsQuery.data?.operators[0];

  const overviewQ = useQuery({
    queryKey: ["operator-positioning-overview", firstOp?._id, horizon],
    queryFn: () =>
      positioningService.fetchOperatorPositioningOverview(firstOp!._id, horizon),
    enabled: Boolean(
      firstOp &&
        firstOp.verificationStatus === "approved" &&
        firstOp.operationalStatus === "active"
    ),
  });

  const poolingOvQ = useQuery({
    queryKey: ["operator-pooling-overview", firstOp?._id],
    queryFn: () => poolingService.fetchOperatorPoolingOverview(firstOp!._id),
    enabled: Boolean(
      firstOp &&
        firstOp.verificationStatus === "approved" &&
        firstOp.operationalStatus === "active"
    ),
  });

  const ridesOvQ = useQuery({
    queryKey: ["operator-rides-overview", firstOp?._id],
    queryFn: () => ridesService.fetchOperatorRidesOverview(firstOp!._id),
    enabled: Boolean(
      firstOp &&
        firstOp.verificationStatus === "approved" &&
        firstOp.operationalStatus === "active"
    ),
  });

  const commutesOvQ = useQuery({
    queryKey: ["operator-commutes-overview", firstOp?._id],
    queryFn: () => commutesService.fetchOperatorCommuteOverview(firstOp!._id),
    enabled: Boolean(
      firstOp &&
        firstOp.verificationStatus === "approved" &&
        firstOp.operationalStatus === "active"
    ),
  });

  const disruptionsOvQ = useQuery({
    queryKey: ["operator-disruptions-overview", firstOp?._id],
    queryFn: () => disruptionsService.fetchOperatorDisruptionOverview(firstOp!._id),
    enabled: Boolean(
      firstOp &&
        firstOp.verificationStatus === "approved" &&
        firstOp.operationalStatus === "active"
    ),
  });

  if (opsQuery.isLoading) return <Skeleton className="h-48 w-full" />;
  if (!firstOp) {
    return (
      <EmptyState
        title="No operator organization found"
        description="Create an organization under Organizations to view org-scoped fleet readiness."
      />
    );
  }

  if (
    firstOp.verificationStatus !== "approved" ||
    firstOp.operationalStatus !== "active"
  ) {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">Fleet Readiness &amp; Supply Overview</h1>
          <Badge variant="warning">Verification Pending</Badge>
        </div>
        <Alert variant="warning" title="Organization Verification Required">
          {firstOp.organizationName} ({firstOp.verificationStatus}) must be approved and active before accessing live fleet positioning readiness.{" "}
          <Link to="/operator/verification" className="underline font-medium">
            Complete Verification
          </Link>
        </Alert>
        <OperatorDemandOverviewCard />
      </div>
    );
  }

  const ov = overviewQ.data;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Fleet Readiness &amp; Supply Overview</h1>
          <p className="text-xs text-muted">
            {firstOp.organizationName} · Organization-scoped aggregate seat supply vs Purple Line demand. Voluntary driver positioning (no forced dispatch).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={ov?.dataMode === "REAL" ? "success" : "simulated"}>
            Mode: {ov?.dataMode ?? "SIMULATED"}
          </Badge>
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

      {overviewQ.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : overviewQ.isError || !ov ? (
        <ErrorState
          message={
            (overviewQ.error as ApiClientError)?.message ??
            "Failed to load operator positioning overview."
          }
          onRetry={() => void overviewQ.refetch()}
        />
      ) : (
        <>
          <Alert variant="info" title="Driver Privacy & Autonomy">
            {ov.privacyNotice}
          </Alert>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <p className="text-xs text-muted">Registered / Active Vehicles</p>
              <p className="mt-1 text-xl font-bold">
                {ov.fleetSummary.registeredVehiclesCount} /{" "}
                {ov.fleetSummary.approvedActiveVehiclesCount}
              </p>
            </Card>
            <Card>
              <p className="text-xs text-muted">Affiliated / Approved Drivers</p>
              <p className="mt-1 text-xl font-bold">
                {ov.fleetSummary.affiliatedDriversCount} /{" "}
                {ov.fleetSummary.approvedDriversCount}
              </p>
            </Card>
            <Card>
              <p className="text-xs text-muted">Live Online (Avail / Repos / Pause)</p>
              <p className="mt-1 text-xl font-bold">
                {ov.fleetSummary.liveOnlineCounts.available} /{" "}
                {ov.fleetSummary.liveOnlineCounts.repositioning} /{" "}
                {ov.fleetSummary.liveOnlineCounts.temporarilyUnavailable}
              </p>
            </Card>
            <Card>
              <p className="text-xs text-muted">Declared Online Seats (Org)</p>
              <p className="mt-1 text-xl font-bold">
                {ov.fleetSummary.totalDeclaredSeatsOnline}
              </p>
            </Card>
          </div>

          <Card className="space-y-3">
            <CardHeader>
              <CardTitle className="text-base">
                Corridor Demand vs Supply Summary ({horizon}m)
              </CardTitle>
            </CardHeader>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted">
                    <th className="py-2 pr-3">Station</th>
                    <th className="py-2 pr-3">Corridor Vehicles (Seats)</th>
                    <th className="py-2 pr-3">Org Incoming</th>
                    <th className="py-2 pr-3">Demand Req</th>
                    <th className="py-2 pr-3">Net Gap</th>
                    <th className="py-2">Coverage</th>
                  </tr>
                </thead>
                <tbody>
                  {ov.corridorSupply.stations.map((s) => {
                    const orgInc = ov.orgIncomingByStation[s.stationCode];
                    return (
                      <tr key={s.stationCode} className="border-b border-border/60">
                        <td className="py-2 pr-3 font-medium">
                          {s.stationName} ({s.stationCode})
                        </td>
                        <td className="py-2 pr-3">
                          {s.presentVehicles} + {s.incomingCommittedVehicles} incoming (
                          {s.presentSeats + s.incomingCommittedSeats} seats)
                        </td>
                        <td className="py-2 pr-3">
                          {orgInc
                            ? `${orgInc.vehicles} veh (${orgInc.seats} seats)`
                            : "0"}
                        </td>
                        <td className="py-2 pr-3">
                          {s.comparableDemandRequests ?? "—"} ({s.demandCategory})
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
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {poolingOvQ.data && (
            <Card className="space-y-3">
              <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">
                  Micro-Pooling Aggregate Feasibility (Phase 7)
                </CardTitle>
                <Badge variant="simulated">{poolingOvQ.data.dataMode}</Badge>
              </CardHeader>
              <p className="text-[11px] text-muted">{poolingOvQ.data.privacyNotice}</p>
              <div className="grid gap-3 sm:grid-cols-2 text-xs">
                <div className="rounded-lg border border-border bg-background p-3">
                  <p className="font-semibold">Open Planning Intents by Station</p>
                  {poolingOvQ.data.openIntentsByStation.length === 0 ? (
                    <p className="mt-1 text-muted">No active pooling intents.</p>
                  ) : (
                    poolingOvQ.data.openIntentsByStation.map((row) => (
                      <p key={row._id} className="mt-1 text-muted">
                        {row._id}: {row.intentCount} intents ({row.requestedSeats} seats)
                      </p>
                    ))
                  )}
                </div>
                <div className="rounded-lg border border-border bg-background p-3">
                  <p className="font-semibold">Active Capacity Holds by Zone</p>
                  {poolingOvQ.data.zoneHolds.length === 0 ? (
                    <p className="mt-1 text-muted">No active pooled holds.</p>
                  ) : (
                    poolingOvQ.data.zoneHolds.map((row) => (
                      <p key={row._id} className="mt-1 text-muted">
                        {row._id}: {row.holdsCount} holds ({row.seatsReserved} seats)
                      </p>
                    ))
                  )}
                </div>
              </div>
            </Card>
          )}

          {commutesOvQ.data && (
            <Card className="space-y-3">
              <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm">
                  Organization Upcoming Commute Windows (Phase 9)
                </CardTitle>
                <Badge variant="simulated">{commutesOvQ.data.dataMode}</Badge>
              </CardHeader>
              <p className="text-[11px] text-muted">
                {commutesOvQ.data.notice ?? commutesOvQ.data.disclaimer}
              </p>
              <p className="text-xs font-medium">
                Upcoming recurring occurrences (next {commutesOvQ.data.horizonHours}h):{" "}
                <strong>{commutesOvQ.data.totalUpcomingOccurrences}</strong> across{" "}
                <strong>{commutesOvQ.data.buckets.length}</strong> window(s) (small cohorts masked)
              </p>
            </Card>
          )}

          {disruptionsOvQ.data && (
            <Card className="space-y-3">
              <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm">
                  Corridor Disruptions &amp; Fleet Impact (Phase 10)
                </CardTitle>
                <Badge variant="simulated">{disruptionsOvQ.data.dataMode}</Badge>
              </CardHeader>
              <p className="text-[11px] text-muted">{disruptionsOvQ.data.note}</p>
              <div className="grid gap-3 sm:grid-cols-3 text-xs">
                <div className="rounded-lg border border-border bg-background p-2.5">
                  <p className="text-muted">Simulated Active Alerts</p>
                  <p className="text-lg font-bold">
                    {disruptionsOvQ.data.simulatedActiveDisruptions.length}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background p-2.5">
                  <p className="text-muted">Org Commitments Impacted</p>
                  <p className="text-lg font-bold">
                    {disruptionsOvQ.data.commitmentsAtDisruptedStations}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background p-2.5">
                  <p className="text-muted">Real Feed Status</p>
                  <p className="text-sm font-semibold">
                    {disruptionsOvQ.data.realFeedStatus.corridorKnowledgeStatus}
                  </p>
                </div>
              </div>
            </Card>
          )}

          {ridesOvQ.data && (
            <Card className="space-y-3">
              <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm">
                  Organization Simulated Rides Overview (Phase 8)
                </CardTitle>
                <Badge variant="simulated">{ridesOvQ.data.dataMode}</Badge>
              </CardHeader>
              <p className="text-[11px] text-muted">
                {ridesOvQ.data.privacyNotice} {ridesOvQ.data.earningsNotice}
              </p>
              <div className="grid gap-3 sm:grid-cols-3 text-xs">
                <div className="rounded-lg border border-border bg-background p-2.5">
                  <p className="text-muted">Eligible Org Drivers</p>
                  <p className="text-lg font-bold">{ridesOvQ.data.eligibleOrgDriversCount}</p>
                </div>
                <div className="rounded-lg border border-border bg-background p-2.5">
                  <p className="text-muted">Active Pending Offers</p>
                  <p className="text-lg font-bold">{ridesOvQ.data.activeOffersCount}</p>
                </div>
                <div className="rounded-lg border border-border bg-background p-2.5">
                  <p className="text-muted">Logged Org Rides</p>
                  <p className="text-lg font-bold">
                    {ridesOvQ.data.ridesByStatus.reduce((s, r) => s + r.count, 0)}
                  </p>
                </div>
              </div>
            </Card>
          )}

          {commutesOvQ.data && (
            <Card className="space-y-3">
              <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm">
                  Organization Upcoming Commute Windows (Phase 9)
                </CardTitle>
                <Badge variant="simulated">{commutesOvQ.data.dataMode}</Badge>
              </CardHeader>
              <p className="text-[11px] text-muted">
                {commutesOvQ.data.notice ?? commutesOvQ.data.disclaimer}
              </p>
              <p className="text-xs font-medium">
                Upcoming recurring occurrences (next {commutesOvQ.data.horizonHours}h):{" "}
                <strong>{commutesOvQ.data.totalUpcomingOccurrences}</strong> across{" "}
                <strong>{commutesOvQ.data.buckets.length}</strong> window(s) (small cohorts masked)
              </p>
            </Card>
          )}

          {disruptionsOvQ.data && (
            <Card className="space-y-3">
              <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-sm">
                  Corridor Disruptions &amp; Fleet Impact (Phase 10)
                </CardTitle>
                <Badge variant="simulated">{disruptionsOvQ.data.dataMode}</Badge>
              </CardHeader>
              <p className="text-[11px] text-muted">{disruptionsOvQ.data.note}</p>
              <div className="grid gap-3 sm:grid-cols-3 text-xs">
                <div className="rounded-lg border border-border bg-background p-2.5">
                  <p className="text-muted">Simulated Active Alerts</p>
                  <p className="text-lg font-bold">
                    {disruptionsOvQ.data.simulatedActiveDisruptions.length}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background p-2.5">
                  <p className="text-muted">Org Commitments Impacted</p>
                  <p className="text-lg font-bold">
                    {disruptionsOvQ.data.commitmentsAtDisruptedStations}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background p-2.5">
                  <p className="text-muted">Real Feed Status</p>
                  <p className="text-sm font-semibold">
                    {disruptionsOvQ.data.realFeedStatus.corridorKnowledgeStatus}
                  </p>
                </div>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function OperatorDemandOverviewCard() {
  const [horizon, setHorizon] = useState<5 | 15 | 30>(15);
  const fcQ = useQuery({
    queryKey: ["operator-corridor-forecast", horizon],
    queryFn: () => forecastService.fetchCorridorForecast(horizon),
  });

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle className="text-sm">
            Corridor Station Demand Overview (Phase 5)
          </CardTitle>
          <p className="text-xs text-muted">
            Corridor-wide station demand outlook across the next {horizon} minutes. Live fleet allocation stays deferred to Phase 11.
          </p>
        </div>
        <div className="flex items-center gap-1.5">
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
      {fcQ.isLoading ? (
        <Skeleton className="h-20 w-full" />
      ) : fcQ.isError || fcQ.data?.status === "unavailable" ? (
        <p className="text-xs text-muted">
          Corridor demand forecast unavailable right now ({fcQ.data?.unavailableReason ?? "service offline"}).
        </p>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge variant={fcQ.data?.dataMode === "SIMULATED" ? "simulated" : "success"}>
              Mode: {fcQ.data?.dataMode}
            </Badge>
            <span className="text-[11px] text-muted">
              Non-binding aggregate demand context; vehicle capacity remains unallocated until Phase 6/11.
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {(fcQ.data?.forecasts ?? []).slice(0, 8).map((f) => (
              <div
                key={f.stationCode}
                className="rounded-lg border border-border bg-background p-2.5 text-xs"
              >
                <p className="font-semibold">
                  {f.stationName} ({f.stationCode})
                </p>
                <p className="text-[11px] text-muted">
                  {f.expectedRequests?.toFixed(1) ?? "—"} req ({f.demandCategory})
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

function OperatorCorridorReferenceCard() {
  const stationsQ = useQuery({
    queryKey: ["operator-corridor-stations"],
    queryFn: () => metroService.fetchMetroStations({ limit: 50 }),
  });
  const stations = stationsQ.data?.stations ?? [];
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MapPin className="h-4 w-4 text-primary" />
          <CardTitle className="text-sm">
            Pilot Corridor Reference (Indiranagar–Whitefield · {stations.length} Stations)
          </CardTitle>
        </div>
        <Badge variant="success">Phase 4 Registry</Badge>
      </div>
      {stationsQ.isLoading ? (
        <Skeleton className="h-20 w-full" />
      ) : stationsQ.isError ? (
        <p className="text-xs text-error">Unable to load corridor stations.</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {stations.map((s) => (
            <div
              key={s.stationCode}
              className="rounded-lg border border-border bg-background p-2.5 text-xs"
            >
              <p className="font-semibold">
                {s.corridorOrder}. {s.canonicalName}
              </p>
              <p className="text-[11px] text-muted">
                {s.stationCode} · {s.pickupZoneSummary?.totalEligibleZones ?? 0} zone(s) (
                {s.pickupZoneSummary?.fieldVerifiedZones ?? 0} verified)
              </p>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
