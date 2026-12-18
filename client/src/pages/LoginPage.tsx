import { useState } from "react";
import { SYNTHETIC_CORRIDOR_STATIONS as stations } from "@/features/previews/syntheticFixtures";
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
    <div className="mx-auto max-w-md rounded-2xl border border-border bg-surface p-6 sm:p-8">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <LockKeyhole className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold">Sign in to MetroPulse</h1>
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

      <Link to="/login?guest=1" className="mb-4 block rounded-xl border border-primary py-3 text-center text-sm font-semibold text-primary hover:bg-primary/10">
        Continue as guest
        <span className="mt-1 block text-xs font-normal text-muted">Explore stations and pickup points without signing in</span>
      </Link>
      <GoogleLogin />
      <p className="mb-3 text-xs text-muted">Already registered with email? Select a saved login in the email field or enter your MetroPulse password.</p>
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
  const [index, setIndex] = useState(0);
  const station = stations[index];
  return <section className="mx-auto max-w-lg space-y-5 rounded-2xl border border-border bg-surface p-6">
    <div>
      <p className="text-xs font-bold uppercase tracking-widest text-primary">Guest · Purple Line</p>
      <h1 className="mt-2 text-2xl font-bold">Explore the corridor</h1>
      <p className="mt-2 text-sm text-muted">Sample stations and pickup points for the pilot. Check station signs before travelling.</p>
    </div>
    <label className="block text-sm font-medium">Choose a station
      <select className="mt-2 block w-full rounded-xl border border-border bg-background p-3"
        value={index} onChange={e => setIndex(Number(e.target.value))}>
        {stations.map((s,i) => <option key={s.stationId} value={i}>{s.name}</option>)}
      </select>
    </label>
    <div aria-live="polite" className="space-y-3 rounded-xl bg-primary/10 p-4">
      <h2 className="font-semibold">{station.name} pickup points</h2>
      <ul className="space-y-2 text-sm">{station.pickupZones.map(zone => <li key={zone}>{zone}</li>)}</ul>
      <p className="text-xs text-muted">Nearby · {station.nearbyHubs.join(" · ")}</p>
    </div>
    <div className="flex items-center justify-between text-sm">
      <button disabled={!index} className="p-2 disabled:opacity-40" onClick={() => setIndex(index-1)}>← Previous</button>
      <span>{index+1} of {stations.length}</span>
      <button disabled={index===stations.length-1} className="p-2 disabled:opacity-40" onClick={() => setIndex(index+1)}>Next →</button>
    </div>
    <Link to="/login" className="block rounded-xl bg-primary py-3 text-center font-semibold text-white">Sign in for simulated bookings</Link>
  </section>;
}
