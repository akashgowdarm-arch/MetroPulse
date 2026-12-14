export type UserRole = "passenger" | "driver" | "operator" | "admin";
export type AccountStatus = "active" | "suspended" | "pending_verification";
export type PreferredLanguage = "en" | "kn";

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
  role: UserRole;
  status: AccountStatus;
  emailVerified: boolean;
  phoneVerified: boolean;
  profileImageRef: string | null;
  preferredLanguage: PreferredLanguage;
  lastLoginAtUtc: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthSessionResponse {
  user: AuthUser;
  accessToken: string;
  csrfToken: string;
  emailDelivery?: {
    delivered: boolean;
    reason?: string;
  };
}

export interface ActiveSessionItem {
  id: string;
  tokenFamilyId: string;
  deviceMetadata: {
    userAgent: string | null;
    ipMasked: string | null;
  };
  expiresAt: string;
  createdAt: string;
}
