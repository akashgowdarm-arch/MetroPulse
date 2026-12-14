import { AlertTriangle, Clock, ServerCrash, ShieldOff } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { roleHomePath } from "@/components/ProtectedRoute";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { useAuth } from "@/context/AuthContext";

export function ForbiddenPage() {
  const { user } = useAuth();
  const location = useLocation();
  const state = location.state as {
    requiredRoles?: string[];
    currentRole?: string;
  } | null;

  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-error/15 text-error">
        <ShieldOff className="h-6 w-6" />
      </div>
      <h1 className="text-2xl font-bold">Access Restricted (403)</h1>
      <p className="mt-2 text-sm text-muted">
        Your current account role ({state?.currentRole ?? user?.role ?? "guest"})
        does not have permission to open this workspace.
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <Button asChild>
          <Link to={user ? roleHomePath(user.role) : "/"}>
            {user ? "Go to My Workspace" : "Return Home"}
          </Link>
        </Button>
      </div>
    </div>
  );
}

export function SessionExpiredPage() {
  const { sessionNotice, clearSessionNotice } = useAuth();
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-warning/15 text-warning">
        <Clock className="h-6 w-6" />
      </div>
      <h1 className="text-2xl font-bold">Session Expired or Revoked</h1>
      <p className="mt-2 text-sm text-muted">
        {sessionNotice ||
          "Your authentication session expired or was revoked for security. Please sign in again."}
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <Button asChild onClick={clearSessionNotice}>
          <Link to="/login">Sign In Again</Link>
        </Button>
      </div>
    </div>
  );
}

export function ServiceUnavailablePage() {
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-warning/15 text-warning">
        <ServerCrash className="h-6 w-6" />
      </div>
      <h1 className="text-2xl font-bold">Service Unavailable (503)</h1>
      <p className="mt-2 text-sm text-muted">
        The MetroPulse API or an underlying service is temporarily unreachable. Please retry shortly.
      </p>
      <div className="mt-6 flex justify-center">
        <Button asChild variant="outline">
          <Link to="/">Return to Status Page</Link>
        </Button>
      </div>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/15 text-primary">
        <AlertTriangle className="h-6 w-6" />
      </div>
      <p className="text-xs font-semibold text-primary">404</p>
      <h1 className="mt-1 text-2xl font-bold">Page Not Found</h1>
      <p className="mt-2 text-sm text-muted">
        The route you requested does not exist in MetroPulse.
      </p>
      <Button asChild className="mt-6">
        <Link to="/">Return to MetroPulse</Link>
      </Button>
    </div>
  );
}

export function LegalDraftPage({ mode }: { mode: "privacy" | "terms" }) {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Card>
        <p className="text-xs font-semibold uppercase tracking-wider text-warning">
          Draft Policy — Academic &amp; Pilot Stage
        </p>
        <h1 className="mt-1 text-2xl font-bold">
          {mode === "privacy" ? "MetroPulse Privacy Policy (Draft)" : "MetroPulse Terms of Use (Draft)"}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          {mode === "privacy"
            ? "MetroPulse stores only essential account, verification, and session data required for platform authentication and onboarding. Sensitive verification documents are restricted to private storage with short-lived authorized access. Geolocation is never requested on public pages and continuous driver tracking is deferred until authorized operational phases."
            : "MetroPulse is currently an academic and pilot mobility intelligence software project targeting the Indiranagar–Whitefield corridor. Live ride dispatch, commercial pooling, fare collection, and emergency dispatch integration are not active in Phase 3."}
        </p>
      </Card>
    </div>
  );
}
