import { GoogleLogin } from "@/components/GoogleLogin";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { UserPlus } from "lucide-react";
import { useForm } from "react-hook-form";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { roleHomePath } from "@/components/ProtectedRoute";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input, PasswordInput, Select } from "@/components/ui/Input";
import { useAuth } from "@/context/AuthContext";
import type { ApiClientError } from "@/services/apiClient";
import { registerAccount } from "@/services/authService";

const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, "Full name must be at least 2 characters."),
    email: z.string().trim().email("Enter a valid email address."),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[1-9]\d{7,14}$/, "Use E.164 format, e.g. +919876543210")
      .optional()
      .or(z.literal("")),
    password: z
      .string()
      .min(10, "Password must be at least 10 characters.")
      .max(128, "Password must not exceed 128 characters.")
      .refine((val) => {
        const isLongPassphrase = val.length >= 16 && /\s/.test(val.trim());
        const hasComplexity =
          /[A-Z]/.test(val) &&
          /[a-z]/.test(val) &&
          /\d/.test(val) &&
          /[^A-Za-z0-9\s]/.test(val);
        return isLongPassphrase || hasComplexity;
      }, "Include uppercase, lowercase, number, and symbol (or a >=16-character passphrase)."),
    role: z.enum(["passenger", "driver", "operator"]),
    preferredLanguage: z.enum(["en", "kn"]),
    driverCategory: z.enum(["auto_rickshaw", "shared_shuttle", "cab"]).optional(),
    organizationName: z.string().trim().optional(),
    operatorCategory: z
      .enum([
        "shuttle_fleet",
        "auto_collective",
        "corporate_commute",
        "educational_campus",
      ])
      .optional(),
  })
  .refine(
    (data) =>
      data.role !== "operator" ||
      Boolean(data.organizationName && data.organizationName.length >= 2),
    {
      message: "Organization name is required for mobility operators.",
      path: ["organizationName"],
    }
  );

type RegisterFormValues = z.infer<typeof registerSchema>;

export function RegisterPage() {
  const { applySession } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryRole = searchParams.get("role");
  const initialRole =
    queryRole === "driver" || queryRole === "operator" ? queryRole : "passenger";

  const {
    register,
    watch,
    handleSubmit,
    formState: { errors },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      role: initialRole,
      preferredLanguage: "en",
      driverCategory: "auto_rickshaw",
      operatorCategory: "shuttle_fleet",
    },
  });

  const selectedRole = watch("role");

  const mutation = useMutation({
    mutationFn: registerAccount,
    onSuccess: (session) => {
      applySession(session);
      navigate(roleHomePath(session.user.role), { replace: true });
    },
  });

  const onSubmit = (values: RegisterFormValues) => {
    mutation.mutate({
      fullName: values.fullName,
      email: values.email,
      phone: values.phone ? values.phone : undefined,
      password: values.password,
      role: values.role,
      preferredLanguage: values.preferredLanguage,
      driverCategory:
        values.role === "driver" ? values.driverCategory : undefined,
      organizationName:
        values.role === "operator" ? values.organizationName : undefined,
      operatorCategory:
        values.role === "operator" ? values.operatorCategory : undefined,
    });
  };

  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-border bg-surface p-6 sm:p-8">
      <div className="mb-6 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-secondary/15 text-secondary">
          <UserPlus className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold">Create MetroPulse Account</h1>
          <p className="text-xs text-muted">
            Drivers and mobility operators start in pending verification status.
          </p>
        </div>
      </div>

      {mutation.isError && (
        <Alert variant="error" title="Registration failed" className="mb-4">
          {(mutation.error as ApiClientError).message}
        </Alert>
      )}

      {selectedRole === "passenger" && <GoogleLogin />}
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        <div>
          <label htmlFor="reg-name" className="block text-xs font-medium">
            Full name
          </label>
          <Input
            id="reg-name"
            type="text"
            autoComplete="name"
            {...register("fullName")}
            className="mt-1.5"
            placeholder="Aarav Rao"
          />
          {errors.fullName && (
            <p className="mt-1 text-xs text-error">{errors.fullName.message}</p>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="reg-email" className="block text-xs font-medium">
              Email address
            </label>
            <Input
              id="reg-email"
              type="email"
              autoComplete="email"
              {...register("email")}
              className="mt-1.5"
              placeholder="commuter@example.com"
            />
            {errors.email && (
              <p className="mt-1 text-xs text-error">{errors.email.message}</p>
            )}
          </div>

          <div>
            <label htmlFor="reg-phone" className="block text-xs font-medium">
              Phone (optional)
            </label>
            <Input
              id="reg-phone"
              type="tel"
              autoComplete="tel"
              {...register("phone")}
              className="mt-1.5"
              placeholder="+919876543210"
            />
            {errors.phone && (
              <p className="mt-1 text-xs text-error">{errors.phone.message}</p>
            )}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="reg-role" className="block text-xs font-medium">
              Account role
            </label>
            <Select id="reg-role" {...register("role")} className="mt-1.5">
              <option value="passenger">Passenger</option>
              <option value="driver">Driver</option>
              <option value="operator">Mobility Operator</option>
            </Select>
          </div>

          <div>
            <label htmlFor="reg-lang" className="block text-xs font-medium">
              Preferred language
            </label>
            <Select
              id="reg-lang"
              {...register("preferredLanguage")}
              className="mt-1.5"
            >
              <option value="en">English (en)</option>
              <option value="kn">ಕನ್ನಡ (kn)</option>
            </Select>
          </div>
        </div>

        {selectedRole === "driver" && (
          <div>
            <label htmlFor="reg-drv-cat" className="block text-xs font-medium">
              Driver category
            </label>
            <Select
              id="reg-drv-cat"
              {...register("driverCategory")}
              className="mt-1.5"
            >
              <option value="auto_rickshaw">Independent Auto-Rickshaw</option>
              <option value="shared_shuttle">Shared Shuttle Driver</option>
              <option value="cab">Last-Mile Cab</option>
            </Select>
          </div>
        )}

        {selectedRole === "operator" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="reg-org" className="block text-xs font-medium">
                Organization name
              </label>
              <Input
                id="reg-org"
                type="text"
                {...register("organizationName")}
                className="mt-1.5"
                placeholder="Whitefield Feeder Collective"
              />
              {errors.organizationName && (
                <p className="mt-1 text-xs text-error">
                  {errors.organizationName.message}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="reg-op-cat" className="block text-xs font-medium">
                Operator category
              </label>
              <Select
                id="reg-op-cat"
                {...register("operatorCategory")}
                className="mt-1.5"
              >
                <option value="shuttle_fleet">Shuttle Fleet</option>
                <option value="auto_collective">Auto Collective</option>
                <option value="corporate_commute">Corporate Commute</option>
                <option value="educational_campus">Educational Campus</option>
              </Select>
            </div>
          </div>
        )}

        <div>
          <label htmlFor="reg-password" className="block text-xs font-medium">
            Password
          </label>
          <PasswordInput
            id="reg-password"
            autoComplete="new-password"
            {...register("password")}
            className="mt-1.5"
          />
          <p className="mt-1 text-[11px] text-muted">
            Minimum 10 characters with uppercase, lowercase, number, and symbol (or 16+ char passphrase).
          </p>
          {errors.password && (
            <p className="mt-1 text-xs text-error">{errors.password.message}</p>
          )}
        </div>

        <Button type="submit" className="w-full" disabled={mutation.isPending}>
          <UserPlus className="h-4 w-4" />
          {mutation.isPending ? "Creating account..." : "Create Account"}
        </Button>
      </form>

      <p className="mt-5 text-center text-xs text-muted">
        Already registered?{" "}
        <Link to="/login" className="font-medium text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
