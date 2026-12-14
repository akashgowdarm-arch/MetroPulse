import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export interface IChatMessage extends Document {
  threadId: Types.ObjectId;
  rideId: Types.ObjectId;
  senderUserId: Types.ObjectId;
  senderRole: "passenger" | "driver";
  dataMode: PositioningDataMode;
  messageType: "text" | "preset";
  body: string;
  clientMessageId?: string | null;
  sentAtUtc: Date;
  retentionUntilUtc: Date;
  createdAt: Date;
}

const chatMessageSchema = new Schema<IChatMessage>(
  {
    threadId: { type: Schema.Types.ObjectId, ref: "ChatThread", required: true },
    rideId: { type: Schema.Types.ObjectId, ref: "Ride", required: true },
    senderUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    senderRole: { type: String, enum: ["passenger", "driver"], required: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    messageType: { type: String, enum: ["text", "preset"], required: true, default: "text" },
    body: { type: String, required: true, trim: true, maxlength: 500 },
    clientMessageId: { type: String, trim: true, maxlength: 80, default: null },
    sentAtUtc: { type: Date, required: true },
    retentionUntilUtc: { type: Date, required: true },
  },
  { timestamps: true, collection: "ChatMessages" }
);

chatMessageSchema.index({ threadId: 1, sentAtUtc: 1 });
chatMessageSchema.index(
  { threadId: 1, senderUserId: 1, clientMessageId: 1 },
  {
    unique: true,
    partialFilterExpression: { clientMessageId: { $type: "string" } },
  }
);
chatMessageSchema.index({ retentionUntilUtc: 1 }, { expireAfterSeconds: 0 });

export const ChatMessageModel: Model<IChatMessage> =
  mongoose.models.ChatMessage ||
  mongoose.model<IChatMessage>("ChatMessage", chatMessageSchema);
