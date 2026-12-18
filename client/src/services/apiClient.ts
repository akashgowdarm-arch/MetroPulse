import axios, { AxiosError, type InternalAxiosRequestConfig } from "axios";

const API_BASE_URL =
  import.meta.env.VITE_API_URL || "http://localhost:5000/api/v1";

export interface ApiErrorPayload {
  message: string;
  statusCode?: number;
  code?: string;
}

export class ApiClientError extends Error {
  public readonly statusCode?: number;
  public readonly code?: string;

  constructor(payload: ApiErrorPayload) {
    super(payload.message);
    this.name = "ApiClientError";
    this.statusCode = payload.statusCode;
    this.code = payload.code;
  }
}

let inMemoryAccessToken: string | null = null;
let inMemoryCsrfToken: string | null = null;
let refreshHandler: (() => Promise<string | null>) | null = null;
let sessionExpiredHandler: ((reason?: string) => void) | null = null;
let inFlightRefreshPromise: Promise<string | null> | null = null;

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setCsrfToken(token: string | null): void {
  inMemoryCsrfToken = token;
}

export function registerAuthCallbacks(callbacks: {
  onRefresh: () => Promise<string | null>;
  onSessionExpired: (reason?: string) => void;
}): void {
  refreshHandler = callbacks.onRefresh;
  sessionExpiredHandler = callbacks.onSessionExpired;
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split("=")[1]) : null;
}

function mapFriendlyErrorMessage(
  status: number | undefined,
  serverMessage: string | undefined,
  code: string | undefined
): string {
  if (status === 429) {
    return (
      serverMessage ||
      "Too many requests. Please wait a short while before trying again."
    );
  }
  if (status === 413) {
    return "Uploaded file exceeds the 5 MB limit.";
  }
  if (status && status >= 500) {
    return (
      serverMessage ||
      "MetroPulse API encountered a server error. Please try again shortly."
    );
  }
  if (code === "ACCOUNT_SUSPENDED") {
    return serverMessage || "This account is currently suspended.";
  }
  return serverMessage || "Unable to complete request.";
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 10000,
  withCredentials: true,
  headers: {
    "Content-Type": "application/json",
  },
});

apiClient.interceptors.request.use((config) => {
  if (inMemoryAccessToken) {
    config.headers.Authorization = `Bearer ${inMemoryAccessToken}`;
  }
  const csrf = inMemoryCsrfToken || readCookie("mp_csrf_token");
  if (csrf) {
    config.headers["X-CSRF-Token"] = csrf;
  }
  return config;
});

type RetryableRequestConfig = InternalAxiosRequestConfig & {
  _retried?: boolean;
};

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ message?: string; code?: string }>) => {
    const config = error.config as RetryableRequestConfig | undefined;
    const status = error.response?.status;
    const code = error.response?.data?.code || error.code;
    const method = config?.method?.toUpperCase() || "GET";
    const reqUrl = config?.url || "";

    const isAuthEndpoint =
      reqUrl.includes("/auth/login") ||
      reqUrl.includes("/auth/google") ||
      reqUrl.includes("/auth/register") ||
      reqUrl.includes("/auth/refresh") ||
      reqUrl.includes("/auth/logout");

    // Single in-flight refresh for safe idempotent GET/HEAD requests only
    if (
      status === 401 &&
      config &&
      !config._retried &&
      !isAuthEndpoint &&
      (method === "GET" || method === "HEAD") &&
      refreshHandler &&
      inMemoryAccessToken
    ) {
      config._retried = true;
      try {
        if (!inFlightRefreshPromise) {
          inFlightRefreshPromise = refreshHandler().finally(() => {
            inFlightRefreshPromise = null;
          });
        }
        const nextToken = await inFlightRefreshPromise;
        if (nextToken) {
          config.headers.Authorization = `Bearer ${nextToken}`;
          return apiClient(config);
        }
      } catch {
        sessionExpiredHandler?.("session_expired");
      }
    }

    if (
      status === 401 &&
      !isAuthEndpoint &&
      (code === "SESSION_REVOKED" || code === "TOKEN_REUSE_DETECTED")
    ) {
      sessionExpiredHandler?.(code);
    }

    const message = mapFriendlyErrorMessage(
      status,
      error.response?.data?.message || error.message,
      code
    );

    return Promise.reject(
      new ApiClientError({
        message,
        statusCode: status,
        code,
      })
    );
  }
);
