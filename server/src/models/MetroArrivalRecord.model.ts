import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { DataMode } from "../types/provenance.js";

export type CorridorDirection = "eastbound_whitefield" | "westbound_challaghatta";

export interface IMetroArrivalRecord extends Document {
  stationId: Types.ObjectId;
  stationCode: string;
  direction: CorridorDirection;
  serviceDateIst: string;
  serviceId: string;
  scheduledTimeUtc?: Date | null;
  estimatedTimeUtc?: Date | null;
  observedTimeUtc?: Date | null;
  headwaySeconds: number;
  providerId: string;
  dataMode: DataMode;
  confidence?: number | null;
  freshnessExpiresAtUtc: Date;
  ingestionRunId: string;
  dedupKey: string;
  sourceMetadata: Record<string, unknown>;
  createdAt: Date;
}

const metroArrivalRecordSchema = new Schema<IMetroArrivalRecord>(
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
    },
    direction: {
      type: String,
      enum: ["eastbound_whitefield", "westbound_challaghatta"],
      required: true,
    },
    serviceDateIst: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    serviceId: {
      type: String,
      required: true,
    },
    scheduledTimeUtc: { type: Date, default: null },
    estimatedTimeUtc: { type: Date, default: null },
    observedTimeUtc: { type: Date, default: null },
    headwaySeconds: {
      type: Number,
      required: true,
      min: 60,
    },
    providerId: {
      type: String,
      required: true,
    },
    dataMode: {
      type: String,
      enum: ["LIVE", "SCHEDULED", "ESTIMATED", "HISTORICAL", "SIMULATED"],
      required: true,
    },
    confidence: {
      type: Number,
      min: 0,
      max: 1,
      default: null,
    },
    freshnessExpiresAtUtc: {
      type: Date,
      required: true,
    },
    ingestionRunId: {
      type: String,
      required: true,
    },
    dedupKey: {
      type: String,
      required: true,
    },
    sourceMetadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
  },
  {
    collection: "MetroArrivalRecords",
    timestamps: { createdAt: true, updatedAt: false },
  }
);

metroArrivalRecordSchema.index(
  { providerId: 1, dataMode: 1, dedupKey: 1 },
  { unique: true }
);
metroArrivalRecordSchema.index({
  stationId: 1,
  direction: 1,
  serviceDateIst: 1,
  dataMode: 1,
});
metroArrivalRecordSchema.index(
  { freshnessExpiresAtUtc: 1 },
  { expireAfterSeconds: 2_592_000 } // Retain 30 days past freshness expiry
);

export const MetroArrivalRecordModel: Model<IMetroArrivalRecord> =
  mongoose.models.MetroArrivalRecord ||
  mongoose.model<IMetroArrivalRecord>(
    "MetroArrivalRecord",
    metroArrivalRecordSchema
  );
