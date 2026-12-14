import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface ISafetyPolicyVersion extends Document {
  versionTag: string;
  active: boolean;
  allowExternalDelivery: boolean;
  allowPublicTripShare: boolean;
  maxShareTtlMinutes: number;
  terminalGraceMinutes: number;
  maxTrustedContactsPerUser: number;
  workerIntervalSeconds: number;
  workerBatchSize: number;
  workerLeaseSeconds: number;
  updatedByAdminId?: mongoose.Types.ObjectId | null;
  reason?: string | null;
  publishedAtUtc: Date;
  createdAt: Date;
  updatedAt: Date;
}

const safetyPolicyVersionSchema = new Schema<ISafetyPolicyVersion>(
  {
    versionTag: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 64,
    },
    active: { type: Boolean, required: true, default: true },
    allowExternalDelivery: { type: Boolean, required: true, default: false },
    allowPublicTripShare: { type: Boolean, required: true, default: false },
    maxShareTtlMinutes: { type: Number, required: true, min: 15, max: 240, default: 120 },
    terminalGraceMinutes: { type: Number, required: true, min: 0, max: 30, default: 10 },
    maxTrustedContactsPerUser: { type: Number, required: true, min: 1, max: 10, default: 5 },
    workerIntervalSeconds: { type: Number, required: true, min: 15, max: 300, default: 30 },
    workerBatchSize: { type: Number, required: true, min: 5, max: 100, default: 25 },
    workerLeaseSeconds: { type: Number, required: true, min: 15, max: 300, default: 60 },
    updatedByAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reason: { type: String, trim: true, maxlength: 240, default: null },
    publishedAtUtc: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: "SafetyPolicyVersions",
    timestamps: true,
  }
);

safetyPolicyVersionSchema.index(
  { active: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);

export const SafetyPolicyVersionModel: Model<ISafetyPolicyVersion> =
  mongoose.models.SafetyPolicyVersion ||
  mongoose.model<ISafetyPolicyVersion>(
    "SafetyPolicyVersion",
    safetyPolicyVersionSchema
  );
