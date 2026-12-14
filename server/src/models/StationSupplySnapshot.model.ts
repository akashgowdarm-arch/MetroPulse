import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type SupplyCoverageStatus = "observed_population" | "partial" | "unknown";

export interface IStationSupplySnapshot extends Document {
  stationId: Types.ObjectId;
  stationCode: string;
  horizonMinutes: 5 | 15 | 30;
  windowStartUtc: Date;
  asOfUtc: Date;
  dataMode: PositioningDataMode;
  presentVehicles: number;
  presentSeats: number;
  incomingCommittedVehicles: number;
  incomingCommittedSeats: number;
  excludedStaleCount: number;
  excludedUnverifiedCount: number;
  excludedUncertainLocationCount: number;
  coverageStatus: SupplyCoverageStatus;
  coverageNote: string;
  comparableDemandRequests?: number | null;
  demandPredictionInterval?: {
    low80: number | null;
    high80: number | null;
  } | null;
  demandProvenance: string;
  estimatedRequestServingCapacity?: number | null;
  demandGapRequests?: number | null;
  unit: string;
  computedAtUtc: Date;
}

const stationSupplySnapshotSchema = new Schema<IStationSupplySnapshot>(
  {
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
    horizonMinutes: {
      type: Number,
      enum: [5, 15, 30],
      required: true,
    },
    windowStartUtc: {
      type: Date,
      required: true,
    },
    asOfUtc: {
      type: Date,
      required: true,
    },
    dataMode: {
      type: String,
      enum: ["SIMULATED", "REAL"],
      required: true,
    },
    presentVehicles: {
      type: Number,
      required: true,
      min: 0,
    },
    presentSeats: {
      type: Number,
      required: true,
      min: 0,
    },
    incomingCommittedVehicles: {
      type: Number,
      required: true,
      min: 0,
    },
    incomingCommittedSeats: {
      type: Number,
      required: true,
      min: 0,
    },
    excludedStaleCount: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    excludedUnverifiedCount: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    excludedUncertainLocationCount: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    coverageStatus: {
      type: String,
      enum: ["observed_population", "partial", "unknown"],
      required: true,
    },
    coverageNote: {
      type: String,
      required: true,
      maxlength: 280,
    },
    comparableDemandRequests: {
      type: Number,
      default: null,
    },
    demandPredictionInterval: {
      type: {
        low80: { type: Number, default: null },
        high80: { type: Number, default: null },
      },
      _id: false,
      default: null,
    },
    demandProvenance: {
      type: String,
      required: true,
      maxlength: 40,
      default: "UNAVAILABLE",
    },
    estimatedRequestServingCapacity: {
      type: Number,
      default: null,
    },
    demandGapRequests: {
      type: Number,
      default: null,
    },
    unit: {
      type: String,
      required: true,
      default: "requests_vs_estimated_service_capacity",
      maxlength: 80,
    },
    computedAtUtc: {
      type: Date,
      required: true,
    },
  },
  {
    collection: "StationSupplySnapshots",
    timestamps: false,
  }
);

stationSupplySnapshotSchema.index(
  { stationCode: 1, horizonMinutes: 1, windowStartUtc: 1, dataMode: 1 },
  { unique: true }
);
stationSupplySnapshotSchema.index({ dataMode: 1, horizonMinutes: 1, computedAtUtc: -1 });

export const StationSupplySnapshotModel: Model<IStationSupplySnapshot> =
  mongoose.models.StationSupplySnapshot ||
  mongoose.model<IStationSupplySnapshot>(
    "StationSupplySnapshot",
    stationSupplySnapshotSchema
  );
