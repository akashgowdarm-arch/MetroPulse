import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, ShieldCheck, Trash2, UserCheck } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router-dom";
import { z } from "zod";
import { Alert } from "@/components/ui/Alert";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input, PasswordInput, Select } from "@/components/ui/Input";
import { ConfirmDialog } from "@/components/ui/Modal";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/StateViews";
import { useAuth } from "@/context/AuthContext";
import { getTranslator } from "@/i18n/translations";
import { setAccessToken, setCsrfToken, type ApiClientError } from "@/services/apiClient";
import * as authService from "@/services/authService";
import { formatIstDateTime } from "@/utils/format";

const profileSchema = z.object({
  fullName: z.string().trim().min(2, "Name must be at least 2 characters."),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[1-9]\d{7,14}$/, "Use E.164 format, e.g. +919876543210")
    .optional()
    .or(z.literal("")),
  preferredLanguage: z.enum(["en", "kn"]),
});

const passwordSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required."),
  newPassword: z
    .string()
    .min(10, "New password must be at least 10 characters.")
    .max(128, "Password cannot exceed 128 characters."),
});

export function ProfileSettingsView() {
  const { user, setUser, logoutAll } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [confirmLogoutAll, setConfirmLogoutAll] = useState(false);

  const profileForm = useForm<z.infer<typeof profileSchema>>({
    resolver: zodResolver(profileSchema),
    values: {
      fullName: user?.fullName ?? "",
      phone: user?.phone ?? "",
      preferredLanguage: user?.preferredLanguage ?? "en",
    },
  });

  const passwordForm = useForm<z.infer<typeof passwordSchema>>({
    resolver: zodResolver(passwordSchema),
  });

  const sessionsQuery = useQuery({
    queryKey: ["auth-sessions", user?.id],
    queryFn: authService.fetchMySessions,
    enabled: Boolean(user),
  });

  const profileMutation = useMutation({
    mutationFn: authService.updateMyProfile,
    onSuccess: (updated) => {
      setUser(updated);
      void queryClient.invalidateQueries({ queryKey: ["auth-me", user?.id] });
    },
  });

  const passwordMutation = useMutation({
    mutationFn: authService.changePassword,
    onSuccess: (res) => {
      setAccessToken(res.accessToken);
      setCsrfToken(res.csrfToken);
      passwordForm.reset();
      void queryClient.invalidateQueries({ queryKey: ["auth-sessions", user?.id] });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: authService.revokeSessionById,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["auth-sessions", user?.id] });
    },
  });

  if (!user) return null;
  const t = getTranslator(user.preferredLanguage);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold">{t.profileTitle}</h1>
          <p className="text-xs text-muted">
            Manage permitted personal details, language scaffold (`en`/`kn`), password, and refresh sessions.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={user.emailVerified ? "success" : "warning"}>
            {user.emailVerified ? "Email Verified" : "Email Unverified"}
          </Badge>
          {!user.emailVerified && (
            <Button asChild variant="outline" size="sm">
              <Link to="/verify-email">Verify Email</Link>
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Profile Form */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-primary" />
              <CardTitle>Personal Information</CardTitle>
            </div>
            <p className="text-xs text-muted">
              Role ({user.role}) and approval status ({user.status}) are server-controlled and read-only.
            </p>
          </CardHeader>

          {profileMutation.isError && (
            <Alert variant="error" className="mb-4">
              {(profileMutation.error as ApiClientError).message}
            </Alert>
          )}
          {profileMutation.isSuccess && (
            <Alert variant="success" className="mb-4">
              Profile preferences saved.
            </Alert>
          )}

          <form
            onSubmit={profileForm.handleSubmit((values) =>
              profileMutation.mutate({
                fullName: values.fullName,
                phone: values.phone ? values.phone : null,
                preferredLanguage: values.preferredLanguage,
              })
            )}
            className="space-y-4"
            noValidate
          >
            <div>
              <label htmlFor="prof-email" className="block text-xs font-medium">
                Email (read-only)
              </label>
              <Input
                id="prof-email"
                value={user.email}
                disabled
                className="mt-1.5"
              />
            </div>

            <div>
              <label htmlFor="prof-name" className="block text-xs font-medium">
                Full name
              </label>
              <Input
                id="prof-name"
                {...profileForm.register("fullName")}
                className="mt-1.5"
              />
              {profileForm.formState.errors.fullName && (
                <p className="mt-1 text-xs text-error">
                  {profileForm.formState.errors.fullName.message}
                </p>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="prof-phone" className="block text-xs font-medium">
                  Phone
                </label>
                <Input
                  id="prof-phone"
                  {...profileForm.register("phone")}
                  className="mt-1.5"
                  placeholder="+919876543210"
                />
                {profileForm.formState.errors.phone && (
                  <p className="mt-1 text-xs text-error">
                    {profileForm.formState.errors.phone.message}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="prof-lang" className="block text-xs font-medium">
                  {t.languageLabel}
                </label>
                <Select
                  id="prof-lang"
                  {...profileForm.register("preferredLanguage")}
                  className="mt-1.5"
                >
                  <option value="en">English (en)</option>
                  <option value="kn">ಕನ್ನಡ (kn — Scaffold)</option>
                </Select>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 text-[11px] text-muted">
              <span>Last login (IST): {formatIstDateTime(user.lastLoginAtUtc)}</span>
              <Button
                type="submit"
                size="sm"
                disabled={profileMutation.isPending}
              >
                {profileMutation.isPending ? "Saving..." : t.saveChanges}
              </Button>
            </div>
          </form>
        </Card>

        {/* Password Change */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-secondary" />
              <CardTitle>Change Password</CardTitle>
            </div>
            <p className="text-xs text-muted">
              Updating your password revokes all other active sessions.
            </p>
          </CardHeader>

          {passwordMutation.isError && (
            <Alert variant="error" className="mb-4">
              {(passwordMutation.error as ApiClientError).message}
            </Alert>
          )}
          {passwordMutation.isSuccess && (
            <Alert variant="success" className="mb-4">
              {passwordMutation.data.message}
            </Alert>
          )}

          <form
            onSubmit={passwordForm.handleSubmit((values) =>
              passwordMutation.mutate(values)
            )}
            className="space-y-4"
            noValidate
          >
            <div>
              <label htmlFor="chg-current" className="block text-xs font-medium">
                Current password
              </label>
              <PasswordInput
                id="chg-current"
                autoComplete="current-password"
                {...passwordForm.register("currentPassword")}
                className="mt-1.5"
              />
              {passwordForm.formState.errors.currentPassword && (
                <p className="mt-1 text-xs text-error">
                  {passwordForm.formState.errors.currentPassword.message}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="chg-new" className="block text-xs font-medium">
                New password
              </label>
              <PasswordInput
                id="chg-new"
                autoComplete="new-password"
                {...passwordForm.register("newPassword")}
                className="mt-1.5"
              />
              {passwordForm.formState.errors.newPassword && (
                <p className="mt-1 text-xs text-error">
                  {passwordForm.formState.errors.newPassword.message}
                </p>
              )}
            </div>
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={passwordMutation.isPending}
            >
              {passwordMutation.isPending ? "Updating..." : "Update Password"}
            </Button>
          </form>
        </Card>
      </div>

      {/* Active Sessions */}
      <Card>
        <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-success" />
            <div>
              <CardTitle>{t.sessionsTitle}</CardTitle>
              <p className="text-xs text-muted">
                Active refresh sessions (timestamps shown in Asia/Kolkata).
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setConfirmLogoutAll(true)}
          >
            Revoke All Devices
          </Button>
        </div>

        {sessionsQuery.isLoading ? (
          <div className="space-y-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : sessionsQuery.isError ? (
          <ErrorState
            message={(sessionsQuery.error as ApiClientError).message}
            onRetry={() => void sessionsQuery.refetch()}
          />
        ) : !sessionsQuery.data || sessionsQuery.data.length === 0 ? (
          <EmptyState
            title="No active refresh sessions"
            description="Sign in again if your refresh cookie was cleared."
          />
        ) : (
          <div className="space-y-2">
            {sessionsQuery.data.map((session, idx) => (
              <div
                key={session.id}
                className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-background p-3.5 sm:flex-row sm:items-center"
              >
                <div className="space-y-0.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold">
                      Family {session.tokenFamilyId.slice(0, 8)}…
                    </span>
                    {idx === 0 && (
                      <Badge variant="primary">Most Recent Session</Badge>
                    )}
                  </div>
                  <p className="text-[11px] text-muted">
                    IP: {session.deviceMetadata.ipMasked ?? "masked"} · Created{" "}
                    {formatIstDateTime(session.createdAt)} · Expires{" "}
                    {formatIstDateTime(session.expiresAt)}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => revokeMutation.mutate(session.id)}
                  disabled={revokeMutation.isPending}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Revoke
                </Button>
              </div>
            ))}
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={confirmLogoutAll}
        onClose={() => setConfirmLogoutAll(false)}
        onConfirm={async () => {
          setConfirmLogoutAll(false);
          await logoutAll();
          navigate("/login", { replace: true });
        }}
        title="Revoke all active sessions?"
        description="This immediately invalidates all refresh and access tokens across every device and signs you out."
        confirmLabel="Revoke All"
      />
    </div>
  );
}
