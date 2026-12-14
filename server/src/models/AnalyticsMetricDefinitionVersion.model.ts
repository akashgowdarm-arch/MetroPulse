import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IMetricDefinitionItem {
  metricId: string;
  label: string;
  domain: string;
  formula: string;
  numeratorLabel: string;
  denominatorLabel: string;
  unit: string;
  cohort: string;
  applicableModes: Array<"SIMULATED" | "REAL">;
  minSampleCount: number;
  missingDataRule: string;
}

export interface IAnalyticsMetricDefinitionVersion extends Document {
  definitionVersionTag: string;
  active: boolean;
  timezoneDefault: "Asia/Kolkata";
  maxQueryDays: number;
  kAnonymityMin: number;
  definitions: IMetricDefinitionItem[];
  publishedAtUtc: Date;
  createdAt: Date;
  updatedAt: Date;
}

const metricDefinitionItemSchema = new Schema<IMetricDefinitionItem>(
  {
    metricId: { type: String, required: true, trim: true, maxlength: 80 },
    label: { type: String, required: true, trim: true, maxlength: 140 },
    domain: { type: String, required: true, trim: true, maxlength: 48 },
    formula: { type: String, required: true, trim: true, maxlength: 260 },
    numeratorLabel: { type: String, required: true, trim: true, maxlength: 120 },
    denominatorLabel: { type: String, required: true, trim: true, maxlength: 120 },
    unit: { type: String, required: true, trim: true, maxlength: 40 },
    cohort: { type: String, required: true, trim: true, maxlength: 160 },
    applicableModes: {
      type: [{ type: String, enum: ["SIMULATED", "REAL"] }],
      required: true,
    },
    minSampleCount: { type: Number, required: true, min: 0 },
    missingDataRule: { type: String, required: true, trim: true, maxlength: 220 },
  },
  { _id: false }
);

const analyticsMetricDefinitionVersionSchema =
  new Schema<IAnalyticsMetricDefinitionVersion>(
    {
      definitionVersionTag: {
        type: String,
        required: true,
        unique: true,
        trim: true,
        maxlength: 64,
      },
      active: { type: Boolean, required: true, default: true },
      timezoneDefault: {
        type: String,
        enum: ["Asia/Kolkata"],
        required: true,
        default: "Asia/Kolkata",
      },
      maxQueryDays: { type: Number, required: true, min: 7, max: 90, default: 90 },
      kAnonymityMin: { type: Number, required: true, min: 3, max: 20, default: 5 },
      definitions: { type: [metricDefinitionItemSchema], default: [] },
      publishedAtUtc: { type: Date, required: true, default: () => new Date() },
    },
    {
      collection: "AnalyticsMetricDefinitionVersions",
      timestamps: true,
    }
  );

analyticsMetricDefinitionVersionSchema.index({ active: 1, publishedAtUtc: -1 });

export const AnalyticsMetricDefinitionVersionModel: Model<IAnalyticsMetricDefinitionVersion> =
  mongoose.models.AnalyticsMetricDefinitionVersion ||
  mongoose.model<IAnalyticsMetricDefinitionVersion>(
    "AnalyticsMetricDefinitionVersion",
    analyticsMetricDefinitionVersionSchema
  );
