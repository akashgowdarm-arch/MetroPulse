import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import type { UserRole } from "@/types/auth";
import { isSafeInternalPath } from "@/utils/format";

export function roleHomePath(role: UserRole): string {
  switch (role) {
    case "passenger":
      return "/passenger";
    case "driver":
      return "/driver";
    case "operator":
      return "/operator";
    case "admin":
      return "/admin";
  }
}

export function ProtectedRoute({
  children,
  allowedRoles,
}: {
  children: ReactNode;
  allowedRoles?: UserRole[];
}) {
  const { user, isInitializing, sessionNotice } = useAuth();
  const location = useLocation();

  if (isInitializing) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-[40vh] items-center justify-center text-sm text-muted"
      >
        Verifying session...
      </div>
    );
  }

  if (!user) {
    if (sessionNotice) {
      return <Navigate to="/session-expired" replace />;
    }
    const safeFrom = isSafeInternalPath(location.pathname)
      ? location.pathname
      : "/";
    return <Navigate to="/login" state={{ from: safeFrom }} replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return (
      <Navigate
        to="/forbidden"
        state={{ requiredRoles: allowedRoles, currentRole: user.role }}
        replace
      />
    );
  }

  return <>{children}</>;
}
