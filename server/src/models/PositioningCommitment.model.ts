import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type CommitmentStatus = "active" | "arrived" | "cancelled" | "expired";

export interface IPositioningCommitment extends Document {
  driverProfileId: Types.ObjectId;
  userId: Types.ObjectId;
  recommendationId: Types.ObjectId;
  stationId: Types.ObjectId;
  stationCode: string;
  zoneId: Types.ObjectId;
  zoneCode: string;
  horizonMinutes: 5 | 15 | 30;
  dataMode: PositioningDataMode;
  status: CommitmentStatus;
  active: boolean;
  allocatedSeats: number;
  idempotencyKey?: string | null;
  acceptedAtUtc: Date;
  expiresAtUtc: Date;
  cooldownUntilUtc: Date;
  arrivalReportedAtUtc?: Date | null;
  arrivalVerifiedNearZone?: boolean | null;
  cancelledAtUtc?: Date | null;
  cancelReason?: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const positioningCommitmentSchema = new Schema<IPositioningCommitment>(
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
    recommendationId: {
      type: Schema.Types.ObjectId,
      ref: "PositioningRecommendation",
      required: true,
    },
    stationId: {
      type: Schema.Types.ObjectId,
      ref: "MetroStation",
      required: true,
    },
    stationCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      maxlength: 24,
    },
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
    horizonMinutes: {
      type: Number,
      enum: [5, 15, 30],
      required: true,
    },
    dataMode: {
      type: String,
      enum: ["SIMULATED", "REAL"],
      required: true,
    },
    status: {
      type: String,
      enum: ["active", "arrived", "cancelled", "expired"],
      required: true,
      default: "active",
    },
    active: {
      type: Boolean,
      required: true,
      default: true,
    },
    allocatedSeats: {
      type: Number,
      required: true,
      min: 1,
      max: 30,
    },
    idempotencyKey: {
      type: String,
      trim: true,
      maxlength: 96,
      default: null,
    },
    acceptedAtUtc: { type: Date, required: true },
    expiresAtUtc: { type: Date, required: true },
    cooldownUntilUtc: { type: Date, required: true },
    arrivalReportedAtUtc: { type: Date, default: null },
    arrivalVerifiedNearZone: { type: Boolean, default: null },
    cancelledAtUtc: { type: Date, default: null },
    cancelReason: { type: String, trim: true, maxlength: 200, default: null },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "PositioningCommitments",
    timestamps: true,
  }
);

// Enforces at most one active positioning commitment per driver on standalone MongoDB.
positioningCommitmentSchema.index(
  { driverProfileId: 1 },
  {
    unique: true,
    partialFilterExpression: { active: true },
  }
);

positioningCommitmentSchema.index(
  { driverProfileId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  }
);

positioningCommitmentSchema.index({ zoneId: 1, dataMode: 1, active: 1, expiresAtUtc: 1 });
positioningCommitmentSchema.index({ stationCode: 1, dataMode: 1, active: 1, expiresAtUtc: 1 });
positioningCommitmentSchema.index({ userId: 1, createdAt: -1 });

export const PositioningCommitmentModel: Model<IPositioningCommitment> =
  mongoose.models.PositioningCommitment ||
  mongoose.model<IPositioningCommitment>(
    "PositioningCommitment",
    positioningCommitmentSchema
  );
