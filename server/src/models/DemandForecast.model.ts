import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { DataMode, FreshnessStatus } from "../types/provenance.js";

export type DemandCategory = "low" | "moderate" | "high" | "surge" | "unknown";
export type ForecastDataQualityStatus =
  | "complete"
  | "partial_lags"
  | "cold_start"
  | "unavailable";

export interface IDemandForecast extends Document {
  stationId: Types.ObjectId;
  stationCode: string;
  corridorId: string;
  originUtc: Date;
  targetWindowEndUtc: Date;
  horizonMinutes: 5 | 15 | 30;
  expectedRequests: number;
  lowerBound: number;
  upperBound: number;
  unit: "expected_new_ride_requests";
  demandCategory: DemandCategory;
  dataMode: DataMode;
  dataQualityStatus: ForecastDataQualityStatus;
  freshnessStatus: FreshnessStatus;
  modelVersion: string;
  algorithm: string;
  datasetId: string;
  featureSchemaVersion: string;
  sourceRefs: string[];
  explanationDrivers: string[];
  disruptionContext?: {
    disruptionFlagApplied: boolean;
    activeDisruptionCodes: string[];
    limitationNote?: string | null;
  } | null;
  intervalAvailable: boolean;
  computedAtUtc: Date;
  validUntilUtc: Date;
  expiresAtUtc: Date;
  createdAt: Date;
  updatedAt: Date;
}

const demandForecastSchema = new Schema<IDemandForecast>(
  {
    stationId: {
      type: Schema.Types.ObjectId,
      ref: "MetroStation",
      required: true,
    },
    stationCode: { type: String, required: true, uppercase: true, trim: true },
    corridorId: { type: String, required: true, trim: true },
    originUtc: { type: Date, required: true },
    targetWindowEndUtc: { type: Date, required: true },
    horizonMinutes: { type: Number, enum: [5, 15, 30], required: true },
    expectedRequests: { type: Number, required: true, min: 0 },
    lowerBound: { type: Number, required: true, min: 0 },
    upperBound: { type: Number, required: true, min: 0 },
    unit: {
      type: String,
      enum: ["expected_new_ride_requests"],
      required: true,
      default: "expected_new_ride_requests",
    },
    demandCategory: {
      type: String,
      enum: ["low", "moderate", "high", "surge", "unknown"],
      required: true,
    },
    dataMode: {
      type: String,
      enum: ["LIVE", "SCHEDULED", "ESTIMATED", "HISTORICAL", "SIMULATED"],
      required: true,
    },
    dataQualityStatus: {
      type: String,
      enum: ["complete", "partial_lags", "cold_start", "unavailable"],
      required: true,
      default: "complete",
    },
    freshnessStatus: {
      type: String,
      enum: ["fresh", "stale", "expired", "unknown"],
      required: true,
      default: "fresh",
    },
    modelVersion: { type: String, required: true, trim: true },
    algorithm: { type: String, required: true, trim: true },
    datasetId: { type: String, required: true, trim: true },
    featureSchemaVersion: { type: String, required: true, trim: true },
    sourceRefs: { type: [String], default: [] },
    explanationDrivers: { type: [String], default: [] },
    disruptionContext: {
      type: {
        disruptionFlagApplied: { type: Boolean, default: false },
        activeDisruptionCodes: { type: [String], default: [] },
        limitationNote: { type: String, trim: true, maxlength: 260, default: null },
      },
      default: null,
      _id: false,
    },
    intervalAvailable: { type: Boolean, required: true, default: false },
    computedAtUtc: { type: Date, required: true, default: () => new Date() },
    validUntilUtc: { type: Date, required: true },
    expiresAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 30 * 86_400_000),
    },
  },
  {
    collection: "DemandForecasts",
    timestamps: true,
  }
);

demandForecastSchema.index(
  {
    stationId: 1,
    originUtc: 1,
    horizonMinutes: 1,
    modelVersion: 1,
    dataMode: 1,
  },
  { unique: true }
);
demandForecastSchema.index({
  stationCode: 1,
  dataMode: 1,
  horizonMinutes: 1,
  originUtc: -1,
});
demandForecastSchema.index({
  corridorId: 1,
  dataMode: 1,
  horizonMinutes: 1,
  validUntilUtc: -1,
});
demandForecastSchema.index({ expiresAtUtc: 1 }, { expireAfterSeconds: 0 });

export const DemandForecastModel: Model<IDemandForecast> =
  mongoose.models.DemandForecast ||
  mongoose.model<IDemandForecast>("DemandForecast", demandForecastSchema);
