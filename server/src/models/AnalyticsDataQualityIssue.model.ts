import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IAnalyticsDataQualityIssue extends Document {
  dedupKey: string;
  dataMode: "SIMULATED" | "REAL";
  issueType:
    | "negative_duration"
    | "missing_event_pair"
    | "missing_fare_coverage"
    | "open_stale_interval"
    | "unattributed_operator_record"
    | "mixed_provenance_excluded"
    | "zero_real_observations"
    | "unverified_zone_capacity";
  severity: "info" | "warning" | "high";
  sourceCollection: string;
  sampleCount: number;
  summary: string;
  firstSeenAtUtc: Date;
  lastSeenAtUtc: Date;
  resolved: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const analyticsDataQualityIssueSchema =
  new Schema<IAnalyticsDataQualityIssue>(
    {
      dedupKey: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        maxlength: 140,
      },
      dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
      issueType: {
        type: String,
        enum: [
          "negative_duration",
          "missing_event_pair",
          "missing_fare_coverage",
          "open_stale_interval",
          "unattributed_operator_record",
          "mixed_provenance_excluded",
          "zero_real_observations",
          "unverified_zone_capacity",
        ],
        required: true,
      },
      severity: {
        type: String,
        enum: ["info", "warning", "high"],
        required: true,
        default: "warning",
      },
      sourceCollection: { type: String, required: true, trim: true, maxlength: 64 },
      sampleCount: { type: Number, required: true, min: 0, default: 0 },
      summary: { type: String, required: true, trim: true, maxlength: 320 },
      firstSeenAtUtc: { type: Date, required: true },
      lastSeenAtUtc: { type: Date, required: true },
      resolved: { type: Boolean, required: true, default: false },
    },
    {
      collection: "AnalyticsDataQualityIssues",
      timestamps: true,
    }
  );

analyticsDataQualityIssueSchema.index({ dataMode: 1, resolved: 1, lastSeenAtUtc: -1 });

export const AnalyticsDataQualityIssueModel: Model<IAnalyticsDataQualityIssue> =
  mongoose.models.AnalyticsDataQualityIssue ||
  mongoose.model<IAnalyticsDataQualityIssue>(
    "AnalyticsDataQualityIssue",
    analyticsDataQualityIssueSchema
  );
