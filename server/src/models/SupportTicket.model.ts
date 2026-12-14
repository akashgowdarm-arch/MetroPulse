import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";
import type { SafetyReportStatus } from "./SafetyReport.model.js";

export interface ISupportTicket extends Document {
  ticketCode: string;
  dataMode: PositioningDataMode;
  ownerUserId: Types.ObjectId;
  ownerRole: "passenger" | "driver";
  rideId?: Types.ObjectId | null;
  category: "fare_question" | "app_connectivity" | "accessibility" | "account_help" | "other";
  subject: string;
  messagePlainText: string;
  status: SafetyReportStatus;
  publicResponses: Array<{
    authorRole: "reporter" | "admin";
    message: string;
    createdAtUtc: Date;
  }>;
  idempotencyKey?: string | null;
  retentionExpiresAtUtc: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const supportTicketSchema = new Schema<ISupportTicket>(
  {
    ticketCode: { type: String, required: true, unique: true, trim: true, maxlength: 48 },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    ownerRole: { type: String, enum: ["passenger", "driver"], required: true },
    rideId: { type: Schema.Types.ObjectId, ref: "Ride", default: null },
    category: {
      type: String,
      enum: ["fare_question", "app_connectivity", "accessibility", "account_help", "other"],
      required: true,
    },
    subject: { type: String, required: true, trim: true, maxlength: 140 },
    messagePlainText: { type: String, required: true, trim: true, maxlength: 1500 },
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
    idempotencyKey: { type: String, trim: true, maxlength: 120, default: null },
    retentionExpiresAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 180 * 86_400_000),
    },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "SupportTickets",
    timestamps: true,
  }
);

supportTicketSchema.index({ ownerUserId: 1, createdAt: -1 });
supportTicketSchema.index({ status: 1, createdAt: -1 });

export const SupportTicketModel: Model<ISupportTicket> =
  mongoose.models.SupportTicket ||
  mongoose.model<ISupportTicket>("SupportTicket", supportTicketSchema);
