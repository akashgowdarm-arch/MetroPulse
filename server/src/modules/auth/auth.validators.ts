import { z } from "zod";
import { sanitizePlainText } from "../../middleware/sanitize.js";

export const passwordPolicySchema = z
  .string()
  .min(10, "Password must be at least 10 characters long.")
  .max(128, "Password must not exceed 128 characters.")
  .refine((val) => {
    const isLongPassphrase = val.length >= 16 && /\s/.test(val.trim());
    const hasComplexity =
      /[A-Z]/.test(val) &&
      /[a-z]/.test(val) &&
      /\d/.test(val) &&
      /[^A-Za-z0-9\s]/.test(val);
    return isLongPassphrase || hasComplexity;
  }, "Password must include uppercase, lowercase, number, and symbol (or be a >=16-character passphrase).");

export const registerSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .transform(sanitizePlainText),
    email: z.string().trim().email().max(254).toLowerCase(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[1-9]\d{7,14}$/, "Invalid international phone number format.")
      .optional(),
    password: passwordPolicySchema,
    role: z.enum(["passenger", "driver", "operator", "admin"]).default("passenger"),
    preferredLanguage: z.enum(["en", "kn"]).default("en"),
    driverCategory: z
      .enum(["auto_rickshaw", "shared_shuttle", "cab"])
      .optional(),
    organizationName: z
      .string()
      .trim()
      .min(2)
      .max(140)
      .transform(sanitizePlainText)
      .optional(),
    operatorCategory: z
      .enum([
        "shuttle_fleet",
        "auto_collective",
        "corporate_commute",
        "educational_campus",
      ])
      .optional(),
  })
  .strict();

export const loginSchema = z
  .object({
    email: z.string().trim().email().max(254).toLowerCase(),
    password: z.string().min(1).max(128),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordPolicySchema,
  })
  .strict();

export const forgotPasswordSchema = z
  .object({
    email: z.string().trim().email().max(254).toLowerCase(),
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(32).max(256),
    newPassword: passwordPolicySchema,
  })
  .strict();

export const verifyEmailSchema = z
  .object({
    token: z.string().trim().min(32).max(256),
  })
  .strict();

export const resendVerificationSchema = z
  .object({
    email: z.string().trim().email().max(254).toLowerCase(),
  })
  .strict();
