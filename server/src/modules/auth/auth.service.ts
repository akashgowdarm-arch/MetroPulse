import { verifyGoogle } from "./firebase.js";
import crypto from "node:crypto";
import mongoose, { type ClientSession } from "mongoose";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import { AuthActionTokenModel } from "../../models/AuthActionToken.model.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { OperatorMembershipModel } from "../../models/OperatorMembership.model.js";
import { RefreshSessionModel } from "../../models/RefreshSession.model.js";
import { UserModel, type IUser } from "../../models/User.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { dispatchTransactionalEmail } from "../../services/email.service.js";
import { disconnectUserSockets } from "../../sockets/index.js";
import { DriverAvailabilityModel } from "../../models/DriverAvailability.model.js";
import { invalidateDriverPositioningState } from "../positioning/eligibility.service.js";
import {
  generateOpaqueToken,
  hashPassword,
  maskIpAddress,
  sha256Hex,
  verifyPassword,
} from "../../utils/crypto.js";
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from "../../utils/jwt.js";
import { runWithTransactionFallback } from "../../utils/transactions.js";
import type { z } from "zod";
import type { registerSchema } from "./auth.validators.js";

export type RegisterInput = z.infer<typeof registerSchema>;

export interface AuthSessionResult {
  user: Record<string, unknown>;
  accessToken: string;
  refreshToken: string;
  emailDelivery: {
    delivered: boolean;
    reason?: string;
  };
}

function serializeSafeUser(user: IUser): Record<string, unknown> {
  return {
    id: String(user._id),
    fullName: user.fullName,
    email: user.email,
    phone: user.phone ?? null,
    role: user.role,
    status: user.status,
    emailVerified: user.emailVerified,
    phoneVerified: user.phoneVerified,
    profileImageRef: user.profileImageRef ?? null,
    preferredLanguage: user.preferredLanguage,
    lastLoginAtUtc: user.lastLoginAtUtc ?? null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function refreshExpiryDate(): Date {
  return new Date(Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000);
}

async function createSessionTokens(
  user: IUser,
  meta: { userAgent?: string; ip?: string; familyId?: string; parentTokenHash?: string },
  session?: ClientSession | null
): Promise<{ accessToken: string; refreshToken: string; tokenHash: string }> {
  const familyId = meta.familyId ?? crypto.randomUUID();
  const accessToken = signAccessToken({
    userId: String(user._id),
    role: user.role,
    tokenVersion: user.tokenVersion,
  });
  const refreshToken = signRefreshToken({
    userId: String(user._id),
    familyId,
    tokenVersion: user.tokenVersion,
  });
  const tokenHash = sha256Hex(refreshToken);

  await RefreshSessionModel.create(
    [
      {
        userId: user._id,
        tokenHash,
        tokenFamilyId: familyId,
        parentTokenHash: meta.parentTokenHash ?? null,
        expiresAt: refreshExpiryDate(),
        deviceMetadata: {
          userAgent: meta.userAgent?.slice(0, 240) ?? null,
          ipMasked: maskIpAddress(meta.ip),
        },
      },
    ],
    session ? { session } : undefined
  );

  return { accessToken, refreshToken, tokenHash };
}

function buildOrganizationSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 44);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${base || "operator"}-${suffix}`;
}

export async function registerUser(
  input: RegisterInput,
  ctx: { userAgent?: string; ip?: string; correlationId?: string }
): Promise<AuthSessionResult> {
  if (input.role === "admin") {
    await recordAuditLog({
      actorRole: "anonymous",
      actionType: "ADMIN_ROLE_INJECTION_BLOCKED",
      targetResource: "Users",
      safeMetadata: { email: input.email },
      correlationId: ctx.correlationId,
      result: "denied",
    });
    throw new AppError(
      "Administrator accounts cannot be created via public registration.",
      403,
      "ADMIN_REGISTRATION_FORBIDDEN"
    );
  }

  if (input.role === "operator" && !input.organizationName) {
    throw new AppError(
      "Organization name is required when registering as a mobility operator.",
      400,
      "ORGANIZATION_NAME_REQUIRED"
    );
  }

  const existing = await UserModel.findOne({ email: input.email });
  if (existing) {
    throw new AppError(
      "An account with this email already exists.",
      409,
      "EMAIL_ALREADY_REGISTERED"
    );
  }

  const passwordHash = await hashPassword(input.password);
  const verificationToken = generateOpaqueToken(32);
  const verificationTokenHash = sha256Hex(verificationToken);

  let createdUserId: mongoose.Types.ObjectId | null = null;
  let createdDriverId: mongoose.Types.ObjectId | null = null;
  let createdOperatorId: mongoose.Types.ObjectId | null = null;

  const sessionResult = await runWithTransactionFallback(
    async (session) => {
      const opts = session ? { session } : undefined;
      const [user] = await UserModel.create(
        [
          {
            fullName: input.fullName,
            email: input.email,
            phone: input.phone,
            passwordHash,
            role: input.role,
            status: "active",
            emailVerified: false,
            phoneVerified: false,
            preferredLanguage: input.preferredLanguage,
            tokenVersion: 0,
            lastLoginAtUtc: new Date(),
          },
        ],
        opts
      );
      createdUserId = user._id as mongoose.Types.ObjectId;

      if (input.role === "driver") {
        const [driver] = await DriverProfileModel.create(
          [
            {
              userId: user._id,
              driverCategory: input.driverCategory ?? "auto_rickshaw",
              verificationStatus: "pending",
              availabilityStatus: "offline",
            },
          ],
          opts
        );
        createdDriverId = driver._id as mongoose.Types.ObjectId;
      }

      if (input.role === "operator") {
        const [operator] = await MobilityOperatorModel.create(
          [
            {
              organizationCode: buildOrganizationSlug(input.organizationName!),
              organizationName: input.organizationName!,
              ownerUserId: user._id,
              operatorCategory: input.operatorCategory ?? "shuttle_fleet",
              contactEmail: input.email,
              contactPhone: input.phone ?? null,
              verificationStatus: "pending",
              operationalStatus: "inactive",
            },
          ],
          opts
        );
        createdOperatorId = operator._id as mongoose.Types.ObjectId;

        await OperatorMembershipModel.create(
          [
            {
              operatorId: operator._id,
              userId: user._id,
              membershipRole: "owner",
              status: "active",
              acceptedAtUtc: new Date(),
              permissions: ["manage_members", "manage_fleet", "submit_verification"],
            },
          ],
          opts
        );
      }

      await AuthActionTokenModel.create(
        [
          {
            userId: user._id,
            purpose: "email_verification",
            tokenHash: verificationTokenHash,
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        ],
        opts
      );

      const tokens = await createSessionTokens(
        user,
        { userAgent: ctx.userAgent, ip: ctx.ip },
        session
      );

      return { user, tokens };
    },
    async () => {
      if (createdOperatorId) {
        await OperatorMembershipModel.deleteMany({ operatorId: createdOperatorId });
        await MobilityOperatorModel.deleteOne({ _id: createdOperatorId });
      }
      if (createdDriverId) {
        await DriverProfileModel.deleteOne({ _id: createdDriverId });
      }
      if (createdUserId) {
        await AuthActionTokenModel.deleteMany({ userId: createdUserId });
        await RefreshSessionModel.deleteMany({ userId: createdUserId });
        await UserModel.deleteOne({ _id: createdUserId });
      }
    }
  );

  const emailDelivery = await dispatchTransactionalEmail({
    to: sessionResult.user.email,
    subject: "Verify your MetroPulse email address",
    purpose: "email_verification",
    token: verificationToken,
  });

  await recordAuditLog({
    actorUserId: String(sessionResult.user._id),
    actorRole: sessionResult.user.role,
    actionType: "USER_REGISTERED",
    targetResource: "Users",
    targetId: String(sessionResult.user._id),
    safeMetadata: { role: sessionResult.user.role },
    correlationId: ctx.correlationId,
    result: "success",
  });

  return {
    user: serializeSafeUser(sessionResult.user),
    accessToken: sessionResult.tokens.accessToken,
    refreshToken: sessionResult.tokens.refreshToken,
    emailDelivery: {
      delivered: emailDelivery.delivered,
      reason: emailDelivery.reason,
    },
  };
}

export async function loginUser(
  input: { email: string; password: string },
  ctx: { userAgent?: string; ip?: string; correlationId?: string }
): Promise<Omit<AuthSessionResult, "emailDelivery">> {
  const user = await UserModel.findOne({ email: input.email }).select("+passwordHash");
  if (!user) {
    await recordAuditLog({
      actorRole: "anonymous",
      actionType: "LOGIN_FAILED",
      targetResource: "Users",
      safeMetadata: { reason: "unknown_email" },
      correlationId: ctx.correlationId,
      result: "failure",
    });
    throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
  }

  const passwordValid = await verifyPassword(input.password, user.passwordHash);
  if (!passwordValid) {
    await recordAuditLog({
      actorUserId: String(user._id),
      actorRole: user.role,
      actionType: "LOGIN_FAILED",
      targetResource: "Users",
      targetId: String(user._id),
      safeMetadata: { reason: "wrong_password" },
      correlationId: ctx.correlationId,
      result: "failure",
    });
    throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
  }

  return finishLogin(user, ctx);
}

export async function googleLogin(token: string, ctx: { userAgent?: string; ip?: string; correlationId?: string }) {
  const identity = await verifyGoogle(token);
  let user = await UserModel.findOne({ firebaseUid: identity.sub });
  if (!user) {
    if (await UserModel.exists({ email: identity.email })) {
      throw new AppError("Email already registered. Use your existing sign-in method.", 409, "ACCOUNT_EXISTS");
    }
    const name = identity.name?.trim().slice(0, 120);
    user = await UserModel.create({
      firebaseUid: identity.sub, email: identity.email, emailVerified: true,
      fullName: name && name.length >= 2 ? name : "MetroPulse passenger",
      role: "passenger", passwordHash: await hashPassword(crypto.randomBytes(32).toString("hex"))
    });
  }
  if (user.status !== "active" || user.email !== identity.email || user.role !== "passenger") {
    throw new AppError("Please use your existing sign-in method or contact support.", 403, "GOOGLE_DENIED");
  }
  return finishLogin(user, ctx);
}

async function finishLogin(user: IUser, ctx: { userAgent?: string; ip?: string; correlationId?: string }) {
  if (user.status === "suspended") {
    await recordAuditLog({
      actorUserId: String(user._id),
      actorRole: user.role,
      actionType: "SUSPENDED_LOGIN_BLOCKED",
      targetResource: "Users",
      targetId: String(user._id),
      correlationId: ctx.correlationId,
      result: "denied",
    });
    throw new AppError(
      "This account has been suspended. Contact support.",
      403,
      "ACCOUNT_SUSPENDED"
    );
  }

  user.lastLoginAtUtc = new Date();
  await user.save();

  const tokens = await createSessionTokens(user, {
    userAgent: ctx.userAgent,
    ip: ctx.ip,
  });

  await recordAuditLog({
    actorUserId: String(user._id),
    actorRole: user.role,
    actionType: "USER_LOGIN",
    targetResource: "RefreshSessions",
    targetId: String(user._id),
    correlationId: ctx.correlationId,
    result: "success",
  });

  return {
    user: serializeSafeUser(user),
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
  };
}

export async function refreshAuthSession(
  rawRefreshToken: string,
  ctx: { userAgent?: string; ip?: string; correlationId?: string }
): Promise<Omit<AuthSessionResult, "emailDelivery">> {
  let payload;
  try {
    payload = verifyRefreshToken(rawRefreshToken);
  } catch {
    throw new AppError(
      "Invalid or expired refresh token.",
      401,
      "INVALID_REFRESH_TOKEN"
    );
  }

  const presentedHash = sha256Hex(rawRefreshToken);
  const existingSession = await RefreshSessionModel.findOne({
    tokenHash: presentedHash,
  });

  if (!existingSession) {
    throw new AppError(
      "Refresh session not found.",
      401,
      "INVALID_REFRESH_SESSION"
    );
  }

  // Refresh token reuse detection: if already rotated or revoked, revoke entire family
  if (existingSession.revokedAtUtc || existingSession.replacedByTokenHash) {
    const now = new Date();
    await RefreshSessionModel.updateMany(
      { tokenFamilyId: existingSession.tokenFamilyId, revokedAtUtc: null },
      {
        $set: {
          revokedAtUtc: now,
          revocationReason: "refresh_token_reuse_detected",
          reuseDetectedAtUtc: now,
        },
      }
    );

    await recordAuditLog({
      actorUserId: String(existingSession.userId),
      actionType: "REFRESH_TOKEN_REUSE_DETECTED",
      targetResource: "RefreshSessions",
      targetId: existingSession.tokenFamilyId,
      correlationId: ctx.correlationId,
      result: "denied",
    });

    throw new AppError(
      "Refresh token reuse detected. Family sessions have been revoked.",
      401,
      "TOKEN_REUSE_DETECTED"
    );
  }

  if (existingSession.expiresAt <= new Date()) {
    throw new AppError(
      "Refresh session has expired.",
      401,
      "REFRESH_SESSION_EXPIRED"
    );
  }

  const user = await UserModel.findById(existingSession.userId);
  if (!user || user.tokenVersion !== payload.tokenVersion) {
    throw new AppError(
      "Session has been revoked.",
      401,
      "SESSION_REVOKED"
    );
  }

  if (user.status === "suspended") {
    throw new AppError(
      "This account has been suspended.",
      403,
      "ACCOUNT_SUSPENDED"
    );
  }

  const nextTokens = await createSessionTokens(user, {
    userAgent: ctx.userAgent,
    ip: ctx.ip,
    familyId: existingSession.tokenFamilyId,
    parentTokenHash: presentedHash,
  });

  existingSession.revokedAtUtc = new Date();
  existingSession.revocationReason = "rotated";
  existingSession.replacedByTokenHash = nextTokens.tokenHash;
  await existingSession.save();

  return {
    user: serializeSafeUser(user),
    accessToken: nextTokens.accessToken,
    refreshToken: nextTokens.refreshToken,
  };
}

export async function logoutSession(
  rawRefreshToken: string | undefined,
  actorUserId?: string,
  correlationId?: string
): Promise<void> {
  if (!rawRefreshToken) return;
  const tokenHash = sha256Hex(rawRefreshToken);
  const session = await RefreshSessionModel.findOne({ tokenHash });
  if (session && !session.revokedAtUtc) {
    session.revokedAtUtc = new Date();
    session.revocationReason = "user_logout";
    await session.save();
  }

  if (actorUserId || session) {
    const logoutUserId = actorUserId ?? String(session?.userId);
    const hasActivePositioning = await DriverAvailabilityModel.exists({
      userId: logoutUserId,
      status: { $ne: "offline" },
    });
    if (hasActivePositioning) {
      await invalidateDriverPositioningState({
        userId: logoutUserId,
        reason: "Driver logged out.",
        correlationId,
        actorUserId: logoutUserId,
        actorRole: "driver",
      });
    }
    await recordAuditLog({
      actorUserId: logoutUserId,
      actionType: "USER_LOGOUT",
      targetResource: "RefreshSessions",
      correlationId,
      result: "success",
    });
  }
}

export async function logoutAllSessions(
  userId: string,
  correlationId?: string
): Promise<void> {
  const user = await UserModel.findById(userId);
  if (!user) {
    throw new AppError("User not found.", 404, "USER_NOT_FOUND");
  }

  user.tokenVersion += 1;
  await user.save();

  await RefreshSessionModel.updateMany(
    { userId: user._id, revokedAtUtc: null },
    {
      $set: {
        revokedAtUtc: new Date(),
        revocationReason: "logout_all_devices",
      },
    }
  );

  disconnectUserSockets(userId);

  if (user.role === "driver") {
    const hasActivePositioning = await DriverAvailabilityModel.exists({
      userId: user._id,
      status: { $ne: "offline" },
    });
    if (hasActivePositioning) {
      await invalidateDriverPositioningState({
        userId: user._id,
        reason: "Driver signed out from all devices.",
        correlationId,
        actorUserId: userId,
        actorRole: "driver",
      });
    }
  }

  await recordAuditLog({
    actorUserId: userId,
    actorRole: user.role,
    actionType: "USER_LOGOUT_ALL",
    targetResource: "RefreshSessions",
    targetId: userId,
    correlationId,
    result: "success",
  });
}

export async function changePassword(
  userId: string,
  input: { currentPassword: string; newPassword: string },
  ctx: { userAgent?: string; ip?: string; correlationId?: string }
): Promise<Omit<AuthSessionResult, "emailDelivery">> {
  const user = await UserModel.findById(userId).select("+passwordHash");
  if (!user) {
    throw new AppError("User not found.", 404, "USER_NOT_FOUND");
  }

  const valid = await verifyPassword(input.currentPassword, user.passwordHash);
  if (!valid) {
    throw new AppError(
      "Current password is incorrect.",
      401,
      "INVALID_CURRENT_PASSWORD"
    );
  }

  user.passwordHash = await hashPassword(input.newPassword);
  user.tokenVersion += 1;
  await user.save();

  await RefreshSessionModel.updateMany(
    { userId: user._id, revokedAtUtc: null },
    {
      $set: {
        revokedAtUtc: new Date(),
        revocationReason: "password_changed",
      },
    }
  );

  disconnectUserSockets(userId);

  const tokens = await createSessionTokens(user, {
    userAgent: ctx.userAgent,
    ip: ctx.ip,
  });

  await dispatchTransactionalEmail({
    to: user.email,
    subject: "Your MetroPulse password was changed",
    purpose: "password_changed",
  });

  await recordAuditLog({
    actorUserId: userId,
    actorRole: user.role,
    actionType: "PASSWORD_CHANGED",
    targetResource: "Users",
    targetId: userId,
    correlationId: ctx.correlationId,
    result: "success",
  });

  return {
    user: serializeSafeUser(user),
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
  };
}

export async function requestPasswordReset(
  email: string,
  correlationId?: string
): Promise<{ message: string }> {
  const user = await UserModel.findOne({ email: email.toLowerCase().trim() });

  if (user && user.status !== "suspended") {
    const rawToken = generateOpaqueToken(32);
    await AuthActionTokenModel.create({
      userId: user._id,
      purpose: "password_reset",
      tokenHash: sha256Hex(rawToken),
      expiresAt: new Date(Date.now() + 30 * 60 * 1000),
    });

    await dispatchTransactionalEmail({
      to: user.email,
      subject: "MetroPulse password recovery",
      purpose: "password_reset",
      token: rawToken,
    });

    await recordAuditLog({
      actorUserId: String(user._id),
      actorRole: user.role,
      actionType: "PASSWORD_RESET_REQUESTED",
      targetResource: "AuthActionTokens",
      targetId: String(user._id),
      correlationId,
      result: "success",
    });
  }

  // Uniform response regardless of account existence to prevent user enumeration
  return {
    message:
      "If an account exists for that email address, recovery instructions have been queued.",
  };
}

export async function confirmPasswordReset(
  input: { token: string; newPassword: string },
  correlationId?: string
): Promise<void> {
  const tokenHash = sha256Hex(input.token);
  const now = new Date();

  const tokenRecord = await AuthActionTokenModel.findOneAndUpdate(
    {
      tokenHash,
      purpose: "password_reset",
      usedAtUtc: null,
      expiresAt: { $gt: now },
    },
    { $set: { usedAtUtc: now } },
    { new: false }
  );

  if (!tokenRecord) {
    throw new AppError(
      "Password reset token is invalid, expired, or has already been used.",
      400,
      "INVALID_RESET_TOKEN"
    );
  }

  const user = await UserModel.findById(tokenRecord.userId).select("+passwordHash");
  if (!user) {
    throw new AppError("Account not found.", 404, "USER_NOT_FOUND");
  }

  user.passwordHash = await hashPassword(input.newPassword);
  user.tokenVersion += 1;
  await user.save();

  await RefreshSessionModel.updateMany(
    { userId: user._id, revokedAtUtc: null },
    {
      $set: {
        revokedAtUtc: now,
        revocationReason: "password_reset",
      },
    }
  );

  disconnectUserSockets(String(user._id));

  await dispatchTransactionalEmail({
    to: user.email,
    subject: "Your MetroPulse password was reset",
    purpose: "password_changed",
  });

  await recordAuditLog({
    actorUserId: String(user._id),
    actorRole: user.role,
    actionType: "PASSWORD_RESET_COMPLETED",
    targetResource: "Users",
    targetId: String(user._id),
    correlationId,
    result: "success",
  });
}

export async function verifyEmailToken(
  rawToken: string,
  correlationId?: string
): Promise<void> {
  const tokenHash = sha256Hex(rawToken);
  const now = new Date();

  const tokenRecord = await AuthActionTokenModel.findOneAndUpdate(
    {
      tokenHash,
      purpose: "email_verification",
      usedAtUtc: null,
      expiresAt: { $gt: now },
    },
    { $set: { usedAtUtc: now } },
    { new: false }
  );

  if (!tokenRecord) {
    throw new AppError(
      "Email verification token is invalid, expired, or has already been used.",
      400,
      "INVALID_VERIFICATION_TOKEN"
    );
  }

  const user = await UserModel.findByIdAndUpdate(
    tokenRecord.userId,
    { $set: { emailVerified: true } },
    { new: true }
  );

  if (user) {
    await recordAuditLog({
      actorUserId: String(user._id),
      actorRole: user.role,
      actionType: "EMAIL_VERIFIED",
      targetResource: "Users",
      targetId: String(user._id),
      correlationId,
      result: "success",
    });
  }
}

export async function resendEmailVerification(
  email: string,
  correlationId?: string
): Promise<{ message: string; emailDelivery: { delivered: boolean; reason?: string } }> {
  const user = await UserModel.findOne({ email: email.toLowerCase().trim() });
  let emailDelivery: { delivered: boolean; reason?: string } = {
    delivered: false,
    reason: "External email provider is not configured.",
  };

  if (user && !user.emailVerified && user.status !== "suspended") {
    const rawToken = generateOpaqueToken(32);
    await AuthActionTokenModel.create({
      userId: user._id,
      purpose: "email_verification",
      tokenHash: sha256Hex(rawToken),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    const dispatched = await dispatchTransactionalEmail({
      to: user.email,
      subject: "Verify your MetroPulse email address",
      purpose: "email_verification",
      token: rawToken,
    });
    emailDelivery = {
      delivered: dispatched.delivered,
      reason: dispatched.reason,
    };

    await recordAuditLog({
      actorUserId: String(user._id),
      actorRole: user.role,
      actionType: "EMAIL_VERIFICATION_RESENT",
      targetResource: "AuthActionTokens",
      targetId: String(user._id),
      correlationId,
      result: "success",
    });
  }

  return {
    message:
      "If an unverified account exists for that email address, a verification request has been queued.",
    emailDelivery,
  };
}

export async function listUserSessions(userId: string) {
  const sessions = await RefreshSessionModel.find({
    userId,
    revokedAtUtc: null,
    expiresAt: { $gt: new Date() },
  })
    .select("tokenFamilyId deviceMetadata expiresAt createdAt")
    .sort({ createdAt: -1 })
    .limit(50);

  return sessions.map((s) => ({
    id: String(s._id),
    tokenFamilyId: s.tokenFamilyId,
    deviceMetadata: s.deviceMetadata,
    expiresAt: s.expiresAt,
    createdAt: s.createdAt,
  }));
}

export async function revokeUserSessionById(
  userId: string,
  sessionId: string,
  correlationId?: string
): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) {
    throw new AppError("Invalid session identifier.", 400, "INVALID_ID");
  }

  const session = await RefreshSessionModel.findOne({
    _id: sessionId,
    userId,
  });

  if (!session) {
    throw new AppError("Session not found.", 404, "SESSION_NOT_FOUND");
  }

  if (!session.revokedAtUtc) {
    session.revokedAtUtc = new Date();
    session.revocationReason = "revoked_by_user";
    await session.save();
  }

  await recordAuditLog({
    actorUserId: userId,
    actionType: "USER_SESSION_REVOKED",
    targetResource: "RefreshSessions",
    targetId: sessionId,
    correlationId,
    result: "success",
  });
}

export { serializeSafeUser };
