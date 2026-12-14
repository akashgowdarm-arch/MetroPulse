import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type DriverLocationSource = "gps" | "manual_fallback" | "simulated";

export interface IDriverCurrentLocation extends Document {
  driverProfileId: Types.ObjectId;
  userId: Types.ObjectId;
  dataMode: PositioningDataMode;
  location: {
    type: "Point";
    coordinates: [number, number]; // [longitude, latitude]
  };
  accuracyMeters?: number | null;
  source: DriverLocationSource;
  manualStationCode?: string | null;
  capturedAtUtc: Date;
  receivedAtUtc: Date;
  expiresAtUtc: Date;
  speedEstimateMps?: number | null;
  isUncertain: boolean;
  qualityReason?: string | null;
  lastClientSequence?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

const driverCurrentLocationSchema = new Schema<IDriverCurrentLocation>(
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
    dataMode: {
      type: String,
      enum: ["SIMULATED", "REAL"],
      required: true,
      default: "SIMULATED",
    },
    location: {
      type: {
        type: String,
        enum: ["Point"],
        required: true,
        default: "Point",
      },
      coordinates: {
        type: [Number],
        required: true,
        validate: {
          validator: (coords: number[]) =>
            Array.isArray(coords) &&
            coords.length === 2 &&
            Number.isFinite(coords[0]) &&
            Number.isFinite(coords[1]) &&
            coords[0] >= -180 &&
            coords[0] <= 180 &&
            coords[1] >= -90 &&
            coords[1] <= 90,
          message: "GeoJSON coordinates must be valid [longitude, latitude].",
        },
      },
    },
    accuracyMeters: {
      type: Number,
      min: 0,
      max: 50000,
      default: null,
    },
    source: {
      type: String,
      enum: ["gps", "manual_fallback", "simulated"],
      required: true,
      default: "gps",
    },
    manualStationCode: {
      type: String,
      uppercase: true,
      trim: true,
      maxlength: 24,
      default: null,
    },
    capturedAtUtc: {
      type: Date,
      required: true,
    },
    receivedAtUtc: {
      type: Date,
      required: true,
    },
    expiresAtUtc: {
      type: Date,
      required: true,
    },
    speedEstimateMps: {
      type: Number,
      min: 0,
      default: null,
    },
    isUncertain: {
      type: Boolean,
      required: true,
      default: false,
    },
    qualityReason: {
      type: String,
      trim: true,
      maxlength: 160,
      default: null,
    },
    lastClientSequence: {
      type: Number,
      min: 0,
      default: null,
    },
  },
  {
    collection: "DriverCurrentLocations",
    timestamps: true,
  }
);

driverCurrentLocationSchema.index({ location: "2dsphere" });
driverCurrentLocationSchema.index({ driverProfileId: 1 }, { unique: true });
driverCurrentLocationSchema.index({ userId: 1 }, { unique: true });
driverCurrentLocationSchema.index({ dataMode: 1, expiresAtUtc: 1 });

export const DriverCurrentLocationModel: Model<IDriverCurrentLocation> =
  mongoose.models.DriverCurrentLocation ||
  mongoose.model<IDriverCurrentLocation>(
    "DriverCurrentLocation",
    driverCurrentLocationSchema
  );
