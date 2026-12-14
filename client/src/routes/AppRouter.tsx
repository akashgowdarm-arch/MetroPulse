import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { ProtectedRoute, roleHomePath } from "@/components/ProtectedRoute";
import { Skeleton } from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import { AuthLayout } from "@/layouts/AuthLayout";
import { DashboardLayout } from "@/layouts/DashboardLayout";
import { PublicLayout } from "@/layouts/PublicLayout";
import { ForgotPasswordPage } from "@/pages/ForgotPasswordPage";
import { LandingPage } from "@/pages/LandingPage";
import { LoginPage } from "@/pages/LoginPage";
import { RegisterPage } from "@/pages/RegisterPage";
import { ResetPasswordPage } from "@/pages/ResetPasswordPage";
import {
  ForbiddenPage,
  LegalDraftPage,
  NotFoundPage,
  ServiceUnavailablePage,
  SessionExpiredPage,
} from "@/pages/SystemPages";
import { VerifyEmailPage } from "@/pages/VerifyEmailPage";

const ProfileSettingsView = lazy(() =>
  import("@/features/profile/ProfileSettingsView").then((m) => ({
    default: m.ProfileSettingsView,
  }))
);

// Route-level lazy loading for role dashboards (Section 21)
const PassengerHomePage = lazy(() =>
  import("@/pages/passenger/PassengerPages").then((m) => ({
    default: m.PassengerHomePage,
  }))
);
const PassengerStationsPage = lazy(() =>
  import("@/pages/passenger/PassengerPages").then((m) => ({
    default: m.PassengerStationsPage,
  }))
);
const PassengerFuturePage = lazy(() =>
  import("@/pages/passenger/PassengerPages").then((m) => ({
    default: m.PassengerFuturePage,
  }))
);
const PassengerPoolingPage = lazy(() =>
  import("@/pages/passenger/PassengerPoolingPage").then((m) => ({
    default: m.PassengerPoolingPage,
  }))
);
const PassengerCommutesPage = lazy(() =>
  import("@/pages/passenger/PassengerCommutesPage").then((m) => ({
    default: m.PassengerCommutesPage,
  }))
);
const PassengerNotificationsPage = lazy(() =>
  import("@/pages/passenger/PassengerNotificationsPage").then((m) => ({
    default: m.PassengerNotificationsPage,
  }))
);

const DriverHomePage = lazy(() =>
  import("@/pages/driver/DriverPages").then((m) => ({ default: m.DriverHomePage }))
);
const DriverProfilePage = lazy(() =>
  import("@/pages/driver/DriverPages").then((m) => ({
    default: m.DriverProfilePage,
  }))
);
const DriverVehiclesPage = lazy(() =>
  import("@/pages/driver/DriverPages").then((m) => ({
    default: m.DriverVehiclesPage,
  }))
);
const DriverVerificationPage = lazy(() =>
  import("@/pages/driver/DriverPages").then((m) => ({
    default: m.DriverVerificationPage,
  }))
);
const DriverPreviewPage = lazy(() =>
  import("@/pages/driver/DriverPages").then((m) => ({
    default: m.DriverPreviewPage,
  }))
);
const DriverPositioningPage = lazy(() =>
  import("@/pages/driver/DriverPositioningPage").then((m) => ({
    default: m.DriverPositioningPage,
  }))
);
const DriverAnalyticsPage = lazy(() =>
  import("@/pages/driver/DriverAnalyticsPage").then((m) => ({
    default: m.DriverAnalyticsPage,
  }))
);
const OperatorAnalyticsPage = lazy(() =>
  import("@/pages/operator/OperatorAnalyticsPage").then((m) => ({
    default: m.OperatorAnalyticsPage,
  }))
);

const OperatorHomePage = lazy(() =>
  import("@/pages/operator/OperatorPages").then((m) => ({
    default: m.OperatorHomePage,
  }))
);
const OperatorOrganizationsPage = lazy(() =>
  import("@/pages/operator/OperatorPages").then((m) => ({
    default: m.OperatorOrganizationsPage,
  }))
);
const OperatorMembersPage = lazy(() =>
  import("@/pages/operator/OperatorPages").then((m) => ({
    default: m.OperatorMembersPage,
  }))
);
const OperatorVerificationPage = lazy(() =>
  import("@/pages/operator/OperatorPages").then((m) => ({
    default: m.OperatorVerificationPage,
  }))
);
const OperatorPreviewPage = lazy(() =>
  import("@/pages/operator/OperatorPages").then((m) => ({
    default: m.OperatorPreviewPage,
  }))
);

const AdminOverviewPage = lazy(() =>
  import("@/pages/admin/AdminPages").then((m) => ({
    default: m.AdminOverviewPage,
  }))
);
const AdminMetroPage = lazy(() =>
  import("@/pages/admin/AdminMetroPage").then((m) => ({
    default: m.AdminMetroPage,
  }))
);
const AdminForecastPage = lazy(() =>
  import("@/pages/admin/AdminForecastPage").then((m) => ({
    default: m.AdminForecastPage,
  }))
);
const AdminPositioningPage = lazy(() =>
  import("@/pages/admin/AdminPositioningPage").then((m) => ({
    default: m.AdminPositioningPage,
  }))
);
const AdminPoolingPage = lazy(() =>
  import("@/pages/admin/AdminPoolingPage").then((m) => ({
    default: m.AdminPoolingPage,
  }))
);
const AdminRidesPage = lazy(() =>
  import("@/pages/admin/AdminRidesPage").then((m) => ({
    default: m.AdminRidesPage,
  }))
);
const AdminCommutesPage = lazy(() =>
  import("@/pages/admin/AdminCommutesPage").then((m) => ({
    default: m.AdminCommutesPage,
  }))
);
const AdminDisruptionsPage = lazy(() =>
  import("@/pages/admin/AdminDisruptionsPage").then((m) => ({
    default: m.AdminDisruptionsPage,
  }))
);
const AdminAnalyticsPage = lazy(() =>
  import("@/pages/admin/AdminAnalyticsPage").then((m) => ({
    default: m.AdminAnalyticsPage,
  }))
);
const AdminUsersPage = lazy(() =>
  import("@/pages/admin/AdminPages").then((m) => ({ default: m.AdminUsersPage }))
);
const AdminVerificationQueuePage = lazy(() =>
  import("@/pages/admin/AdminPages").then((m) => ({
    default: m.AdminVerificationQueuePage,
  }))
);
const AdminAuditLogsPage = lazy(() =>
  import("@/pages/admin/AdminPages").then((m) => ({
    default: m.AdminAuditLogsPage,
  }))
);
const AdminPlanningPage = lazy(() =>
  import("@/pages/admin/AdminPages").then((m) => ({
    default: m.AdminPlanningPage,
  }))
);

function RoleRedirectAlias() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={roleHomePath(user.role)} replace />;
}

function LazyFallback() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-48 w-full" />
    </div>
  );
}

export function AppRouter() {
  return (
    <BrowserRouter
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <Suspense fallback={<LazyFallback />}>
        <Routes>
          {/* Public Website */}
          <Route element={<PublicLayout />}>
            <Route path="/" element={<LandingPage />} />
            <Route path="/privacy" element={<LegalDraftPage mode="privacy" />} />
            <Route path="/terms" element={<LegalDraftPage mode="terms" />} />
            <Route path="/forbidden" element={<ForbiddenPage />} />
            <Route path="/session-expired" element={<SessionExpiredPage />} />
            <Route path="/service-unavailable" element={<ServiceUnavailablePage />} />
          </Route>

          {/* Authentication Routes */}
          <Route element={<AuthLayout />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />
          </Route>

          {/* Backwards-compatible /account alias */}
          <Route
            path="/account"
            element={
              <ProtectedRoute>
                <RoleRedirectAlias />
              </ProtectedRoute>
            }
          />

          {/* Passenger Role Workspace */}
          <Route
            path="/passenger"
            element={
              <ProtectedRoute allowedRoles={["passenger"]}>
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<PassengerHomePage />} />
              <Route path="safety" element={<SafetyCenter />} />
            <Route path="stations" element={<PassengerStationsPage />} />
            <Route path="rides" element={<PassengerPoolingPage />} />
            <Route path="commutes" element={<PassengerCommutesPage />} />
            <Route
              path="notifications"
              element={<PassengerNotificationsPage />}
            />
            <Route path="support" element={<PassengerFuturePage section="support" />} />
            <Route path="profile" element={<ProfileSettingsView />} />
          </Route>

          {/* Driver Role Workspace */}
          <Route
            path="/driver"
            element={
              <ProtectedRoute allowedRoles={["driver"]}>
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<DriverHomePage />} />
              <Route path="safety" element={<SafetyCenter />} />
            <Route path="profile" element={<DriverProfilePage />} />
            <Route path="vehicles" element={<DriverVehiclesPage />} />
            <Route path="verification" element={<DriverVerificationPage />} />
            <Route path="demand" element={<DriverPreviewPage section="demand" />} />
            <Route
              path="positioning"
              element={<DriverPositioningPage />}
            />
            <Route path="rides" element={<DriverPositioningPage />} />
            <Route path="earnings" element={<DriverAnalyticsPage />} />
            <Route path="settings" element={<ProfileSettingsView />} />
          </Route>

          {/* Mobility Operator Role Workspace */}
          <Route
            path="/operator"
            element={
              <ProtectedRoute allowedRoles={["operator"]}>
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<OperatorHomePage />} />
              <Route path="safety" element={<SafetyCenter />} />
            <Route path="organizations" element={<OperatorOrganizationsPage />} />
            <Route path="members" element={<OperatorMembersPage />} />
            <Route path="verification" element={<OperatorVerificationPage />} />
            <Route path="fleet" element={<OperatorPreviewPage section="fleet" />} />
            <Route
              path="analytics"
              element={<OperatorAnalyticsPage />}
            />
            <Route path="settings" element={<ProfileSettingsView />} />
          </Route>

          {/* Administrator Role Workspace */}
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={["admin"]}>
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<AdminOverviewPage />} />
              <Route path="safety" element={<SafetyCenter />} />
            <Route path="metro" element={<AdminMetroPage />} />
            <Route path="forecast" element={<AdminForecastPage />} />
            <Route path="positioning" element={<AdminPositioningPage />} />
            <Route path="pooling" element={<AdminPoolingPage />} />
            <Route path="rides" element={<AdminRidesPage />} />
            <Route path="commutes" element={<AdminCommutesPage />} />
            <Route path="disruptions" element={<AdminDisruptionsPage />} />
            <Route path="analytics" element={<AdminAnalyticsPage />} />
            <Route path="users" element={<AdminUsersPage />} />
            <Route
              path="drivers"
              element={<AdminVerificationQueuePage queueType="drivers" />}
            />
            <Route
              path="vehicles"
              element={<AdminVerificationQueuePage queueType="vehicles" />}
            />
            <Route
              path="operators"
              element={<AdminVerificationQueuePage queueType="operators" />}
            />
            <Route path="audit-logs" element={<AdminAuditLogsPage />} />
            <Route path="planning" element={<AdminPlanningPage />} />
            <Route path="settings" element={<ProfileSettingsView />} />
          </Route>

          <Route element={<PublicLayout />}>
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

const SafetyCenter = lazy(()=>import('@/pages/SafetyCenter'));
