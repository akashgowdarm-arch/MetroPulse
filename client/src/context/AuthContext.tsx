import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  registerAuthCallbacks,
  setAccessToken,
  setCsrfToken,
} from "@/services/apiClient";
import * as authService from "@/services/authService";
import type { AuthSessionResponse, AuthUser } from "@/types/auth";

interface AuthContextValue {
  user: AuthUser | null;
  isInitializing: boolean;
  sessionNotice: string | null;
  clearSessionNotice: () => void;
  applySession: (session: AuthSessionResponse) => void;
  setUser: (user: AuthUser | null) => void;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  handleSessionExpired: (reason?: string) => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const clearAuthState = useCallback(
    (notice: string | null = null) => {
      setAccessToken(null);
      document.cookie = "mp_session_hint=; Max-Age=0; path=/";
      setCsrfToken(null);
      setUser(null);
      queryClient.clear();
      if (notice) {
        setSessionNotice(notice);
      }
    },
    [queryClient]
  );

  const applySession = useCallback(
    (session: AuthSessionResponse) => {
      setUser((prev) => {
        if (prev && (prev.id !== session.user.id || prev.role !== session.user.role)) {
          queryClient.clear();
        }
        return session.user;
      });
      setAccessToken(session.accessToken);
      document.cookie = "mp_session_hint=1; path=/; SameSite=Lax; Max-Age=604800";
      setCsrfToken(session.csrfToken);
      setSessionNotice(null);
    },
    [queryClient]
  );

  const handleSessionExpired = useCallback(
    (reason?: string) => {
      const msg =
        reason === "ACCOUNT_SUSPENDED"
          ? "Your account was suspended. Please contact platform support."
          : "Your session expired or was revoked. Please sign in again.";
      clearAuthState(msg);
    },
    [clearAuthState]
  );

  useEffect(() => {
    registerAuthCallbacks({
      onRefresh: async () => {
        const session = await authService.refreshSession();
        applySession(session);
        return session.accessToken;
      },
      onSessionExpired: handleSessionExpired,
    });
  }, [applySession, handleSessionExpired]);

  useEffect(() => {
    let mounted = true;
    async function restoreSession() {
      const hasSessionHint =
        typeof document !== "undefined" &&
        document.cookie.includes("mp_session_hint=1");

      if (!hasSessionHint) {
        if (mounted) {
          setAccessToken(null);
          setUser(null);
          setIsInitializing(false);
        }
        return;
      }

      try {
        const csrf = await authService.fetchCsrfToken();
        setCsrfToken(csrf);
        const session = await authService.refreshSession();
        if (mounted) {
          applySession(session);
        }
      } catch {
        if (typeof document !== "undefined") {
          document.cookie =
            "mp_session_hint=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
        }
        if (mounted) {
          setAccessToken(null);
          setUser(null);
        }
      } finally {
        if (mounted) {
          setIsInitializing(false);
        }
      }
    }
    void restoreSession();
    return () => {
      mounted = false;
    };
  }, [applySession]);

  const logout = useCallback(async () => {
    try {
      await authService.logoutAccount();
    } finally {
      clearAuthState();
    }
  }, [clearAuthState]);

  const logoutAll = useCallback(async () => {
    try {
      await authService.logoutAllDevices();
    } finally {
      clearAuthState("Signed out across all active devices.");
    }
  }, [clearAuthState]);

  const clearSessionNotice = useCallback(() => setSessionNotice(null), []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isInitializing,
        sessionNotice,
        clearSessionNotice,
        applySession,
        setUser,
        logout,
        logoutAll,
        handleSessionExpired,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
