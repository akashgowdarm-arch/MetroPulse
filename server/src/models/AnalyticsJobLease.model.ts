import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IAnalyticsJobLease extends Document {
  jobKey: string;
  ownerToken: string;
  leaseExpiresAtUtc: Date;
  lastHeartbeatAtUtc: Date;
  lastSuccessAtUtc?: Date | null;
  lastWatermarkUtc?: Date | null;
  lastDirtyCount: number;
  lastDurationMs: number;
  lastError?: string | null;
  retryCount: number;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const analyticsJobLeaseSchema = new Schema<IAnalyticsJobLease>(
  {
    jobKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 64,
    },
    ownerToken: { type: String, required: true, trim: true, maxlength: 96 },
    leaseExpiresAtUtc: { type: Date, required: true },
    lastHeartbeatAtUtc: { type: Date, required: true },
    lastSuccessAtUtc: { type: Date, default: null },
    lastWatermarkUtc: { type: Date, default: null },
    lastDirtyCount: { type: Number, required: true, min: 0, default: 0 },
    lastDurationMs: { type: Number, required: true, min: 0, default: 0 },
    lastError: { type: String, trim: true, maxlength: 300, default: null },
    retryCount: { type: Number, required: true, min: 0, default: 0 },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "AnalyticsJobLeases",
    timestamps: true,
  }
);

analyticsJobLeaseSchema.index({ leaseExpiresAtUtc: 1 });

export const AnalyticsJobLeaseModel: Model<IAnalyticsJobLease> =
  mongoose.models.AnalyticsJobLease ||
  mongoose.model<IAnalyticsJobLease>(
    "AnalyticsJobLease",
    analyticsJobLeaseSchema
  );
