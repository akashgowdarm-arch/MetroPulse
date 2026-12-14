import mongoose, { Schema, type Document, type Model } from "mongoose";
import type { DataMode } from "../types/provenance.js";

export type DisruptionAdapterType =
  | "authorized_feed"
  | "manual_reviewed"
  | "deterministic_simulation"
  | "unavailable";

export type DisruptionAuthorityLevel =
  | "official_partner"
  | "official_reviewed_manual"
  | "internal_simulation"
  | "unknown";

export type DisruptionPollOutcome = "ok" | "disabled" | "unavailable" | "error";

export interface IDisruptionSource extends Document {
  sourceKey: string;
  adapterType: DisruptionAdapterType;
  publisher: string;
  authorityLevel: DisruptionAuthorityLevel;
  defaultDataMode: "SIMULATED" | "REAL";
  defaultProvenance: DataMode;
  licenseSummary: string;
  termsNote: string;
  coverageScope: string;
  expectedFreshnessMinutes: number;
  enabled: boolean;
  pollingEnabled: boolean;
  allowedHostnames: string[];
  lastPolledAtUtc?: Date | null;
  lastPollOutcome: DisruptionPollOutcome;
  lastPollErrorCode?: string | null;
  lastPollMessage?: string | null;
  consecutiveFailures: number;
  limitations: string[];
  createdAt: Date;
  updatedAt: Date;
}

const disruptionSourceSchema = new Schema<IDisruptionSource>(
  {
    sourceKey: { type: String, required: true, unique: true, trim: true, maxlength: 80 },
    adapterType: {
      type: String,
      enum: ["authorized_feed", "manual_reviewed", "deterministic_simulation", "unavailable"],
      required: true,
    },
    publisher: { type: String, required: true, trim: true, maxlength: 160 },
    authorityLevel: {
      type: String,
      enum: ["official_partner", "official_reviewed_manual", "internal_simulation", "unknown"],
      required: true,
    },
    defaultDataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
    defaultProvenance: {
      type: String,
      enum: ["LIVE", "SCHEDULED", "ESTIMATED", "HISTORICAL", "SIMULATED"],
      required: true,
    },
    licenseSummary: { type: String, required: true, trim: true, maxlength: 240 },
    termsNote: { type: String, required: true, trim: true, maxlength: 400 },
    coverageScope: { type: String, required: true, trim: true, maxlength: 240 },
    expectedFreshnessMinutes: { type: Number, required: true, min: 1, max: 1440, default: 60 },
    enabled: { type: Boolean, required: true, default: true },
    pollingEnabled: { type: Boolean, required: true, default: false },
    allowedHostnames: { type: [String], default: [] },
    lastPolledAtUtc: { type: Date, default: null },
    lastPollOutcome: {
      type: String,
      enum: ["ok", "disabled", "unavailable", "error"],
      required: true,
      default: "disabled",
    },
    lastPollErrorCode: { type: String, trim: true, maxlength: 80, default: null },
    lastPollMessage: { type: String, trim: true, maxlength: 300, default: null },
    consecutiveFailures: { type: Number, required: true, min: 0, default: 0 },
    limitations: { type: [String], default: [] },
  },
  { timestamps: true, collection: "DisruptionSources" }
);

disruptionSourceSchema.index({ adapterType: 1, enabled: 1 });

export const DisruptionSourceModel: Model<IDisruptionSource> =
  mongoose.models.DisruptionSource ||
  mongoose.model<IDisruptionSource>("DisruptionSource", disruptionSourceSchema);
