import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export interface IPoolingCapacityPool extends Document {
  poolKey: string;
  pickupZoneId: Types.ObjectId;
  pickupZoneCode: string;
  dataMode: PositioningDataMode;
  activeReservedSeats: number;
  version: number;
  updatedAtUtc: Date;
}

const poolingCapacityPoolSchema = new Schema<IPoolingCapacityPool>(
  {
    poolKey: { type: String, required: true, trim: true, maxlength: 80 },
    pickupZoneId: { type: Schema.Types.ObjectId, ref: "PickupZone", required: true },
    pickupZoneCode: { type: String, required: true, uppercase: true, trim: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
    activeReservedSeats: { type: Number, required: true, min: 0, default: 0 },
    version: { type: Number, required: true, default: 0 },
    updatedAtUtc: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: "PoolingCapacityPools",
    timestamps: false,
  }
);

poolingCapacityPoolSchema.index({ poolKey: 1, dataMode: 1 }, { unique: true });

export const PoolingCapacityPoolModel: Model<IPoolingCapacityPool> =
  mongoose.models.PoolingCapacityPool ||
  mongoose.model<IPoolingCapacityPool>(
    "PoolingCapacityPool",
    poolingCapacityPoolSchema
  );
