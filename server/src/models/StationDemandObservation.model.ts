import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { DataMode } from "../types/provenance.js";

export type ObservationDirection =
  | "all"
  | "eastbound_whitefield"
  | "westbound_challaghatta";
export type ObservationCoverageState =
  | "complete"
  | "missing"
  | "delayed"
  | "incomplete"
  | "unmonitored";
export type ObservationStatus = "finalized" | "provisional" | "revised";
export type ServiceDayType = "monday" | "weekday" | "sunday" | "holiday";

/**
 * Validated Phase 5 demand observation schema.
 * Stores aligned 5-minute UTC demand observation windows paired with Asia/Kolkata calendar fields.
 * Missing/unobserved counts remain null (never coerced to 0).
 */
export interface IStationDemandObservation extends Document {
  stationId: Types.ObjectId;
  stationCode: string;
  corridorId: string;
  direction: ObservationDirection;
  windowStartUtc: Date;
  windowEndUtc: Date;
  bucketMinutes: 5 | 15 | 30;
  serviceDateIst: string;
  serviceDayType: ServiceDayType;
  localHourIst: number;
  localMinuteIst: number;
  dayOfWeekIst: number;
  dataMode: DataMode;
  targetUnit: "distinct_new_ride_requests";
  coverageState: ObservationCoverageState;
  observationStatus: ObservationStatus;
  actualRideRequestsCount?: number | null;
  availableDriversCount?: number | null;
  availableSeatsCount?: number | null;
  headwaySeconds?: number | null;
  scheduledArrivalsCount?: number | null;
  disruptionFlag: boolean;
  weatherCondition?: string | null;
  qualityFlags: string[];
  sourceId: string;
  sourceRecordId?: string | null;
  sourceDatasetVersion: string;
  observedAtUtc?: Date | null;
  availableAtUtc: Date;
  revision: number;
  importRunId?: string | null;
  dedupKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const stationDemandObservationSchema = new Schema<IStationDemandObservation>(
  {
    stationId: {
      type: Schema.Types.ObjectId,
      ref: "MetroStation",
      required: true,
    },
    stationCode: { type: String, required: true, uppercase: true, trim: true },
    corridorId: { type: String, required: true, trim: true },
    direction: {
      type: String,
      enum: ["all", "eastbound_whitefield", "westbound_challaghatta"],
      required: true,
      default: "all",
    },
    windowStartUtc: { type: Date, required: true },
    windowEndUtc: { type: Date, required: true },
    bucketMinutes: {
      type: Number,
      enum: [5, 15, 30],
      required: true,
      default: 5,
    },
    serviceDateIst: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    serviceDayType: {
      type: String,
      enum: ["monday", "weekday", "sunday", "holiday"],
      required: true,
    },
    localHourIst: { type: Number, required: true, min: 0, max: 23 },
    localMinuteIst: { type: Number, required: true, min: 0, max: 59 },
    dayOfWeekIst: { type: Number, required: true, min: 0, max: 6 },
    dataMode: {
      type: String,
      enum: ["LIVE", "SCHEDULED", "ESTIMATED", "HISTORICAL", "SIMULATED"],
      required: true,
    },
    targetUnit: {
      type: String,
      enum: ["distinct_new_ride_requests"],
      required: true,
      default: "distinct_new_ride_requests",
    },
    coverageState: {
      type: String,
      enum: ["complete", "missing", "delayed", "incomplete", "unmonitored"],
      required: true,
      default: "complete",
    },
    observationStatus: {
      type: String,
      enum: ["finalized", "provisional", "revised"],
      required: true,
      default: "finalized",
    },
    // Null represents missing/unobserved data — NEVER substitute missing with 0
    actualRideRequestsCount: { type: Number, min: 0, default: null },
    availableDriversCount: { type: Number, min: 0, default: null },
    availableSeatsCount: { type: Number, min: 0, default: null },
    headwaySeconds: { type: Number, min: 60, default: null },
    scheduledArrivalsCount: { type: Number, min: 0, default: null },
    disruptionFlag: { type: Boolean, required: true, default: false },
    weatherCondition: { type: String, trim: true, maxlength: 64, default: null },
    qualityFlags: { type: [String], default: [] },
    sourceId: {
      type: String,
      required: true,
      trim: true,
      default: "metropulse-internal",
    },
    sourceRecordId: { type: String, trim: true, default: null },
    sourceDatasetVersion: { type: String, required: true, trim: true },
    observedAtUtc: { type: Date, default: null },
    availableAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    revision: { type: Number, required: true, min: 1, default: 1 },
    importRunId: { type: String, trim: true, default: null },
    dedupKey: { type: String, required: true, trim: true },
  },
  {
    collection: "StationDemandObservations",
    timestamps: true,
  }
);

stationDemandObservationSchema.pre("validate", function ensureAlignedWindow(next) {
  if (this.windowStartUtc && this.windowEndUtc) {
    if (this.windowEndUtc.getTime() <= this.windowStartUtc.getTime()) {
      return next(new Error("windowEndUtc must be strictly after windowStartUtc."));
    }
  }
  if (
    this.coverageState === "missing" &&
    this.actualRideRequestsCount !== null &&
    this.actualRideRequestsCount !== undefined
  ) {
    return next(
      new Error("Missing coverageState must have null actualRideRequestsCount.")
    );
  }
  return next();
});

stationDemandObservationSchema.index({ dedupKey: 1 }, { unique: true });
stationDemandObservationSchema.index({
  stationId: 1,
  windowStartUtc: -1,
  dataMode: 1,
});
stationDemandObservationSchema.index({
  stationCode: 1,
  dataMode: 1,
  coverageState: 1,
  windowStartUtc: 1,
});
stationDemandObservationSchema.index({ importRunId: 1 });

export const StationDemandObservationModel: Model<IStationDemandObservation> =
  mongoose.models.StationDemandObservation ||
  mongoose.model<IStationDemandObservation>(
    "StationDemandObservation",
    stationDemandObservationSchema
  );
