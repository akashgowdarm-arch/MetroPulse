import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface ISafetyJobLease extends Document {
  jobKey: string;
  ownerToken: string;
  leaseExpiresAtUtc: Date;
  lastHeartbeatAtUtc: Date;
  lastRunAtUtc?: Date | null;
  lastExpiredGrants: number;
  lastTerminatedGrace: number;
  lastExpiredDeliveries: number;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const safetyJobLeaseSchema = new Schema<ISafetyJobLease>(
  {
    jobKey: { type: String, required: true, unique: true, trim: true, maxlength: 64 },
    ownerToken: { type: String, required: true, trim: true, maxlength: 96 },
    leaseExpiresAtUtc: { type: Date, required: true },
    lastHeartbeatAtUtc: { type: Date, required: true },
    lastRunAtUtc: { type: Date, default: null },
    lastExpiredGrants: { type: Number, required: true, min: 0, default: 0 },
    lastTerminatedGrace: { type: Number, required: true, min: 0, default: 0 },
    lastExpiredDeliveries: { type: Number, required: true, min: 0, default: 0 },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "SafetyJobLeases",
    timestamps: true,
  }
);

export const SafetyJobLeaseModel: Model<ISafetyJobLease> =
  mongoose.models.SafetyJobLease ||
  mongoose.model<ISafetyJobLease>("SafetyJobLease", safetyJobLeaseSchema);
