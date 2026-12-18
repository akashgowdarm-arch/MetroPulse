import { NetworkPlanner } from "@/features/network/NetworkPlanner";
import { GoogleLogin } from "@/components/GoogleLogin";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { LockKeyhole, LogIn } from "lucide-react";
import { useForm } from "react-hook-form";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { z } from "zod";
import { roleHomePath } from "@/components/ProtectedRoute";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input, PasswordInput } from "@/components/ui/Input";
import { useAuth } from "@/context/AuthContext";
import type { ApiClientError } from "@/services/apiClient";
import { loginAccount } from "@/services/authService";
import { isSafeInternalPath } from "@/utils/format";

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(1, "Password is required."),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export function LoginPage() {
  const { applySession, sessionNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const rawFrom = (location.state as { from?: string } | null)?.from;

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  const mutation = useMutation({
    mutationFn: loginAccount,
    onSuccess: (session) => {
      applySession(session);
      const home = roleHomePath(session.user.role);
      const rolePrefix = `/${session.user.role}`;
      const matchesRole =
        rawFrom &&
        (rawFrom === rolePrefix ||
          rawFrom.startsWith(`${rolePrefix}/`) ||
          (!rawFrom.startsWith("/passenger") &&
            !rawFrom.startsWith("/driver") &&
            !rawFrom.startsWith("/operator") &&
            !rawFrom.startsWith("/admin")));
      const target =
        isSafeInternalPath(rawFrom) && matchesRole ? rawFrom : home;
      navigate(target, { replace: true });
    },
  });

  const onSubmit = (values: LoginFormValues) => {
    mutation.mutate(values);
  };

  if (new URLSearchParams(location.search).get("guest") === "1") return <GuestCorridor />;

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-8">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <LockKeyhole className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">Sign in to MetroPulse</h1>
          <p className="text-xs text-muted">
            Sign in to manage your journeys and bookings.
          </p>
        </div>
      </div>

      {sessionNotice && (
        <Alert variant="warning" className="mb-4">
          {sessionNotice}
        </Alert>
      )}

      {mutation.isError && (
        <Alert variant="error" title="Sign in failed" className="mb-4">
          {(mutation.error as ApiClientError).message}
        </Alert>
      )}


      <GoogleLogin />
      <p className="mb-3 text-xs text-muted">Use your saved login or enter your MetroPulse password.</p>
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <div>
          <label htmlFor="login-email" className="block text-xs font-medium">
            Email address
          </label>
          <Input
            id="login-email"
            type="email"
            autoComplete="username"
            {...register("email")}
            className="mt-1.5"
            placeholder="commuter@example.com"
          />
          {errors.email && (
            <p className="mt-1 text-xs text-error">{errors.email.message}</p>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="login-password" className="block text-xs font-medium">
              Password
            </label>
            <Link
              to="/forgot-password"
              className="text-[11px] font-medium text-primary hover:underline"
            >
              Forgot password?
            </Link>
          </div>
          <PasswordInput
            id="login-password"
            autoComplete="current-password"
            {...register("password")}
            className="mt-1.5"
          />
          {errors.password && (
            <p className="mt-1 text-xs text-error">{errors.password.message}</p>
          )}
        </div>

        <Button type="submit" className="w-full" disabled={mutation.isPending}>
          <LogIn className="h-4 w-4" />
          {mutation.isPending ? "Signing in..." : "Sign In"}
        </Button>
      </form>
      <Link to="/login?guest=1" className="mt-4 block rounded-xl bg-primary/5 py-3 text-center text-sm font-semibold text-primary hover:bg-primary/10">
        Continue as guest
        <span className="mt-1 block text-xs font-normal text-muted">Explore stations and pickup points without signing in</span>
      </Link>

      <div className="mt-5 space-y-2 text-center text-xs text-muted">
        <p>
          New to MetroPulse?{" "}
          <Link to="/register" className="font-medium text-primary hover:underline">
            Create an account
          </Link>
        </p>
        <p>
          Need to verify your email?{" "}
          <Link to="/verify-email" className="font-medium text-secondary hover:underline">
            Email verification
          </Link>
        </p>
      </div>
    </div>
  );
}

function GuestCorridor() {
  return <div className="space-y-4">
    <h1 className="mp-line">Guest · Bengaluru</h1>
    <NetworkPlanner guest/>
    <Link to="/login" className="block rounded-xl bg-primary py-3 text-center font-semibold text-primary-foreground">Sign in for simulated bookings</Link>
  </div>;
}
