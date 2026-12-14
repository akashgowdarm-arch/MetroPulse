import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type SafetyDeliveryStatus =
  | "unavailable"
  | "local_only"
  | "simulated"
  | "queued"
  | "accepted_by_provider"
  | "delivered"
  | "failed"
  | "expired"
  | "unknown";

export interface ISafetyDelivery extends Document {
  deliveryKey: string;
  assistanceEventId: Types.ObjectId;
  ownerUserId: Types.ObjectId;
  dataMode: PositioningDataMode;
  channel: "in_app_drill" | "sms_disabled" | "email_disabled";
  trustedContactId?: Types.ObjectId | null;
  destinationMasked: string;
  purpose: "assistance_preview" | "report_ack";
  status: SafetyDeliveryStatus;
  attemptCount: number;
  nextAttemptAtUtc?: Date | null;
  consentGrantedAtUtc?: Date | null;
  expiresAtUtc: Date;
  providerReceiptRef?: string | null;
  errorCode?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const safetyDeliverySchema = new Schema<ISafetyDelivery>(
  {
    deliveryKey: { type: String, required: true, unique: true, trim: true, maxlength: 180 },
    assistanceEventId: {
      type: Schema.Types.ObjectId,
      ref: "SafetyAssistanceEvent",
      required: true,
    },
    ownerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    channel: {
      type: String,
      enum: ["in_app_drill", "sms_disabled", "email_disabled"],
      required: true,
    },
    trustedContactId: {
      type: Schema.Types.ObjectId,
      ref: "TrustedContact",
      default: null,
    },
    destinationMasked: { type: String, required: true, trim: true, maxlength: 80 },
    purpose: {
      type: String,
      enum: ["assistance_preview", "report_ack"],
      required: true,
      default: "assistance_preview",
    },
    status: {
      type: String,
      enum: [
        "unavailable",
        "local_only",
        "simulated",
        "queued",
        "accepted_by_provider",
        "delivered",
        "failed",
        "expired",
        "unknown",
      ],
      required: true,
      default: "unavailable",
    },
    attemptCount: { type: Number, required: true, min: 0, default: 0 },
    nextAttemptAtUtc: { type: Date, default: null },
    consentGrantedAtUtc: { type: Date, default: null },
    expiresAtUtc: { type: Date, required: true },
    providerReceiptRef: { type: String, trim: true, maxlength: 120, default: null },
    errorCode: { type: String, trim: true, maxlength: 80, default: null },
  },
  {
    collection: "SafetyDeliveries",
    timestamps: true,
  }
);

safetyDeliverySchema.index({createdAt:1},{expireAfterSeconds:90*86400});
safetyDeliverySchema.index({ assistanceEventId: 1, createdAt: -1 });
safetyDeliverySchema.index({ status: 1, nextAttemptAtUtc: 1, expiresAtUtc: 1 });

export const SafetyDeliveryModel: Model<ISafetyDelivery> =
  mongoose.models.SafetyDelivery ||
  mongoose.model<ISafetyDelivery>("SafetyDelivery", safetyDeliverySchema);
