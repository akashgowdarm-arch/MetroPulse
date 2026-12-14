import { apiClient } from "@/services/apiClient";
import type {
  ActiveSessionItem,
  AuthSessionResponse,
  AuthUser,
  PreferredLanguage,
} from "@/types/auth";

export async function fetchCsrfToken(): Promise<string> {
  const res = await apiClient.get<{ csrfToken: string }>("/auth/csrf");
  return res.data.csrfToken;
}

export async function registerAccount(payload: {
  fullName: string;
  email: string;
  phone?: string;
  password: string;
  role: "passenger" | "driver" | "operator";
  preferredLanguage: PreferredLanguage;
  driverCategory?: "auto_rickshaw" | "shared_shuttle" | "cab";
  organizationName?: string;
  operatorCategory?:
    | "shuttle_fleet"
    | "auto_collective"
    | "corporate_commute"
    | "educational_campus";
}): Promise<AuthSessionResponse> {
  const res = await apiClient.post<AuthSessionResponse>("/auth/register", payload);
  return res.data;
}

export async function loginAccount(payload: {
  email: string;
  password: string;
}): Promise<AuthSessionResponse> {
  const res = await apiClient.post<AuthSessionResponse>("/auth/login", payload);
  return res.data;
}

export async function refreshSession(): Promise<AuthSessionResponse> {
  const res = await apiClient.post<AuthSessionResponse>("/auth/refresh");
  return res.data;
}

export async function logoutAccount(): Promise<void> {
  await apiClient.post("/auth/logout");
}

export async function logoutAllDevices(): Promise<void> {
  await apiClient.post("/auth/logout-all");
}

export async function fetchCurrentUser(): Promise<AuthUser> {
  const res = await apiClient.get<{ user: AuthUser }>("/auth/me");
  return res.data.user;
}

export async function changePassword(payload: {
  currentPassword: string;
  newPassword: string;
}): Promise<{ message: string; accessToken: string; csrfToken: string }> {
  const res = await apiClient.post<{
    message: string;
    accessToken: string;
    csrfToken: string;
  }>("/auth/change-password", payload);
  return res.data;
}

export async function forgotPassword(payload: {
  email: string;
}): Promise<{ message: string }> {
  const res = await apiClient.post<{ message: string }>(
    "/auth/forgot-password",
    payload
  );
  return res.data;
}

export async function resetPassword(payload: {
  token: string;
  newPassword: string;
}): Promise<{ message: string }> {
  const res = await apiClient.post<{ message: string }>(
    "/auth/reset-password",
    payload
  );
  return res.data;
}

export async function verifyEmail(payload: {
  token: string;
}): Promise<{ message: string }> {
  const res = await apiClient.post<{ message: string }>(
    "/auth/verify-email",
    payload
  );
  return res.data;
}

export async function resendVerification(payload: {
  email: string;
}): Promise<{
  message: string;
  emailDelivery: { delivered: boolean; reason?: string };
}> {
  const res = await apiClient.post<{
    message: string;
    emailDelivery: { delivered: boolean; reason?: string };
  }>("/auth/resend-verification", payload);
  return res.data;
}

export async function updateMyProfile(payload: {
  fullName?: string;
  phone?: string | null;
  preferredLanguage?: PreferredLanguage;
}): Promise<AuthUser> {
  const res = await apiClient.patch<{ user: AuthUser }>("/users/me", payload);
  return res.data.user;
}

export async function fetchMySessions(): Promise<ActiveSessionItem[]> {
  const res = await apiClient.get<{ sessions: ActiveSessionItem[] }>(
    "/auth/sessions"
  );
  return res.data.sessions;
}

export async function revokeSessionById(sessionId: string): Promise<void> {
  await apiClient.delete(`/auth/sessions/${sessionId}`);
}
