import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export interface IPickupConfirmation extends Document {
  rideId: Types.ObjectId;
  rideParticipantId: Types.ObjectId;
  passengerUserId: Types.ObjectId;
  dataMode: PositioningDataMode;
  stage: "boarding";
  codeDigest: string;
  attemptCount: number;
  maxAttempts: number;
  lockoutUntilUtc?: Date | null;
  consumedAtUtc?: Date | null;
  verifiedByActorId?: Types.ObjectId | null;
  verifiedMethod?: "passenger_code" | "dual_party_support" | null;
  expiresAtUtc: Date;
  issuedAtUtc: Date;
  retentionUntilUtc: Date;
  createdAt: Date;
  updatedAt: Date;
}

const pickupConfirmationSchema = new Schema<IPickupConfirmation>(
  {
    rideId: { type: Schema.Types.ObjectId, ref: "Ride", required: true },
    rideParticipantId: { type: Schema.Types.ObjectId, ref: "RideParticipant", required: true },
    passengerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    stage: { type: String, enum: ["boarding"], required: true, default: "boarding" },
    codeDigest: { type: String, required: true },
    attemptCount: { type: Number, required: true, default: 0, min: 0 },
    maxAttempts: { type: Number, required: true, default: 5, min: 1 },
    lockoutUntilUtc: { type: Date, default: null },
    consumedAtUtc: { type: Date, default: null },
    verifiedByActorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    verifiedMethod: {
      type: String,
      enum: ["passenger_code", "dual_party_support"],
      default: null,
    },
    expiresAtUtc: { type: Date, required: true },
    issuedAtUtc: { type: Date, required: true },
    retentionUntilUtc: { type: Date, required: true },
  },
  { timestamps: true, collection: "PickupConfirmations" }
);

pickupConfirmationSchema.index(
  { rideId: 1, rideParticipantId: 1 },
  { unique: true }
);
pickupConfirmationSchema.index({ passengerUserId: 1, consumedAtUtc: 1 });
pickupConfirmationSchema.index({ retentionUntilUtc: 1 }, { expireAfterSeconds: 0 });

export const PickupConfirmationModel: Model<IPickupConfirmation> =
  mongoose.models.PickupConfirmation ||
  mongoose.model<IPickupConfirmation>("PickupConfirmation", pickupConfirmationSchema);
