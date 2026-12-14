import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export type ForecastModelStatus =
  | "candidate"
  | "validated"
  | "active"
  | "retired"
  | "failed";

export interface IForecastModelRecord extends Document {
  modelVersion: string;
  algorithm: string;
  dataMode: "SIMULATED" | "REAL";
  datasetId: string;
  featureSchemaVersion: string;
  artifactSha256: string;
  status: ForecastModelStatus;
  realOperationalEligible: boolean;
  metricsSummary: Record<string, unknown>;
  registeredAtUtc: Date;
  activatedAtUtc?: Date | null;
  activatedByAdminId?: Types.ObjectId | null;
  activationReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const forecastModelRecordSchema = new Schema<IForecastModelRecord>(
  {
    modelVersion: { type: String, required: true, trim: true },
    algorithm: { type: String, required: true, trim: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
    datasetId: { type: String, required: true, trim: true },
    featureSchemaVersion: { type: String, required: true, trim: true },
    artifactSha256: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: ["candidate", "validated", "active", "retired", "failed"],
      required: true,
      default: "validated",
    },
    realOperationalEligible: { type: Boolean, required: true, default: false },
    metricsSummary: { type: Schema.Types.Mixed, default: {} },
    registeredAtUtc: { type: Date, required: true },
    activatedAtUtc: { type: Date, default: null },
    activatedByAdminId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    activationReason: { type: String, trim: true, maxlength: 400, default: null },
  },
  {
    collection: "ForecastModels",
    timestamps: true,
  }
);

forecastModelRecordSchema.index({ modelVersion: 1 }, { unique: true });
forecastModelRecordSchema.index({ dataMode: 1, status: 1 });

export const ForecastModelRecordModel: Model<IForecastModelRecord> =
  mongoose.models.ForecastModelRecord ||
  mongoose.model<IForecastModelRecord>(
    "ForecastModelRecord",
    forecastModelRecordSchema
  );
