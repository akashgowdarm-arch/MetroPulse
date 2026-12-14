import { apiClient } from "@/services/apiClient";

export type VerificationStatus =
  | "pending"
  | "under_review"
  | "approved"
  | "rejected"
  | "suspended";

export interface DriverProfileDTO {
  _id: string;
  userId: string;
  driverCategory: "auto_rickshaw" | "shared_shuttle" | "cab";
  drivingExperienceYears: number | null;
  licenseNumberMasked: string | null;
  verificationStatus: VerificationStatus;
  documentIds: string[];
  preferredStations: string[];
  preferredZones: string[];
  activeVehicleId: string | null;
  operatorId: string | null;
  availabilityStatus: "offline" | "available" | "en_route" | "on_trip";
  reviewInfo?: {
    reviewedByAdminId?: string | null;
    reviewedAtUtc?: string | null;
    rejectionReason?: string | null;
    notes?: string | null;
  };
  restrictions: string[];
  createdAt: string;
  updatedAt: string;
}

export interface VehicleDTO {
  _id: string;
  ownerUserId: string;
  assignedDriverId?: string | null;
  operatorId?: string | null;
  vehicleCategory:
    | "auto_rickshaw"
    | "electric_auto"
    | "shared_shuttle"
    | "van"
    | "cab";
  registrationNumber: string;
  manufacturer?: string | null;
  modelName?: string | null;
  seatingCapacity: number;
  verificationStatus: VerificationStatus;
  operationalStatus: "inactive" | "active" | "maintenance" | "suspended";
  permitInfo?: {
    commercialPermitDeclared: boolean;
    permitNumberMasked?: string | null;
    insuranceValidUntilUtc?: string | null;
  };
  reviewInfo?: {
    rejectionReason?: string | null;
    reviewedAtUtc?: string | null;
  };
  createdAt: string;
  updatedAt: string;
}

export interface VerificationDocumentDTO {
  id: string;
  entityType: "driver" | "vehicle" | "operator" | "profile";
  entityId: string;
  documentCategory:
    | "driving_license"
    | "vehicle_rc"
    | "commercial_permit"
    | "insurance_certificate"
    | "operator_registration"
    | "profile_image"
    | "vehicle_photo";
  mimeType: string;
  sizeBytes: number;
  verificationStatus: "pending" | "under_review" | "approved" | "rejected";
  rejectionReason?: string | null;
  storageProvider: "supabase" | "local_private_dev" | "unconfigured";
  externalStorageConfigured?: boolean;
  uploadedAtUtc: string;
}

export async function fetchMyDriverProfile(): Promise<DriverProfileDTO> {
  const res = await apiClient.get<{ driverProfile: DriverProfileDTO }>("/drivers/me");
  return res.data.driverProfile;
}

export async function updateMyDriverProfile(payload: {
  driverCategory?: "auto_rickshaw" | "shared_shuttle" | "cab";
  drivingExperienceYears?: number;
  licenseNumber?: string;
  preferredStations?: string[];
  preferredZones?: string[];
  activeVehicleId?: string | null;
}): Promise<DriverProfileDTO> {
  const res = await apiClient.patch<{ driverProfile: DriverProfileDTO }>(
    "/drivers/me",
    payload
  );
  return res.data.driverProfile;
}

export async function submitDriverVerification(): Promise<{
  message: string;
  driverProfile: DriverProfileDTO;
}> {
  const res = await apiClient.post<{
    message: string;
    driverProfile: DriverProfileDTO;
  }>("/drivers/me/verification");
  return res.data;
}

export async function fetchDriverVerification(): Promise<{
  verificationStatus: VerificationStatus;
  reviewInfo: { rejectionReason?: string | null; notes?: string | null } | null;
  documents: Array<{
    _id: string;
    documentCategory: string;
    verificationStatus: string;
    rejectionReason?: string | null;
    uploadedAtUtc: string;
  }>;
  restrictions: string[];
}> {
  const res = await apiClient.get("/drivers/me/verification");
  return res.data;
}

export async function fetchMyVehicles(page = 1, limit = 20): Promise<{
  vehicles: VehicleDTO[];
  pagination: { page: number; limit: number; total: number };
}> {
  const res = await apiClient.get("/vehicles/me", { params: { page, limit } });
  return res.data;
}

export async function registerVehicle(payload: {
  vehicleCategory:
    | "auto_rickshaw"
    | "electric_auto"
    | "shared_shuttle"
    | "van"
    | "cab";
  registrationNumber: string;
  manufacturer?: string;
  modelName?: string;
  seatingCapacity: number;
  operatorId?: string;
  permitInfo?: {
    commercialPermitDeclared: boolean;
    permitNumber?: string;
  };
}): Promise<VehicleDTO> {
  const res = await apiClient.post<{ vehicle: VehicleDTO }>("/vehicles", payload);
  return res.data.vehicle;
}

export async function updateVehicle(
  id: string,
  payload: {
    manufacturer?: string;
    modelName?: string;
    seatingCapacity?: number;
    operationalStatus?: "inactive" | "maintenance";
  }
): Promise<VehicleDTO> {
  const res = await apiClient.patch<{ vehicle: VehicleDTO }>(
    `/vehicles/${id}`,
    payload
  );
  return res.data.vehicle;
}

export async function uploadVerificationDocument(
  formData: FormData
): Promise<VerificationDocumentDTO> {
  const res = await apiClient.post<{ document: VerificationDocumentDTO }>(
    "/verification-documents",
    formData,
    {
      headers: { "Content-Type": "multipart/form-data" },
      timeout: 20000,
    }
  );
  return res.data.document;
}

export async function fetchMyVerificationDocuments(page = 1, limit = 20): Promise<{
  documents: VerificationDocumentDTO[];
  pagination: { page: number; limit: number; total: number };
}> {
  const res = await apiClient.get("/verification-documents/me", {
    params: { page, limit },
  });
  return res.data;
}

export async function fetchDocumentSignedAccess(documentId: string): Promise<{
  documentId: string;
  storageProvider: string;
  accessPath: string;
  expiresAtUtc: string;
}> {
  const res = await apiClient.get(`/verification-documents/${documentId}/access`);
  return res.data;
}
