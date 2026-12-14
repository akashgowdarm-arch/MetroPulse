import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface ISafetyPreferences extends Document {
  userId: Types.ObjectId;
  lowDataModePreferred: boolean;
  defaultShareScope: "status_only" | "status_with_masked_vehicle";
  shareNoticeAcknowledgedAtUtc?: Date | null;
  safetyAlertsOptIn: boolean;
  updatedAtUtc: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const safetyPreferencesSchema = new Schema<ISafetyPreferences>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    lowDataModePreferred: { type: Boolean, required: true, default: false },
    defaultShareScope: {
      type: String,
      enum: ["status_only", "status_with_masked_vehicle"],
      required: true,
      default: "status_only",
    },
    shareNoticeAcknowledgedAtUtc: { type: Date, default: null },
    safetyAlertsOptIn: { type: Boolean, required: true, default: true },
    updatedAtUtc: { type: Date, required: true, default: () => new Date() },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "SafetyPreferences",
    timestamps: true,
  }
);

export const SafetyPreferencesModel: Model<ISafetyPreferences> =
  mongoose.models.SafetyPreferences ||
  mongoose.model<ISafetyPreferences>(
    "SafetyPreferences",
    safetyPreferencesSchema
  );
