import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

export interface EmailMessage {
  to: string;
  subject: string;
  purpose: "email_verification" | "password_reset" | "password_changed";
  token?: string;
}

export interface EmailDispatchResult {
  delivered: boolean;
  provider: string;
  reason?: string;
}

const testOutbox: EmailMessage[] = [];

export function getTestEmailOutbox(): ReadonlyArray<EmailMessage> {
  if (env.NODE_ENV !== "test") {
    return [];
  }
  return testOutbox;
}

export function clearTestEmailOutbox(): void {
  testOutbox.length = 0;
}

/**
 * Email delivery abstraction.
 * When EMAIL_PROVIDER is "disabled" (default in Phase 2 without an authorized SMTP/API provider),
 * no emails are sent and callers must NOT mark emailVerified=true or leak tokens in API responses.
 */
export async function dispatchTransactionalEmail(
  message: EmailMessage
): Promise<EmailDispatchResult> {
  if (env.NODE_ENV === "test") {
    testOutbox.push(message);
    return {
      delivered: false,
      provider: "test_capture_disabled_smtp",
      reason: "Captured in isolated test outbox; no external email provider configured.",
    };
  }

  logger.warn(
    {
      purpose: message.purpose,
      provider: env.EMAIL_PROVIDER,
    },
    "Email delivery skipped because no authorized email provider is configured."
  );

  return {
    delivered: false,
    provider: env.EMAIL_PROVIDER,
    reason: "External email delivery provider is not configured.",
  };
}
