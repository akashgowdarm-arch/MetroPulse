import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type FareAttributionMethod = "segment_seat_proportional" | "equal_party_split";
export type FarePolicyProvenance = "SIMULATED" | "AUTHORIZED_ESTIMATE";

export interface IFarePolicyVersion extends Document {
  versionTag: string;
  status: "active" | "archived";
  dataMode: PositioningDataMode;
  provenance: FarePolicyProvenance;
  isFictionalSimulationTariff: boolean;
  currency: "INR";
  vehicleCategory: "auto_rickshaw" | "electric_auto" | "shared_shuttle" | "van" | "cab";
  baseFarePaise: number;
  baseDistanceMeters: number;
  perKmRatePaise: number;
  perMinuteDurationPaise: number;
  sharedBaseFactorBps: number; // e.g., 7000 = 70% of solo base per shared rider pool adjustment
  attributionMethod: FareAttributionMethod;
  requireSavingsForRecommendation: boolean;
  assumptions: string[];
  effectiveFromUtc: Date;
  effectiveToUtc?: Date | null;
  updatedByAdminId?: Types.ObjectId | null;
  updateReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const farePolicyVersionSchema = new Schema<IFarePolicyVersion>(
  {
    versionTag: { type: String, required: true, trim: true, maxlength: 48 },
    status: {
      type: String,
      enum: ["active", "archived"],
      required: true,
      default: "active",
    },
    dataMode: {
      type: String,
      enum: ["SIMULATED", "REAL"],
      required: true,
      default: "SIMULATED",
    },
    provenance: {
      type: String,
      enum: ["SIMULATED", "AUTHORIZED_ESTIMATE"],
      required: true,
      default: "SIMULATED",
    },
    isFictionalSimulationTariff: { type: Boolean, required: true, default: true },
    currency: { type: String, enum: ["INR"], required: true, default: "INR" },
    vehicleCategory: {
      type: String,
      enum: ["auto_rickshaw", "electric_auto", "shared_shuttle", "van", "cab"],
      required: true,
      default: "auto_rickshaw",
    },
    baseFarePaise: { type: Number, required: true, min: 0, max: 100000 },
    baseDistanceMeters: { type: Number, required: true, min: 0, max: 20000 },
    perKmRatePaise: { type: Number, required: true, min: 0, max: 50000 },
    perMinuteDurationPaise: { type: Number, required: true, min: 0, max: 5000, default: 0 },
    sharedBaseFactorBps: { type: Number, required: true, min: 1000, max: 10000, default: 7500 },
    attributionMethod: {
      type: String,
      enum: ["segment_seat_proportional", "equal_party_split"],
      required: true,
      default: "segment_seat_proportional",
    },
    requireSavingsForRecommendation: { type: Boolean, required: true, default: true },
    assumptions: { type: [String], default: [] },
    effectiveFromUtc: { type: Date, required: true, default: () => new Date() },
    effectiveToUtc: { type: Date, default: null },
    updatedByAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    updateReason: { type: String, trim: true, maxlength: 300, default: null },
  },
  {
    collection: "FarePolicyVersions",
    timestamps: true,
  }
);

farePolicyVersionSchema.index({ versionTag: 1 }, { unique: true });
farePolicyVersionSchema.index({ dataMode: 1, status: 1, updatedAt: -1 });

export const FarePolicyVersionModel: Model<IFarePolicyVersion> =
  mongoose.models.FarePolicyVersion ||
  mongoose.model<IFarePolicyVersion>("FarePolicyVersion", farePolicyVersionSchema);
