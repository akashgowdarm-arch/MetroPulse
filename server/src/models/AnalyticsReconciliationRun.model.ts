import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface IAnalyticsReconciliationRun extends Document {
  runCode: string;
  triggerType: "worker" | "admin_dry_run" | "admin_execute";
  triggeredByUserId?: Types.ObjectId | null;
  reason: string;
  dataMode: "SIMULATED" | "REAL" | "ALL";
  windowStartUtc: Date;
  windowEndUtc: Date;
  bucketsScanned: number;
  bucketsRecomputed: number;
  staleSkipped: number;
  qualityIssuesRecorded: number;
  durationMs: number;
  status: "dry_run_preview" | "completed" | "failed" | "skipped_lease";
  errorMessage?: string | null;
  createdAtUtc: Date;
}

const analyticsReconciliationRunSchema =
  new Schema<IAnalyticsReconciliationRun>(
    {
      runCode: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        maxlength: 48,
      },
      triggerType: {
        type: String,
        enum: ["worker", "admin_dry_run", "admin_execute"],
        required: true,
      },
      triggeredByUserId: {
        type: Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },
      reason: { type: String, required: true, trim: true, maxlength: 240 },
      dataMode: {
        type: String,
        enum: ["SIMULATED", "REAL", "ALL"],
        required: true,
      },
      windowStartUtc: { type: Date, required: true },
      windowEndUtc: { type: Date, required: true },
      bucketsScanned: { type: Number, required: true, min: 0, default: 0 },
      bucketsRecomputed: { type: Number, required: true, min: 0, default: 0 },
      staleSkipped: { type: Number, required: true, min: 0, default: 0 },
      qualityIssuesRecorded: {
        type: Number,
        required: true,
        min: 0,
        default: 0,
      },
      durationMs: { type: Number, required: true, min: 0, default: 0 },
      status: {
        type: String,
        enum: ["dry_run_preview", "completed", "failed", "skipped_lease"],
        required: true,
      },
      errorMessage: { type: String, trim: true, maxlength: 300, default: null },
      createdAtUtc: { type: Date, required: true, default: () => new Date() },
    },
    {
      collection: "AnalyticsReconciliationRuns",
      timestamps: true,
    }
  );

analyticsReconciliationRunSchema.index({ createdAtUtc: -1 });
analyticsReconciliationRunSchema.index({ dataMode: 1, status: 1, createdAtUtc: -1 });

export const AnalyticsReconciliationRunModel: Model<IAnalyticsReconciliationRun> =
  mongoose.models.AnalyticsReconciliationRun ||
  mongoose.model<IAnalyticsReconciliationRun>(
    "AnalyticsReconciliationRun",
    analyticsReconciliationRunSchema
  );
