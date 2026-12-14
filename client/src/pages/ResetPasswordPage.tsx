import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useForm } from "react-hook-form";
import { Link, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input, PasswordInput } from "@/components/ui/Input";
import type { ApiClientError } from "@/services/apiClient";
import { resetPassword } from "@/services/authService";

const schema = z.object({
  token: z.string().trim().min(32, "Enter a valid reset token."),
  newPassword: z
    .string()
    .min(10, "Password must be at least 10 characters.")
    .max(128, "Password must not exceed 128 characters."),
});

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      token: searchParams.get("token") ?? "",
    },
  });

  const mutation = useMutation({
    mutationFn: resetPassword,
  });

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-border bg-surface p-6 sm:p-8">
      <div className="mb-5 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-secondary/15 text-secondary">
          <KeyRound className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold">Reset Password</h1>
          <p className="text-xs text-muted">
            Completing reset revokes all prior active sessions.
          </p>
        </div>
      </div>

      {mutation.isError && (
        <Alert variant="error" className="mb-4">
          {(mutation.error as ApiClientError).message}
        </Alert>
      )}

      {mutation.isSuccess ? (
        <div className="space-y-4">
          <Alert variant="success" title="Password reset complete">
            {mutation.data.message}
          </Alert>
          <Button asChild className="w-full">
            <Link to="/login">Proceed to Sign In</Link>
          </Button>
        </div>
      ) : (
        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="space-y-4"
          noValidate
        >
          <div>
            <label htmlFor="reset-token" className="block text-xs font-medium">
              Reset token
            </label>
            <Input
              id="reset-token"
              type="text"
              autoComplete="one-time-code"
              {...register("token")}
              className="mt-1.5 font-mono text-xs"
            />
            {errors.token && (
              <p className="mt-1 text-xs text-error">{errors.token.message}</p>
            )}
          </div>
          <div>
            <label htmlFor="reset-password" className="block text-xs font-medium">
              New password
            </label>
            <PasswordInput
              id="reset-password"
              autoComplete="new-password"
              {...register("newPassword")}
              className="mt-1.5"
            />
            {errors.newPassword && (
              <p className="mt-1 text-xs text-error">
                {errors.newPassword.message}
              </p>
            )}
          </div>
          <Button type="submit" className="w-full" disabled={mutation.isPending}>
            {mutation.isPending ? "Resetting..." : "Confirm Password Reset"}
          </Button>
        </form>
      )}
    </div>
  );
}
