import mongoose, { Schema, type Document, type Model } from "mongoose";
import type { DataMode } from "../types/provenance.js";

export type AnalyticsScopeType = "driver" | "operator" | "system" | "station";
export type AnalyticsGranularity = "day" | "week";
export type AnalyticsMetricStatus =
  | "available"
  | "partial"
  | "unavailable"
  | "suppressed"
  | "stale";

export interface IAnalyticsRollup extends Document {
  canonicalKey: string;
  metricVersion: string;
  scopeType: AnalyticsScopeType;
  scopeId: string;
  dataMode: "SIMULATED" | "REAL";
  provenance: DataMode;
  granularity: AnalyticsGranularity;
  windowStartUtc: Date;
  windowEndUtc: Date;
  serviceDateIst: string;
  timezone: "Asia/Kolkata";
  corridorId: string;
  stationCode?: string | null;
  horizonMinutes?: 5 | 15 | 30 | null;
  distinctSubjectsCount: number;
  suppressed: boolean;
  status: AnalyticsMetricStatus;
  numerators: Record<string, number>;
  denominators: Record<string, number>;
  gauges: Record<string, number | null>;
  qualityWarnings: string[];
  sourceWatermarkUtc: Date;
  computedAtUtc: Date;
  workerOwnerToken?: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const analyticsRollupSchema = new Schema<IAnalyticsRollup>(
  {
    canonicalKey: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 220,
    },
    metricVersion: { type: String, required: true, trim: true, maxlength: 64 },
    scopeType: {
      type: String,
      enum: ["driver", "operator", "system", "station"],
      required: true,
    },
    scopeId: { type: String, required: true, trim: true, maxlength: 80 },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
    provenance: {
      type: String,
      enum: ["LIVE", "SCHEDULED", "ESTIMATED", "HISTORICAL", "SIMULATED"],
      required: true,
    },
    granularity: { type: String, enum: ["day", "week"], required: true },
    windowStartUtc: { type: Date, required: true },
    windowEndUtc: { type: Date, required: true },
    serviceDateIst: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    timezone: { type: String, enum: ["Asia/Kolkata"], default: "Asia/Kolkata" },
    corridorId: {
      type: String,
      required: true,
      default: "purple-indiranagar-whitefield",
    },
    stationCode: { type: String, uppercase: true, trim: true, default: null },
    horizonMinutes: { type: Number, enum: [5, 15, 30], default: null },
    distinctSubjectsCount: { type: Number, required: true, min: 0, default: 0 },
    suppressed: { type: Boolean, required: true, default: false },
    status: {
      type: String,
      enum: ["available", "partial", "unavailable", "suppressed", "stale"],
      required: true,
      default: "available",
    },
    numerators: { type: Schema.Types.Mixed, default: {} },
    denominators: { type: Schema.Types.Mixed, default: {} },
    gauges: { type: Schema.Types.Mixed, default: {} },
    qualityWarnings: { type: [String], default: [] },
    sourceWatermarkUtc: { type: Date, required: true },
    computedAtUtc: { type: Date, required: true },
    workerOwnerToken: { type: String, trim: true, maxlength: 96, default: null },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "AnalyticsRollups",
    timestamps: true,
  }
);

analyticsRollupSchema.index({
  scopeType: 1,
  scopeId: 1,
  dataMode: 1,
  granularity: 1,
  windowStartUtc: -1,
});
analyticsRollupSchema.index({
  dataMode: 1,
  granularity: 1,
  serviceDateIst: -1,
  stationCode: 1,
});

export const AnalyticsRollupModel: Model<IAnalyticsRollup> =
  mongoose.models.AnalyticsRollup ||
  mongoose.model<IAnalyticsRollup>("AnalyticsRollup", analyticsRollupSchema);
