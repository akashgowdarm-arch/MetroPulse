import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type {
  DisruptionLifecycleState,
  DisruptionVerificationStatus,
} from "./ServiceDisruption.model.js";

export interface IDisruptionRevision extends Document {
  disruptionId: Types.ObjectId;
  disruptionCode: string;
  revisionNumber: number;
  lifecycleState: DisruptionLifecycleState;
  verificationStatus: DisruptionVerificationStatus;
  changeType:
    | "ingested"
    | "updated"
    | "reviewed"
    | "published"
    | "resolved"
    | "expired"
    | "withdrawn"
    | "superseded"
    | "conflict_resolved";
  changedFields: string[];
  actorUserId?: Types.ObjectId | null;
  actorRole: string;
  reason: string;
  snapshotDigest: string;
  createdAt: Date;
  updatedAt: Date;
}

const disruptionRevisionSchema = new Schema<IDisruptionRevision>(
  {
    disruptionId: { type: Schema.Types.ObjectId, ref: "ServiceDisruption", required: true },
    disruptionCode: { type: String, required: true, trim: true, maxlength: 40 },
    revisionNumber: { type: Number, required: true, min: 1 },
    lifecycleState: { type: String, required: true, trim: true, maxlength: 40 },
    verificationStatus: { type: String, required: true, trim: true, maxlength: 40 },
    changeType: {
      type: String,
      enum: [
        "ingested",
        "updated",
        "reviewed",
        "published",
        "resolved",
        "expired",
        "withdrawn",
        "superseded",
        "conflict_resolved",
      ],
      required: true,
    },
    changedFields: { type: [String], default: [] },
    actorUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    actorRole: { type: String, required: true, trim: true, maxlength: 40, default: "system" },
    reason: { type: String, required: true, trim: true, maxlength: 400 },
    snapshotDigest: { type: String, required: true, trim: true, maxlength: 64 },
  },
  { timestamps: true, collection: "DisruptionRevisions" }
);

disruptionRevisionSchema.index({ disruptionId: 1, revisionNumber: 1 }, { unique: true });

export const DisruptionRevisionModel: Model<IDisruptionRevision> =
  mongoose.models.DisruptionRevision ||
  mongoose.model<IDisruptionRevision>("DisruptionRevision", disruptionRevisionSchema);
