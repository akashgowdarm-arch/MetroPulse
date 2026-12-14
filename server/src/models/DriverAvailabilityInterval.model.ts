import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type {
  PositioningAvailabilityState,
  PositioningDataMode,
} from "./DriverAvailability.model.js";

export type DriverAvailabilityIntervalState = Exclude<
  PositioningAvailabilityState,
  "offline"
>;

export interface IDriverAvailabilityInterval extends Document {
  driverProfileId: Types.ObjectId;
  userId: Types.ObjectId;
  operatorId?: Types.ObjectId | null;
  vehicleId?: Types.ObjectId | null;
  dataMode: PositioningDataMode;
  status: DriverAvailabilityIntervalState;
  startedAtUtc: Date;
  endedAtUtc?: Date | null;
  expiresAtUtc: Date;
  endReason?: string | null;
  active: boolean;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const driverAvailabilityIntervalSchema = new Schema<IDriverAvailabilityInterval>(
  {
    driverProfileId: {
      type: Schema.Types.ObjectId,
      ref: "DriverProfile",
      required: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    operatorId: {
      type: Schema.Types.ObjectId,
      ref: "MobilityOperator",
      default: null,
    },
    vehicleId: {
      type: Schema.Types.ObjectId,
      ref: "Vehicle",
      default: null,
    },
    dataMode: {
      type: String,
      enum: ["SIMULATED", "REAL"],
      required: true,
      default: "SIMULATED",
    },
    status: {
      type: String,
      enum: ["available", "repositioning", "temporarily_unavailable"],
      required: true,
    },
    startedAtUtc: { type: Date, required: true },
    endedAtUtc: { type: Date, default: null },
    expiresAtUtc: { type: Date, required: true },
    endReason: { type: String, trim: true, maxlength: 160, default: null },
    active: { type: Boolean, required: true, default: true },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "DriverAvailabilityIntervals",
    timestamps: true,
  }
);

driverAvailabilityIntervalSchema.index({
  driverProfileId: 1,
  dataMode: 1,
  startedAtUtc: -1,
});
driverAvailabilityIntervalSchema.index({
  operatorId: 1,
  dataMode: 1,
  startedAtUtc: -1,
});
driverAvailabilityIntervalSchema.index({
  driverProfileId: 1,
  active: 1,
});
driverAvailabilityIntervalSchema.index({
  active: 1,
  expiresAtUtc: 1,
});

export const DriverAvailabilityIntervalModel: Model<IDriverAvailabilityInterval> =
  mongoose.models.DriverAvailabilityInterval ||
  mongoose.model<IDriverAvailabilityInterval>(
    "DriverAvailabilityInterval",
    driverAvailabilityIntervalSchema
  );
