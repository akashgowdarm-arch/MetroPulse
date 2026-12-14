import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface IDisruptionDelivery extends Document {
  eventKey: string;
  disruptionId: Types.ObjectId;
  disruptionVersion: number;
  dataMode: "SIMULATED" | "REAL";
  recipientUserId: Types.ObjectId;
  recipientRole: string;
  targetType:
    | "pooling_intent"
    | "pooling_proposal"
    | "ride_request"
    | "ride"
    | "commute_occurrence"
    | "positioning_commitment";
  targetId: Types.ObjectId;
  status: "pending" | "delivered" | "suppressed" | "failed";
  actionTaken: string;
  deliveredAtUtc?: Date | null;
  failureNote?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const disruptionDeliverySchema = new Schema<IDisruptionDelivery>(
  {
    eventKey: { type: String, required: true, unique: true, trim: true, maxlength: 180 },
    disruptionId: { type: Schema.Types.ObjectId, ref: "ServiceDisruption", required: true },
    disruptionVersion: { type: Number, required: true, min: 1 },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
    recipientUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    recipientRole: { type: String, required: true, trim: true, maxlength: 32 },
    targetType: {
      type: String,
      enum: [
        "pooling_intent",
        "pooling_proposal",
        "ride_request",
        "ride",
        "commute_occurrence",
        "positioning_commitment",
      ],
      required: true,
    },
    targetId: { type: Schema.Types.ObjectId, required: true },
    status: {
      type: String,
      enum: ["pending", "delivered", "suppressed", "failed"],
      required: true,
      default: "pending",
    },
    actionTaken: { type: String, required: true, trim: true, maxlength: 120 },
    deliveredAtUtc: { type: Date, default: null },
    failureNote: { type: String, trim: true, maxlength: 300, default: null },
  },
  { timestamps: true, collection: "DisruptionDeliveries" }
);

disruptionDeliverySchema.index({ disruptionId: 1, status: 1 });
disruptionDeliverySchema.index({ recipientUserId: 1, createdAt: -1 });

export const DisruptionDeliveryModel: Model<IDisruptionDelivery> =
  mongoose.models.DisruptionDelivery ||
  mongoose.model<IDisruptionDelivery>("DisruptionDelivery", disruptionDeliverySchema);
