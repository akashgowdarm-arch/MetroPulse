import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IDisruptionJobLease extends Document {
  leaseKey: string;
  holderId: string;
  leasedUntilUtc: Date;
  lastHeartbeatUtc: Date;
  lastRunAtUtc?: Date | null;
  lastSummary?: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

const disruptionJobLeaseSchema = new Schema<IDisruptionJobLease>(
  {
    leaseKey: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
    holderId: { type: String, required: true, trim: true, maxlength: 120 },
    leasedUntilUtc: { type: Date, required: true },
    lastHeartbeatUtc: { type: Date, required: true },
    lastRunAtUtc: { type: Date, default: null },
    lastSummary: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true, collection: "DisruptionJobLeases" }
);

export const DisruptionJobLeaseModel: Model<IDisruptionJobLease> =
  mongoose.models.DisruptionJobLease ||
  mongoose.model<IDisruptionJobLease>("DisruptionJobLease", disruptionJobLeaseSchema);
