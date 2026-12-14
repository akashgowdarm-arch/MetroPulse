import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { CommuteLegLabel, CommuteRidePreference } from "./ScheduledCommute.model.js";

export type CommuteExceptionType = "skip" | "override";

export interface ICommuteException extends Document {
  scheduledCommuteId: Types.ObjectId;
  passengerUserId: Types.ObjectId;
  localDate: string;
  legLabel: CommuteLegLabel;
  exceptionType: CommuteExceptionType;
  overrideLocalTimeHHMM?: string | null;
  overrideDepartureFlexMinutes?: number | null;
  overrideDestinationPoint?: {
    type: "Point";
    coordinates: [number, number];
  } | null;
  overrideDestinationDisplayArea?: string | null;
  overrideRidePreference?: CommuteRidePreference | null;
  reason?: string | null;
  actorRole: "passenger" | "admin" | "system";
  createdAt: Date;
  updatedAt: Date;
}

const geoPointSchema = new Schema(
  {
    type: { type: String, enum: ["Point"], required: true, default: "Point" },
    coordinates: { type: [Number], required: true },
  },
  { _id: false }
);

const commuteExceptionSchema = new Schema<ICommuteException>(
  {
    scheduledCommuteId: { type: Schema.Types.ObjectId, ref: "ScheduledCommute", required: true },
    passengerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    localDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    legLabel: {
      type: String,
      enum: ["morning", "evening", "custom"],
      required: true,
      default: "morning",
    },
    exceptionType: { type: String, enum: ["skip", "override"], required: true },
    overrideLocalTimeHHMM: {
      type: String,
      match: /^([01]\d|2[0-3]):[0-5]\d$/,
      default: null,
    },
    overrideDepartureFlexMinutes: { type: Number, min: 5, max: 30, default: null },
    overrideDestinationPoint: { type: geoPointSchema, default: null },
    overrideDestinationDisplayArea: { type: String, trim: true, maxlength: 80, default: null },
    overrideRidePreference: {
      type: String,
      enum: ["solo", "shared", "either"],
      default: null,
    },
    reason: { type: String, trim: true, maxlength: 200, default: null },
    actorRole: { type: String, enum: ["passenger", "admin", "system"], required: true, default: "passenger" },
  },
  { timestamps: true, collection: "CommuteExceptions" }
);

commuteExceptionSchema.index(
  { scheduledCommuteId: 1, localDate: 1, legLabel: 1 },
  { unique: true }
);
commuteExceptionSchema.index({ passengerUserId: 1, localDate: 1 });

export const CommuteExceptionModel: Model<ICommuteException> =
  mongoose.models.CommuteException ||
  mongoose.model<ICommuteException>("CommuteException", commuteExceptionSchema);
