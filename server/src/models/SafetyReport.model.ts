import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type SafetyReportCategory =
  | "vehicle_mismatch"
  | "harassment"
  | "unsafe_pickup"
  | "inappropriate_messages"
  | "accessibility_concern"
  | "service_issue"
  | "other";

export type SafetyReportStatus =
  | "submitted"
  | "under_review"
  | "awaiting_information"
  | "resolved"
  | "closed"
  | "withdrawn";

export interface ISafetyReport extends Document {
  reportCode: string;
  dataMode: PositioningDataMode;
  reporterUserId: Types.ObjectId;
  reporterRole: "passenger" | "driver";
  rideId?: Types.ObjectId | null;
  operatorId?: Types.ObjectId | null;
  category: SafetyReportCategory;
  summaryTitle: string;
  descriptionPlainText: string;
  status: SafetyReportStatus;
  escalated: boolean;
  assignedAdminId?: Types.ObjectId | null;
  internalNotes: Array<{
    authorAdminId: Types.ObjectId;
    note: string;
    createdAtUtc: Date;
  }>;
  publicResponses: Array<{
    authorRole: "reporter" | "admin";
    message: string;
    createdAtUtc: Date;
  }>;
  statusHistory: Array<{
    fromStatus: string;
    toStatus: SafetyReportStatus;
    actorRole: string;
    reason: string;
    atUtc: Date;
  }>;
  evidenceAttachmentAvailable: boolean;
  idempotencyKey?: string | null;
  retentionExpiresAtUtc: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const safetyReportSchema = new Schema<ISafetyReport>(
  {
    reportCode: { type: String, required: true, unique: true, trim: true, maxlength: 48 },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    reporterUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    reporterRole: { type: String, enum: ["passenger", "driver"], required: true },
    rideId: { type: Schema.Types.ObjectId, ref: "Ride", default: null },
    operatorId: { type: Schema.Types.ObjectId, ref: "MobilityOperator", default: null },
    category: {
      type: String,
      enum: [
        "vehicle_mismatch",
        "harassment",
        "unsafe_pickup",
        "inappropriate_messages",
        "accessibility_concern",
        "service_issue",
        "other",
      ],
      required: true,
    },
    summaryTitle: { type: String, required: true, trim: true, maxlength: 140 },
    descriptionPlainText: { type: String, required: true, trim: true, maxlength: 1500 },
    status: {
      type: String,
      enum: [
        "submitted",
        "under_review",
        "awaiting_information",
        "resolved",
        "closed",
        "withdrawn",
      ],
      required: true,
      default: "submitted",
    },
    escalated: { type: Boolean, required: true, default: false },
    assignedAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    internalNotes: {
      type: [
        new Schema(
          {
            authorAdminId: { type: Schema.Types.ObjectId, ref: "User", required: true },
            note: { type: String, required: true, trim: true, maxlength: 600 },
            createdAtUtc: { type: Date, required: true },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    publicResponses: {
      type: [
        new Schema(
          {
            authorRole: { type: String, enum: ["reporter", "admin"], required: true },
            message: { type: String, required: true, trim: true, maxlength: 600 },
            createdAtUtc: { type: Date, required: true },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    statusHistory: {
      type: [
        new Schema(
          {
            fromStatus: { type: String, required: true },
            toStatus: { type: String, required: true },
            actorRole: { type: String, required: true },
            reason: { type: String, required: true, trim: true, maxlength: 240 },
            atUtc: { type: Date, required: true },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    evidenceAttachmentAvailable: { type: Boolean, required: true, default: false },
    idempotencyKey: { type: String, trim: true, maxlength: 120, default: null },
    retentionExpiresAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 180 * 86_400_000),
    },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "SafetyReports",
    timestamps: true,
  }
);

safetyReportSchema.index({ reporterUserId: 1, createdAt: -1 });
safetyReportSchema.index({ status: 1, escalated: -1, createdAt: -1 });
safetyReportSchema.index({ operatorId: 1, category: 1, createdAt: -1 });

export const SafetyReportModel: Model<ISafetyReport> =
  mongoose.models.SafetyReport ||
  mongoose.model<ISafetyReport>("SafetyReport", safetyReportSchema);
