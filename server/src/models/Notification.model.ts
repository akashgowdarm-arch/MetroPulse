import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export interface INotification extends Document {
  userId: Types.ObjectId;
  dataMode: PositioningDataMode;
  isSimulated: boolean;
  category: "ride" | "offer" | "safety" | "system" | "commute" | "disruption";
  eventKey?: string | null;
  title: string;
  body: string;
  deepLink?: string | null;
  rideId?: Types.ObjectId | null;
  rideRequestId?: Types.ObjectId | null;
  readAtUtc?: Date | null;
  expiresAtUtc: Date;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    isSimulated: { type: Boolean, required: true, default: true },
    category: {
      type: String,
      enum: ["ride", "offer", "safety", "system", "commute", "disruption"],
      required: true,
      default: "ride",
    },
    eventKey: { type: String, trim: true, maxlength: 140, default: null },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    body: { type: String, required: true, trim: true, maxlength: 500 },
    deepLink: { type: String, trim: true, maxlength: 160, default: null },
    rideId: { type: Schema.Types.ObjectId, ref: "Ride", default: null },
    rideRequestId: { type: Schema.Types.ObjectId, ref: "RideRequest", default: null },
    readAtUtc: { type: Date, default: null },
    expiresAtUtc: { type: Date, required: true },
  },
  { timestamps: true, collection: "Notifications" }
);

notificationSchema.index({ userId: 1, readAtUtc: 1, createdAt: -1 });
notificationSchema.index(
  { userId: 1, eventKey: 1 },
  { unique: true, partialFilterExpression: { eventKey: { $type: "string" } } }
);
notificationSchema.index({ expiresAtUtc: 1 }, { expireAfterSeconds: 0 });

export const NotificationModel: Model<INotification> =
  mongoose.models.Notification ||
  mongoose.model<INotification>("Notification", notificationSchema);
