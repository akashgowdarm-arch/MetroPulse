import { apiClient } from "@/services/apiClient";
import type { VerificationStatus } from "@/services/driverService";
import type { AuthUser, UserRole } from "@/types/auth";

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
}

export interface AdminDriverItem {
  _id: string;
  userId: {
    _id: string;
    fullName: string;
    email: string;
    phone?: string | null;
    status: string;
  };
  driverCategory: string;
  licenseNumberMasked?: string | null;
  verificationStatus: VerificationStatus;
  documentIds: string[];
  reviewInfo?: {
    rejectionReason?: string | null;
    notes?: string | null;
    reviewedAtUtc?: string | null;
  };
  updatedAt: string;
}

export interface AdminVehicleItem {
  _id: string;
  ownerUserId: {
    _id: string;
    fullName: string;
    email: string;
    role: string;
  };
  vehicleCategory: string;
  registrationNumber: string;
  manufacturer?: string | null;
  modelName?: string | null;
  seatingCapacity: number;
  verificationStatus: VerificationStatus;
  operationalStatus: string;
  documentIds: string[];
  reviewInfo?: {
    rejectionReason?: string | null;
    reviewedAtUtc?: string | null;
  };
  updatedAt: string;
}

export interface AdminOperatorItem {
  _id: string;
  organizationCode: string;
  organizationName: string;
  ownerUserId: {
    _id: string;
    fullName: string;
    email: string;
  };
  operatorCategory: string;
  contactEmail: string;
  verificationStatus: VerificationStatus;
  operationalStatus: string;
  documentIds: string[];
  reviewInfo?: {
    rejectionReason?: string | null;
    reviewedAtUtc?: string | null;
  };
  updatedAt: string;
}

export interface AuditLogItem {
  _id: string;
  actorUserId?: string | null;
  actorRole: string;
  actionType: string;
  targetResource: string;
  targetId?: string | null;
  safeMetadata: Record<string, unknown>;
  correlationId: string;
  result: "success" | "failure" | "denied";
  timestampUtc: string;
}

export async function fetchAdminUsers(params: {
  page?: number;
  limit?: number;
  role?: UserRole | "";
  status?: string;
}): Promise<{ users: AuthUser[]; pagination: PaginationMeta }> {
  const res = await apiClient.get("/admin/users", {
    params: {
      page: params.page ?? 1,
      limit: params.limit ?? 10,
      ...(params.role ? { role: params.role } : {}),
      ...(params.status ? { status: params.status } : {}),
    },
  });
  return res.data;
}

export async function updateAdminUserStatus(
  userId: string,
  payload: { status: "active" | "suspended"; reason?: string }
): Promise<AuthUser> {
  const res = await apiClient.patch<{ user: AuthUser }>(
    `/admin/users/${userId}/status`,
    payload
  );
  return res.data.user;
}

export async function revokeAdminUserSessions(userId: string): Promise<void> {
  await apiClient.post(`/admin/users/${userId}/revoke-sessions`);
}

export async function fetchAdminDrivers(params: {
  page?: number;
  limit?: number;
  verificationStatus?: VerificationStatus | "";
}): Promise<{ drivers: AdminDriverItem[]; pagination: PaginationMeta }> {
  const res = await apiClient.get("/admin/drivers", {
    params: {
      page: params.page ?? 1,
      limit: params.limit ?? 10,
      ...(params.verificationStatus
        ? { verificationStatus: params.verificationStatus }
        : {}),
    },
  });
  return res.data;
}

export async function reviewAdminDriver(
  driverId: string,
  payload: {
    decision: "approved" | "rejected" | "under_review" | "suspended";
    rejectionReason?: string;
    notes?: string;
  }
) {
  const res = await apiClient.post(`/admin/drivers/${driverId}/review`, payload);
  return res.data;
}

export async function fetchAdminVehicles(params: {
  page?: number;
  limit?: number;
  verificationStatus?: VerificationStatus | "";
}): Promise<{ vehicles: AdminVehicleItem[]; pagination: PaginationMeta }> {
  const res = await apiClient.get("/admin/vehicles", {
    params: {
      page: params.page ?? 1,
      limit: params.limit ?? 10,
      ...(params.verificationStatus
        ? { verificationStatus: params.verificationStatus }
        : {}),
    },
  });
  return res.data;
}

export async function reviewAdminVehicle(
  vehicleId: string,
  payload: {
    decision: "approved" | "rejected" | "under_review" | "suspended";
    rejectionReason?: string;
  }
) {
  const res = await apiClient.post(
    `/admin/vehicles/${vehicleId}/review`,
    payload
  );
  return res.data;
}

export async function fetchAdminOperators(params: {
  page?: number;
  limit?: number;
  verificationStatus?: VerificationStatus | "";
}): Promise<{ operators: AdminOperatorItem[]; pagination: PaginationMeta }> {
  const res = await apiClient.get("/admin/operators", {
    params: {
      page: params.page ?? 1,
      limit: params.limit ?? 10,
      ...(params.verificationStatus
        ? { verificationStatus: params.verificationStatus }
        : {}),
    },
  });
  return res.data;
}

export async function reviewAdminOperator(
  operatorId: string,
  payload: {
    decision: "approved" | "rejected" | "under_review" | "suspended";
    rejectionReason?: string;
  }
) {
  const res = await apiClient.post(
    `/admin/operators/${operatorId}/review`,
    payload
  );
  return res.data;
}

export async function fetchAdminAuditLogs(params: {
  page?: number;
  limit?: number;
  actionType?: string;
  targetResource?: string;
}): Promise<{ logs: AuditLogItem[]; pagination: PaginationMeta }> {
  const res = await apiClient.get("/admin/audit-logs", {
    params: {
      page: params.page ?? 1,
      limit: params.limit ?? 15,
      ...(params.actionType ? { actionType: params.actionType } : {}),
      ...(params.targetResource
        ? { targetResource: params.targetResource }
        : {}),
    },
  });
  return res.data;
}
