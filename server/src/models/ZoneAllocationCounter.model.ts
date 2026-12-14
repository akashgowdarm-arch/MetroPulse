import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export interface IZoneAllocationCounter extends Document {
  zoneId: Types.ObjectId;
  zoneCode: string;
  dataMode: PositioningDataMode;
  activeCount: number;
  version: number;
  updatedAtUtc: Date;
}

const zoneAllocationCounterSchema = new Schema<IZoneAllocationCounter>(
  {
    zoneId: {
      type: Schema.Types.ObjectId,
      ref: "PickupZone",
      required: true,
    },
    zoneCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      maxlength: 40,
    },
    dataMode: {
      type: String,
      enum: ["SIMULATED", "REAL"],
      required: true,
    },
    activeCount: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    version: {
      type: Number,
      required: true,
      default: 0,
    },
    updatedAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
  },
  {
    collection: "ZoneAllocationCounters",
    timestamps: false,
  }
);

zoneAllocationCounterSchema.index({ zoneId: 1, dataMode: 1 }, { unique: true });

export const ZoneAllocationCounterModel: Model<IZoneAllocationCounter> =
  mongoose.models.ZoneAllocationCounter ||
  mongoose.model<IZoneAllocationCounter>(
    "ZoneAllocationCounter",
    zoneAllocationCounterSchema
  );
