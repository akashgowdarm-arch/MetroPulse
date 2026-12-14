import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export interface ICommutePolicyVersion extends Document {
  versionTag: string;
  dataMode: PositioningDataMode;
  status: "active" | "archived";
  allowRealOperationalCommutes: boolean;
  defaultHorizonDays: number;
  maxHorizonDays: number;
  maxTemplateValidityDays: number;
  matchingLeadMinutes: number;
  dispatchLeadMinutes: number;
  occurrenceReviewTtlMinutes: number;
  reminderLeadMinutes: number;
  maxWorkerRetries: number;
  workerBatchSize: number;
  workerLeaseSeconds: number;
  reverseDirectionMode: "planning_only" | "full_dispatch";
  supportedTimezones: string[];
  updatedByAdminId?: Types.ObjectId | null;
  updateReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const commutePolicyVersionSchema = new Schema<ICommutePolicyVersion>(
  {
    versionTag: { type: String, required: true, unique: true, trim: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    status: { type: String, enum: ["active", "archived"], required: true, default: "active" },
    allowRealOperationalCommutes: { type: Boolean, required: true, default: false },
    defaultHorizonDays: { type: Number, required: true, min: 7, max: 30, default: 14 },
    maxHorizonDays: { type: Number, required: true, min: 7, max: 30, default: 30 },
    maxTemplateValidityDays: { type: Number, required: true, min: 7, max: 180, default: 90 },
    matchingLeadMinutes: { type: Number, required: true, min: 15, max: 180, default: 45 },
    dispatchLeadMinutes: { type: Number, required: true, min: 5, max: 90, default: 20 },
    occurrenceReviewTtlMinutes: { type: Number, required: true, min: 10, max: 120, default: 30 },
    reminderLeadMinutes: { type: Number, required: true, min: 15, max: 180, default: 60 },
    maxWorkerRetries: { type: Number, required: true, min: 1, max: 10, default: 3 },
    workerBatchSize: { type: Number, required: true, min: 5, max: 100, default: 25 },
    workerLeaseSeconds: { type: Number, required: true, min: 15, max: 300, default: 60 },
    reverseDirectionMode: {
      type: String,
      enum: ["planning_only", "full_dispatch"],
      required: true,
      default: "planning_only",
    },
    supportedTimezones: { type: [String], required: true, default: ["Asia/Kolkata"] },
    updatedByAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    updateReason: { type: String, trim: true, maxlength: 240, default: null },
  },
  { timestamps: true, collection: "CommutePolicyVersions" }
);

commutePolicyVersionSchema.index(
  { dataMode: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "active" } }
);

export const CommutePolicyVersionModel: Model<ICommutePolicyVersion> =
  mongoose.models.CommutePolicyVersion ||
  mongoose.model<ICommutePolicyVersion>("CommutePolicyVersion", commutePolicyVersionSchema);
