import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface ICommuteJobLease extends Document {
  jobKey: string;
  ownerToken: string;
  leaseExpiresAtUtc: Date;
  status: "idle" | "running" | "failed";
  attemptCount: number;
  lastRunAtUtc?: Date | null;
  lastSuccessAtUtc?: Date | null;
  lastResultSummary?: {
    materialized: number;
    remindersSent: number;
    reviewsOpened: number;
    expired: number;
    handoffsAttempted: number;
    errors: number;
  } | null;
  lastErrorCode?: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const commuteJobLeaseSchema = new Schema<ICommuteJobLease>(
  {
    jobKey: { type: String, required: true, unique: true, trim: true },
    ownerToken: { type: String, required: true, trim: true },
    leaseExpiresAtUtc: { type: Date, required: true },
    status: { type: String, enum: ["idle", "running", "failed"], required: true, default: "idle" },
    attemptCount: { type: Number, required: true, default: 0, min: 0 },
    lastRunAtUtc: { type: Date, default: null },
    lastSuccessAtUtc: { type: Date, default: null },
    lastResultSummary: {
      type: {
        materialized: { type: Number, default: 0 },
        remindersSent: { type: Number, default: 0 },
        reviewsOpened: { type: Number, default: 0 },
        expired: { type: Number, default: 0 },
        handoffsAttempted: { type: Number, default: 0 },
        errors: { type: Number, default: 0 },
      },
      _id: false,
      default: null,
    },
    lastErrorCode: { type: String, trim: true, maxlength: 80, default: null },
    version: { type: Number, required: true, default: 1, min: 1 },
  },
  { timestamps: true, collection: "CommuteJobLeases" }
);

commuteJobLeaseSchema.index({ status: 1, leaseExpiresAtUtc: 1 });

export const CommuteJobLeaseModel: Model<ICommuteJobLease> =
  mongoose.models.CommuteJobLease ||
  mongoose.model<ICommuteJobLease>("CommuteJobLease", commuteJobLeaseSchema);
