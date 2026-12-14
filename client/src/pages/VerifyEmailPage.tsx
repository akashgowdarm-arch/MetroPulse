import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { MailCheck } from "lucide-react";
import { useForm } from "react-hook-form";
import { Link, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { Alert } from "@/components/ui/Alert";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import type { ApiClientError } from "@/services/apiClient";
import { resendVerification, verifyEmail } from "@/services/authService";

const verifySchema = z.object({
  token: z.string().trim().min(32, "Enter a valid verification token."),
});

const resendSchema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
});

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();

  const verifyForm = useForm<z.infer<typeof verifySchema>>({
    resolver: zodResolver(verifySchema),
    defaultValues: { token: searchParams.get("token") ?? "" },
  });

  const resendForm = useForm<z.infer<typeof resendSchema>>({
    resolver: zodResolver(resendSchema),
  });

  const verifyMutation = useMutation({ mutationFn: verifyEmail });
  const resendMutation = useMutation({ mutationFn: resendVerification });

  return (
    <div className="mx-auto max-w-md space-y-6 rounded-2xl border border-border bg-surface p-6 sm:p-8">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <MailCheck className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold">Email Verification</h1>
          <p className="text-xs text-muted">
            Verify your account email with a single-use token.
          </p>
        </div>
      </div>

      <Alert variant="warning" title="Email delivery status">
        External mail delivery is not configured (`EMAIL_PROVIDER=disabled`), so emails remain unverified until verified via an authorized token.
      </Alert>

      {verifyMutation.isError && (
        <Alert variant="error">
          {(verifyMutation.error as ApiClientError).message}
        </Alert>
      )}
      {verifyMutation.isSuccess && (
        <Alert variant="success" title="Email verified">
          {verifyMutation.data.message}
        </Alert>
      )}

      <form
        onSubmit={verifyForm.handleSubmit((v) => verifyMutation.mutate(v))}
        className="space-y-3"
        noValidate
      >
        <div>
          <label htmlFor="verify-token" className="block text-xs font-medium">
            Verification token
          </label>
          <Input
            id="verify-token"
            {...verifyForm.register("token")}
            className="mt-1.5 font-mono text-xs"
          />
          {verifyForm.formState.errors.token && (
            <p className="mt-1 text-xs text-error">
              {verifyForm.formState.errors.token.message}
            </p>
          )}
        </div>
        <Button
          type="submit"
          className="w-full"
          disabled={verifyMutation.isPending}
        >
          {verifyMutation.isPending ? "Verifying..." : "Verify Email"}
        </Button>
      </form>

      <div className="border-t border-border pt-4">
        <p className="mb-2 text-xs font-medium">Request another verification token</p>
        {resendMutation.isSuccess && (
          <Alert variant="info" className="mb-3">
            {resendMutation.data.message} ({resendMutation.data.emailDelivery.reason})
          </Alert>
        )}
        <form
          onSubmit={resendForm.handleSubmit((v) => resendMutation.mutate(v))}
          className="flex gap-2"
          noValidate
        >
          <Input
            aria-label="Email for verification resend"
            type="email"
            placeholder="you@example.com"
            {...resendForm.register("email")}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={resendMutation.isPending}
          >
            Queue
          </Button>
        </form>
      </div>

      <p className="text-center text-xs text-muted">
        <Link to="/login" className="text-primary hover:underline">
          Back to Sign In
        </Link>
      </p>
    </div>
  );
}
