import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type SafetyAssistanceCategory =
  | "emergency_guidance"
  | "pickup_concern"
  | "unsafe_behavior"
  | "medical_urgent"
  | "other";

export type SafetyAssistanceOutcome =
  | "local_drill_recorded"
  | "static_guidance_only"
  | "external_disabled";

export type SafetyAssistanceStatus = "recorded" | "acknowledged_locally" | "resolved";

export interface ISafetyAssistanceEvent extends Document {
  eventCode: string;
  dataMode: PositioningDataMode;
  isSimulated: boolean;
  actorUserId: Types.ObjectId;
  actorRole: "passenger" | "driver";
  rideId?: Types.ObjectId | null;
  participantId?: Types.ObjectId | null;
  category: SafetyAssistanceCategory;
  channelOutcome: SafetyAssistanceOutcome;
  status: SafetyAssistanceStatus;
  locationConsentGranted: boolean;
  coarseStationCode?: string | null;
  notePlainText?: string | null;
  idempotencyKey?: string | null;
  resolvedAtUtc?: Date | null;
  resolutionNote?: string | null;
  retentionExpiresAtUtc: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const safetyAssistanceEventSchema = new Schema<ISafetyAssistanceEvent>(
  {
    eventCode: { type: String, required: true, unique: true, trim: true, maxlength: 48 },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    isSimulated: { type: Boolean, required: true, default: true },
    actorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    actorRole: { type: String, enum: ["passenger", "driver"], required: true },
    rideId: { type: Schema.Types.ObjectId, ref: "Ride", default: null },
    participantId: { type: Schema.Types.ObjectId, ref: "RideParticipant", default: null },
    category: {
      type: String,
      enum: ["emergency_guidance", "pickup_concern", "unsafe_behavior", "medical_urgent", "other"],
      required: true,
    },
    channelOutcome: {
      type: String,
      enum: ["local_drill_recorded", "static_guidance_only", "external_disabled"],
      required: true,
      default: "local_drill_recorded",
    },
    status: {
      type: String,
      enum: ["recorded", "acknowledged_locally", "resolved"],
      required: true,
      default: "recorded",
    },
    locationConsentGranted: { type: Boolean, required: true, default: false },
    coarseStationCode: { type: String, uppercase: true, trim: true, maxlength: 24, default: null },
    notePlainText: { type: String, trim: true, maxlength: 280, default: null },
    idempotencyKey: { type: String, trim: true, maxlength: 120, default: null },
    resolvedAtUtc: { type: Date, default: null },
    resolutionNote: { type: String, trim: true, maxlength: 240, default: null },
    retentionExpiresAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 90 * 86_400_000),
    },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "SafetyAssistanceEvents",
    timestamps: true,
  }
);

safetyAssistanceEventSchema.index({ actorUserId: 1, createdAt: -1 });
safetyAssistanceEventSchema.index({ rideId: 1, status: 1 });
safetyAssistanceEventSchema.index({ retentionExpiresAtUtc: 1 }, { expireAfterSeconds: 0 });

export const SafetyAssistanceEventModel: Model<ISafetyAssistanceEvent> =
  mongoose.models.SafetyAssistanceEvent ||
  mongoose.model<ISafetyAssistanceEvent>(
    "SafetyAssistanceEvent",
    safetyAssistanceEventSchema
  );
