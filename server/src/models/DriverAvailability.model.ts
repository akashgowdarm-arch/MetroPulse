import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export type PositioningAvailabilityState =
  | "offline"
  | "available"
  | "repositioning"
  | "temporarily_unavailable";

export type PositioningDataMode = "SIMULATED" | "REAL";

export interface IDriverAvailability extends Document {
  driverProfileId: Types.ObjectId;
  userId: Types.ObjectId;
  status: PositioningAvailabilityState;
  dataMode: PositioningDataMode;
  activeVehicleId?: Types.ObjectId | null;
  declaredAvailableSeats: number;
  preferredStationCodes: string[];
  preferredZoneCodes: string[];
  maxDeadheadMeters: number;
  locationConsentGranted: boolean;
  locationConsentUpdatedAtUtc?: Date | null;
  onlineSinceUtc?: Date | null;
  lastHeartbeatUtc?: Date | null;
  expiresAtUtc?: Date | null;
  offlineReason?: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const driverAvailabilitySchema = new Schema<IDriverAvailability>(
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
    status: {
      type: String,
      enum: ["offline", "available", "repositioning", "temporarily_unavailable"],
      required: true,
      default: "offline",
    },
    dataMode: {
      type: String,
      enum: ["SIMULATED", "REAL"],
      required: true,
      default: "SIMULATED",
    },
    activeVehicleId: {
      type: Schema.Types.ObjectId,
      ref: "Vehicle",
      default: null,
    },
    declaredAvailableSeats: {
      type: Number,
      required: true,
      min: 0,
      max: 30,
      default: 0,
    },
    preferredStationCodes: {
      type: [String],
      default: [],
    },
    preferredZoneCodes: {
      type: [String],
      default: [],
    },
    maxDeadheadMeters: {
      type: Number,
      required: true,
      min: 500,
      max: 15000,
      default: 4500,
    },
    locationConsentGranted: {
      type: Boolean,
      required: true,
      default: false,
    },
    locationConsentUpdatedAtUtc: {
      type: Date,
      default: null,
    },
    onlineSinceUtc: {
      type: Date,
      default: null,
    },
    lastHeartbeatUtc: {
      type: Date,
      default: null,
    },
    expiresAtUtc: {
      type: Date,
      default: null,
    },
    offlineReason: {
      type: String,
      trim: true,
      maxlength: 200,
      default: null,
    },
    version: {
      type: Number,
      required: true,
      default: 1,
    },
  },
  {
    collection: "DriverAvailability",
    timestamps: true,
  }
);

driverAvailabilitySchema.index({ driverProfileId: 1 }, { unique: true });
driverAvailabilitySchema.index({ userId: 1 }, { unique: true });
driverAvailabilitySchema.index(
  { activeVehicleId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: ["available", "repositioning"] },
      activeVehicleId: { $type: "objectId" },
    },
  }
);
driverAvailabilitySchema.index({ dataMode: 1, status: 1, expiresAtUtc: 1 });

export const DriverAvailabilityModel: Model<IDriverAvailability> =
  mongoose.models.DriverAvailability ||
  mongoose.model<IDriverAvailability>(
    "DriverAvailability",
    driverAvailabilitySchema
  );
