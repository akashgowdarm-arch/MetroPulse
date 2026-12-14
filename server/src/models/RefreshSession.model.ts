import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface IRefreshSession extends Document {
  userId: Types.ObjectId;
  tokenHash: string;
  tokenFamilyId: string;
  parentTokenHash?: string | null;
  replacedByTokenHash?: string | null;
  expiresAt: Date;
  revokedAtUtc?: Date | null;
  revocationReason?: string | null;
  reuseDetectedAtUtc?: Date | null;
  deviceMetadata: {
    userAgent?: string | null;
    ipMasked?: string | null;
  };
  createdAt: Date;
}

const refreshSessionSchema = new Schema<IRefreshSession>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    tokenHash: {
      type: String,
      required: true,
    },
    tokenFamilyId: {
      type: String,
      required: true,
    },
    parentTokenHash: {
      type: String,
      default: null,
    },
    replacedByTokenHash: {
      type: String,
      default: null,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    revokedAtUtc: {
      type: Date,
      default: null,
    },
    revocationReason: {
      type: String,
      trim: true,
      maxlength: 120,
      default: null,
    },
    reuseDetectedAtUtc: {
      type: Date,
      default: null,
    },
    deviceMetadata: {
      userAgent: { type: String, maxlength: 240, default: null },
      ipMasked: { type: String, maxlength: 64, default: null },
    },
  },
  {
    collection: "RefreshSessions",
    timestamps: { createdAt: true, updatedAt: false },
  }
);

refreshSessionSchema.index({ tokenHash: 1 }, { unique: true });
refreshSessionSchema.index({ userId: 1, revokedAtUtc: 1, expiresAt: 1 });
refreshSessionSchema.index({ tokenFamilyId: 1 });
refreshSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RefreshSessionModel: Model<IRefreshSession> =
  mongoose.models.RefreshSession ||
  mongoose.model<IRefreshSession>("RefreshSession", refreshSessionSchema);
