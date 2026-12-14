import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";
import type { VehicleCategory } from "./Vehicle.model.js";

export type PoolingIntentState =
  | "open"
  | "proposed"
  | "committed"
  | "cancelled"
  | "expired";

export interface IPoolingIntent extends Document {
  passengerUserId: Types.ObjectId;
  dataMode: PositioningDataMode;
  corridorId: string;
  pickupStationId: Types.ObjectId;
  pickupStationCode: string;
  pickupZoneId: Types.ObjectId;
  pickupZoneCode: string;
  pickupPoint: {
    type: "Point";
    coordinates: [number, number];
  };
  destinationPoint: {
    type: "Point";
    coordinates: [number, number];
  };
  destinationDisplayArea: string;
  partySize: number;
  requestedDepartureUtc: Date;
  departureFlexMinutes: number;
  maxExtraDetourMinutes: number;
  maxExtraDetourMeters: number;
  sharingOptIn: boolean;
  preferredVehicleCategory?: VehicleCategory | null;
  accessibilityRequired: boolean;
  soloBaselineEstimate: {
    totalPaise: number | null;
    distanceMeters: number | null;
    durationMinutes: number | null;
    provenance: string;
    unavailableReason: string | null;
  };
  state: PoolingIntentState;
  active: boolean;
  intentVersion: number;
  sourceCommuteOccurrenceId?: Types.ObjectId | null;
  idempotencyKey?: string | null;
  expiresAtUtc: Date;
  cancelledAtUtc?: Date | null;
  cancelReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const geoPointSchema = new Schema(
  {
    type: { type: String, enum: ["Point"], required: true, default: "Point" },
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
  { _id: false }
);

const poolingIntentSchema = new Schema<IPoolingIntent>(
  {
    passengerUserId: {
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
    corridorId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
      default: "purple-indiranagar-whitefield",
    },
    pickupStationId: {
      type: Schema.Types.ObjectId,
      ref: "MetroStation",
      required: true,
    },
    pickupStationCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      maxlength: 24,
    },
    pickupZoneId: {
      type: Schema.Types.ObjectId,
      ref: "PickupZone",
      required: true,
    },
    pickupZoneCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      maxlength: 40,
    },
    pickupPoint: { type: geoPointSchema, required: true },
    destinationPoint: { type: geoPointSchema, required: true },
    destinationDisplayArea: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    partySize: { type: Number, required: true, min: 1, max: 4 },
    requestedDepartureUtc: { type: Date, required: true },
    departureFlexMinutes: { type: Number, required: true, min: 5, max: 30, default: 10 },
    maxExtraDetourMinutes: { type: Number, required: true, min: 0, max: 30, default: 10 },
    maxExtraDetourMeters: { type: Number, required: true, min: 0, max: 6000, default: 2500 },
    sharingOptIn: { type: Boolean, required: true, default: true },
    preferredVehicleCategory: {
      type: String,
      enum: ["auto_rickshaw", "electric_auto", "shared_shuttle", "van", "cab"],
      default: null,
    },
    accessibilityRequired: { type: Boolean, required: true, default: false },
    soloBaselineEstimate: {
      type: {
        totalPaise: { type: Number, default: null },
        distanceMeters: { type: Number, default: null },
        durationMinutes: { type: Number, default: null },
        provenance: { type: String, required: true, default: "UNAVAILABLE" },
        unavailableReason: { type: String, default: null },
      },
      _id: false,
      required: true,
    },
    state: {
      type: String,
      enum: ["open", "proposed", "committed", "cancelled", "expired"],
      required: true,
      default: "open",
    },
    active: { type: Boolean, required: true, default: true },
    intentVersion: { type: Number, required: true, default: 1 },
    sourceCommuteOccurrenceId: {
      type: Schema.Types.ObjectId,
      ref: "CommuteOccurrence",
      default: null,
    },
    idempotencyKey: { type: String, trim: true, maxlength: 96, default: null },
    expiresAtUtc: { type: Date, required: true },
    cancelledAtUtc: { type: Date, default: null },
    cancelReason: { type: String, trim: true, maxlength: 200, default: null },
  },
  {
    collection: "PoolingIntents",
    timestamps: true,
  }
);

poolingIntentSchema.index({ destinationPoint: "2dsphere" });
poolingIntentSchema.index({
  dataMode: 1,
  state: 1,
  pickupZoneCode: 1,
  requestedDepartureUtc: 1,
  expiresAtUtc: 1,
});
poolingIntentSchema.index({ passengerUserId: 1, active: 1, createdAt: -1 });
poolingIntentSchema.index(
  { passengerUserId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  }
);
poolingIntentSchema.index(
  { sourceCommuteOccurrenceId: 1 },
  {
    unique: true,
    partialFilterExpression: { sourceCommuteOccurrenceId: { $type: "objectId" } },
  }
);

export const PoolingIntentModel: Model<IPoolingIntent> =
  mongoose.models.PoolingIntent ||
  mongoose.model<IPoolingIntent>("PoolingIntent", poolingIntentSchema);
