import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export interface IChatThread extends Document {
  rideId: Types.ObjectId;
  driverUserId: Types.ObjectId;
  passengerUserId: Types.ObjectId;
  dataMode: PositioningDataMode;
  status: "open" | "closed";
  closedAtUtc?: Date | null;
  retentionUntilUtc: Date;
  createdAt: Date;
  updatedAt: Date;
}

const chatThreadSchema = new Schema<IChatThread>(
  {
    rideId: { type: Schema.Types.ObjectId, ref: "Ride", required: true },
    driverUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    passengerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    status: { type: String, enum: ["open", "closed"], required: true, default: "open" },
    closedAtUtc: { type: Date, default: null },
    retentionUntilUtc: { type: Date, required: true },
  },
  { timestamps: true, collection: "ChatThreads" }
);

// Private 1-on-1 driver-to-party channel per ride so co-riders never inspect each other's messages
chatThreadSchema.index({ rideId: 1, passengerUserId: 1 }, { unique: true });
chatThreadSchema.index({ passengerUserId: 1, status: 1 });
chatThreadSchema.index({ driverUserId: 1, status: 1 });
chatThreadSchema.index({ retentionUntilUtc: 1 }, { expireAfterSeconds: 0 });

export const ChatThreadModel: Model<IChatThread> =
  mongoose.models.ChatThread || mongoose.model<IChatThread>("ChatThread", chatThreadSchema);
