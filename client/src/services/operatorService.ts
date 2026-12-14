import { apiClient } from "@/services/apiClient";
import type { VerificationStatus } from "@/services/driverService";

export interface MobilityOperatorDTO {
  _id: string;
  organizationCode: string;
  organizationName: string;
  ownerUserId: string;
  operatorCategory:
    | "shuttle_fleet"
    | "auto_collective"
    | "corporate_commute"
    | "educational_campus";
  contactEmail: string;
  contactPhone?: string | null;
  operatingRegions: string[];
  verificationStatus: VerificationStatus;
  operationalStatus: "inactive" | "active" | "suspended";
  reviewInfo?: {
    rejectionReason?: string | null;
    reviewedAtUtc?: string | null;
  };
  createdAt: string;
  updatedAt: string;
}

export interface OperatorMembershipDTO {
  _id: string;
  operatorId: string;
  userId:
    | string
    | {
        _id: string;
        fullName: string;
        email: string;
        role: string;
        status: string;
      };
  membershipRole: "owner" | "manager" | "dispatcher" | "fleet_driver";
  status: "invited" | "active" | "declined" | "removed" | "suspended";
  permissions: string[];
  invitedAtUtc: string;
  acceptedAtUtc?: string | null;
}

export async function fetchMyOperators(): Promise<{
  operators: MobilityOperatorDTO[];
  memberships: OperatorMembershipDTO[];
}> {
  const res = await apiClient.get("/operators/me");
  return res.data;
}

export async function createOperator(payload: {
  organizationName: string;
  operatorCategory:
    | "shuttle_fleet"
    | "auto_collective"
    | "corporate_commute"
    | "educational_campus";
  contactEmail: string;
  contactPhone?: string;
  operatingRegions?: string[];
}): Promise<MobilityOperatorDTO> {
  const res = await apiClient.post<{ operator: MobilityOperatorDTO }>(
    "/operators",
    payload
  );
  return res.data.operator;
}

export async function updateOperator(
  operatorId: string,
  payload: {
    organizationName?: string;
    contactEmail?: string;
    contactPhone?: string | null;
    operatingRegions?: string[];
  }
): Promise<MobilityOperatorDTO> {
  const res = await apiClient.patch<{ operator: MobilityOperatorDTO }>(
    `/operators/${operatorId}`,
    payload
  );
  return res.data.operator;
}

export async function submitOperatorVerification(operatorId: string): Promise<{
  message: string;
  operator: MobilityOperatorDTO;
}> {
  const res = await apiClient.post(`/operators/${operatorId}/verification`);
  return res.data;
}

export async function fetchOperatorMembers(
  operatorId: string,
  page = 1,
  limit = 20
): Promise<{
  members: OperatorMembershipDTO[];
  pagination: { page: number; limit: number; total: number };
}> {
  const res = await apiClient.get(`/operators/${operatorId}/members`, {
    params: { page, limit },
  });
  return res.data;
}

export async function inviteOperatorMember(
  operatorId: string,
  payload: {
    email: string;
    membershipRole: "manager" | "dispatcher" | "fleet_driver";
    permissions?: string[];
  }
): Promise<OperatorMembershipDTO> {
  const res = await apiClient.post<{ membership: OperatorMembershipDTO }>(
    `/operators/${operatorId}/members/invite`,
    payload
  );
  return res.data.membership;
}

export async function updateOperatorMembership(
  operatorId: string,
  memberId: string,
  payload: {
    status?: "active" | "declined" | "removed" | "suspended";
    membershipRole?: "manager" | "dispatcher" | "fleet_driver";
    permissions?: string[];
  }
): Promise<OperatorMembershipDTO> {
  const res = await apiClient.patch<{ membership: OperatorMembershipDTO }>(
    `/operators/${operatorId}/members/${memberId}`,
    payload
  );
  return res.data.membership;
}
