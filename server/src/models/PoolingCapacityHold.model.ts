import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type CapacityHoldStatus = "committed" | "released" | "expired";

export interface IPoolingCapacityHold extends Document {
  proposalId: Types.ObjectId;
  poolKey: string;
  dataMode: PositioningDataMode;
  pickupZoneId: Types.ObjectId;
  pickupZoneCode: string;
  seatsReserved: number;
  intentIds: Types.ObjectId[];
  vehicleClassToken: string;
  status: CapacityHoldStatus;
  active: boolean;
  expiresAtUtc: Date;
  releasedAtUtc?: Date | null;
  releaseReason?: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const poolingCapacityHoldSchema = new Schema<IPoolingCapacityHold>(
  {
    proposalId: {
      type: Schema.Types.ObjectId,
      ref: "PoolingProposal",
      required: true,
    },
    poolKey: { type: String, required: true, trim: true, maxlength: 80 },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
    pickupZoneId: { type: Schema.Types.ObjectId, ref: "PickupZone", required: true },
    pickupZoneCode: { type: String, required: true, uppercase: true, trim: true },
    seatsReserved: { type: Number, required: true, min: 1, max: 12 },
    intentIds: {
      type: [{ type: Schema.Types.ObjectId, ref: "PoolingIntent" }],
      required: true,
    },
    vehicleClassToken: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
      default: "SIMULATED_AUTO_CLASS",
    },
    status: {
      type: String,
      enum: ["committed", "released", "expired"],
      required: true,
      default: "committed",
    },
    active: { type: Boolean, required: true, default: true },
    expiresAtUtc: { type: Date, required: true },
    releasedAtUtc: { type: Date, default: null },
    releaseReason: { type: String, trim: true, maxlength: 200, default: null },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "PoolingCapacityHolds",
    timestamps: true,
  }
);

poolingCapacityHoldSchema.index(
  { proposalId: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);
poolingCapacityHoldSchema.index(
  { intentIds: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);
poolingCapacityHoldSchema.index({ poolKey: 1, active: 1, expiresAtUtc: 1 });
poolingCapacityHoldSchema.index({ dataMode: 1, status: 1, expiresAtUtc: 1 });

export const PoolingCapacityHoldModel: Model<IPoolingCapacityHold> =
  mongoose.models.PoolingCapacityHold ||
  mongoose.model<IPoolingCapacityHold>(
    "PoolingCapacityHold",
    poolingCapacityHoldSchema
  );
