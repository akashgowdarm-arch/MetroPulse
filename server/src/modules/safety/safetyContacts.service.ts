import mongoose from "mongoose";
import { AppError } from "../../middleware/errorHandler.js";
import { SafetyPreferencesModel } from "../../models/SafetyPreferences.model.js";
import {
  TrustedContactModel,
  type TrustedContactChannelType,
} from "../../models/TrustedContact.model.js";
import { TripShareGrantModel } from "../../models/TripShareGrant.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { emitToUser } from "../../sockets/index.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { digestContactValue } from "./safetyTokens.service.js";
import { getOrCreateSafetyPolicy } from "./safetyPolicy.service.js";

function normalizeAndMaskContact(
  channelType: TrustedContactChannelType,
  rawValue: string
): { normalized: string; masked: string } {
  const clean = rawValue.trim();
  if (channelType === "phone") {
    const digits = clean.replace(/[\s\-()]/g, "");
    if (!/^\+?\d{10,15}$/.test(digits)) {
      throw new AppError(
        "Trusted contact phone number must contain 10 to 15 digits (optional + country prefix).",
        400,
        "INVALID_CONTACT_VALUE"
      );
    }
    const tail = digits.slice(-3);
    const head = digits.startsWith("+") ? digits.slice(0, 3) : digits.slice(0, 2);
    return {
      normalized: digits,
      masked: `${head}******${tail}`,
    };
  }

  const lower = clean.toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) {
    throw new AppError(
      "Trusted contact email address is invalid.",
      400,
      "INVALID_CONTACT_VALUE"
    );
  }
  const [local, domain] = lower.split("@");
  const maskedLocal =
    local.length <= 2 ? `${local[0] ?? "*"}*` : `${local.slice(0, 2)}***`;
  return {
    normalized: lower,
    masked: `${maskedLocal}@${domain}`,
  };
}

export async function getOrCreateSafetyPreferences(
  userId: string | mongoose.Types.ObjectId
) {
  const existing = await SafetyPreferencesModel.findOne({ userId }).lean();
  if (existing) return existing;
  try {
    const created = await SafetyPreferencesModel.create({
      userId,
      lowDataModePreferred: false,
      defaultShareScope: "status_only",
      safetyAlertsOptIn: true,
      updatedAtUtc: new Date(),
    });
    return created.toObject();
  } catch (err) {
    if ((err as { code?: number } | null)?.code === 11000) {
      const retry = await SafetyPreferencesModel.findOne({ userId }).lean();
      if (retry) return retry;
    }
    throw err;
  }
}

export async function updateSafetyPreferences(
  userId: string,
  role: string,
  input: {
    lowDataModePreferred?: boolean;
    defaultShareScope?: "status_only" | "status_with_masked_vehicle";
    safetyAlertsOptIn?: boolean;
    acknowledgeShareNotice?: boolean;
  }
) {
  await getOrCreateSafetyPreferences(userId);
  const nowUtc = new Date();
  const updates: Record<string, unknown> = {
    updatedAtUtc: nowUtc,
  };
  if (input.lowDataModePreferred !== undefined) {
    updates.lowDataModePreferred = input.lowDataModePreferred;
  }
  if (input.defaultShareScope !== undefined) {
    updates.defaultShareScope = input.defaultShareScope;
  }
  if (input.safetyAlertsOptIn !== undefined) {
    updates.safetyAlertsOptIn = input.safetyAlertsOptIn;
  }
  if (input.acknowledgeShareNotice) {
    updates.shareNoticeAcknowledgedAtUtc = nowUtc;
  }

  const updated = await SafetyPreferencesModel.findOneAndUpdate(
    { userId },
    { $set: updates, $inc: { version: 1 } },
    { new: true }
  ).lean();

  emitToUser(userId, "safety.preferences.updated", {
    atUtc: nowUtc.toISOString(),
  });
  await recordAuditLog({
    actorUserId: userId,
    actorRole: role,
    actionType: "SAFETY_PREFERENCES_UPDATED",
    targetResource: "SafetyPreferences",
    safeMetadata: {
      lowDataModePreferred: updated?.lowDataModePreferred,
      defaultShareScope: updated?.defaultShareScope,
    },
    result: "success",
  });
  return updated;
}

export async function listMyTrustedContacts(userId: string) {
  const docs = await TrustedContactModel.find({
    ownerUserId: userId,
    active: true,
  })
    .sort({ createdAt: -1 })
    .lean();

  return docs.map((c) => ({
    id: String(c._id),
    nickname: c.nickname,
    relationshipLabel: c.relationshipLabel ?? null,
    channelType: c.channelType,
    contactMasked: c.contactMasked,
    ownerConsentToShare: c.ownerConsentToShare,
    ownerConsentedAtUtc: c.ownerConsentedAtUtc ?? null,
    recipientVerificationStatus: c.recipientVerificationStatus,
    version: c.version,
    createdAt: c.createdAt,
  }));
}

export async function createTrustedContact(
  userId: string,
  role: "passenger" | "driver",
  input: {
    nickname: string;
    relationshipLabel?: string | null;
    channelType: TrustedContactChannelType;
    contactValue: string;
    ownerConsentToShare: boolean;
  }
) {
  const policy = await getOrCreateSafetyPolicy();
  const occupied = await TrustedContactModel.find({ownerUserId:userId,active:true}).select("slot").limit(5).lean();
  const activeCount = occupied.length;
  const slot = [0,1,2,3,4].find(n=>!occupied.some(c=>c.slot===n));
  if (slot===undefined || activeCount >= policy.maxTrustedContactsPerUser) {
    throw new AppError(
      `Maximum of ${policy.maxTrustedContactsPerUser} active trusted contacts reached.`,
      400,
      "TRUSTED_CONTACT_LIMIT_REACHED"
    );
  }

  const { normalized, masked } = normalizeAndMaskContact(
    input.channelType,
    input.contactValue
  );
  const contactDigest = digestContactValue(`${input.channelType}:${normalized}`);
  const nickname = sanitizePlainText(input.nickname);
  if (nickname.length < 2) {
    throw new AppError(
      "Contact nickname must be at least 2 characters.",
      400,
      "INVALID_NICKNAME"
    );
  }

  const nowUtc = new Date();
  let created;
  try {
    created = await TrustedContactModel.create({
      slot,
      ownerUserId: userId,
      ownerRole: role,
      nickname,
      relationshipLabel: input.relationshipLabel
        ? sanitizePlainText(input.relationshipLabel)
        : null,
      channelType: input.channelType,
      contactMasked: masked,
      contactDigest,
      ownerConsentToShare: Boolean(input.ownerConsentToShare),
      ownerConsentedAtUtc: input.ownerConsentToShare ? nowUtc : null,
      recipientVerificationStatus: "unverified_local",
      active: true,
      version: 1,
    });
  } catch (err) {
    if ((err as { code?: number } | null)?.code === 11000) {
      throw new AppError(
        "Contact already saved or contact list changed. Refresh and check.",
        409,
        "DUPLICATE_TRUSTED_CONTACT"
      );
    }
    throw err;
  }

  await recordAuditLog({
    actorUserId: userId,
    actorRole: role,
    actionType: "TRUSTED_CONTACT_ADDED",
    targetResource: "TrustedContacts",
    targetId: String(created._id),
    safeMetadata: { channelType: input.channelType },
    result: "success",
  });

  return {
    id: String(created._id),
    nickname: created.nickname,
    relationshipLabel: created.relationshipLabel ?? null,
    channelType: created.channelType,
    contactMasked: created.contactMasked,
    ownerConsentToShare: created.ownerConsentToShare,
    ownerConsentedAtUtc: created.ownerConsentedAtUtc ?? null,
    recipientVerificationStatus: created.recipientVerificationStatus,
    version: created.version,
    createdAt: created.createdAt,
  };
}

export async function updateTrustedContact(
  userId: string,
  role: "passenger" | "driver",
  contactId: string,
  input: {
    nickname?: string;
    relationshipLabel?: string | null;
    ownerConsentToShare?: boolean;
    expectedVersion?: number;
  }
) {
  if (!mongoose.Types.ObjectId.isValid(contactId)) {
    throw new AppError("Invalid contact ID.", 400, "INVALID_ID");
  }
  const nowUtc = new Date();
  const filter: Record<string, unknown> = {
    _id: contactId,
    ownerUserId: userId,
    active: true,
  };
  if (input.expectedVersion !== undefined) {
    filter.version = input.expectedVersion;
  }

  const $set: Record<string, unknown> = {};
  if (input.nickname !== undefined) {
    $set.nickname = sanitizePlainText(input.nickname);
  }
  if (input.relationshipLabel !== undefined) {
    $set.relationshipLabel = input.relationshipLabel
      ? sanitizePlainText(input.relationshipLabel)
      : null;
  }
  if (input.ownerConsentToShare !== undefined) {
    $set.ownerConsentToShare = input.ownerConsentToShare;
    $set.ownerConsentedAtUtc = input.ownerConsentToShare ? nowUtc : null;
  }

  const updated = await TrustedContactModel.findOneAndUpdate(
    filter,
    { $set, $inc: { version: 1 } },
    { new: true }
  ).lean();

  if (!updated) {
    throw new AppError(
      "Trusted contact not found or version conflict.",
      409,
      "CONTACT_UPDATE_CONFLICT"
    );
  }

  // Revoking ownerConsentToShare immediately revokes linked active shares
  if (input.ownerConsentToShare === false) {
    await TripShareGrantModel.updateMany(
      { trustedContactId: updated._id, active: true },
      {
        $set: {
          status: "revoked",
          active: false,
          revokedAtUtc: nowUtc,
          revokeReason: "Owner withdrew sharing consent for trusted contact.",
        },
        $inc: { version: 1 },
      }
    );
    emitToUser(userId, "safety.share.updated", { atUtc: nowUtc.toISOString() });
  }

  await recordAuditLog({
    actorUserId: userId,
    actorRole: role,
    actionType: "TRUSTED_CONTACT_UPDATED",
    targetResource: "TrustedContacts",
    targetId: contactId,
    result: "success",
  });

  return {
    id: String(updated._id),
    nickname: updated.nickname,
    relationshipLabel: updated.relationshipLabel ?? null,
    channelType: updated.channelType,
    contactMasked: updated.contactMasked,
    ownerConsentToShare: updated.ownerConsentToShare,
    ownerConsentedAtUtc: updated.ownerConsentedAtUtc ?? null,
    recipientVerificationStatus: updated.recipientVerificationStatus,
    version: updated.version,
    createdAt: updated.createdAt,
  };
}

export async function removeTrustedContact(
  userId: string,
  role: "passenger" | "driver",
  contactId: string
) {
  if (!mongoose.Types.ObjectId.isValid(contactId)) {
    throw new AppError("Invalid contact ID.", 400, "INVALID_ID");
  }
  const nowUtc = new Date();
  const removed = await TrustedContactModel.findOneAndUpdate(
    { _id: contactId, ownerUserId: userId, active: true },
    {
      $set: {
        active: false,
        removedAtUtc: nowUtc,
        ownerConsentToShare: false,
      },
      $inc: { version: 1 },
    },
    { new: true }
  ).lean();

  if (!removed) {
    throw new AppError("Trusted contact not found.", 404, "CONTACT_NOT_FOUND");
  }

  const revokeRes = await TripShareGrantModel.updateMany(
    { trustedContactId: removed._id, active: true },
    {
      $set: {
        status: "revoked",
        active: false,
        revokedAtUtc: nowUtc,
        revokeReason: "Associated trusted contact removed by owner.",
      },
      $inc: { version: 1 },
    }
  );
  if (revokeRes.modifiedCount > 0) {
    emitToUser(userId, "safety.share.updated", { atUtc: nowUtc.toISOString() });
  }

  await recordAuditLog({
    actorUserId: userId,
    actorRole: role,
    actionType: "TRUSTED_CONTACT_REMOVED",
    targetResource: "TrustedContacts",
    targetId: contactId,
    safeMetadata: { revokedGrantsCount: revokeRes.modifiedCount },
    result: "success",
  });

  return {
    removed: true,
    revokedGrantsCount: revokeRes.modifiedCount,
  };
}
