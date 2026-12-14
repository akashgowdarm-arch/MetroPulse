import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { MailQuestion } from "lucide-react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { z } from "zod";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import type { ApiClientError } from "@/services/apiClient";
import { forgotPassword } from "@/services/authService";

const schema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
});

export function ForgotPasswordPage() {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
  });

  const mutation = useMutation({
    mutationFn: forgotPassword,
  });

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-border bg-surface p-6 sm:p-8">
      <div className="mb-5 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <MailQuestion className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold">Password Recovery</h1>
          <p className="text-xs text-muted">
            Request a one-time password reset token.
          </p>
        </div>
      </div>

      <Alert variant="warning" title="Email delivery notice" className="mb-4">
        External email delivery is currently disabled in this development environment. Reset tokens are never shown in the browser.
      </Alert>

      {mutation.isError && (
        <Alert variant="error" className="mb-4">
          {(mutation.error as ApiClientError).message}
        </Alert>
      )}

      {mutation.isSuccess ? (
        <Alert variant="success" title="Request processed" className="mb-4">
          {mutation.data.message}
        </Alert>
      ) : (
        <form
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="space-y-4"
          noValidate
        >
          <div>
            <label htmlFor="forgot-email" className="block text-xs font-medium">
              Email address
            </label>
            <Input
              id="forgot-email"
              type="email"
              autoComplete="email"
              {...register("email")}
              className="mt-1.5"
            />
            {errors.email && (
              <p className="mt-1 text-xs text-error">{errors.email.message}</p>
            )}
          </div>
          <Button type="submit" className="w-full" disabled={mutation.isPending}>
            {mutation.isPending ? "Submitting..." : "Request Password Reset"}
          </Button>
        </form>
      )}

      <div className="mt-5 flex justify-between text-xs text-muted">
        <Link to="/login" className="hover:text-foreground hover:underline">
          Back to Sign In
        </Link>
        <Link to="/reset-password" className="text-primary hover:underline">
          Have a reset token?
        </Link>
      </div>
    </div>
  );
}
