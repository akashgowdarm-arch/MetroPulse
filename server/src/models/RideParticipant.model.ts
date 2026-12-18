import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type RideParticipantStatus =
  | "expected"
  | "boarded"
  | "dropped_off"
  | "cancelled"
  | "no_show";

export interface IRideParticipant extends Document {
  rideId: Types.ObjectId;
  rideRequestId: Types.ObjectId;
  passengerUserId: Types.ObjectId;
  intentId?: Types.ObjectId | null;
  dataMode: PositioningDataMode;
  partySize: number;
  coarseDestinationLabel: string;
  dropoffPoint: {
    type: "Point";
    coordinates: [number, number];
  } | null;
  dropoffStopIndex: number;
  estimatedFarePaise: number;
  soloComparablePaise: number | null;
  status: RideParticipantStatus;
  active: boolean;
  confirmedAtUtc: Date;
  boardedAtUtc?: Date | null;
  droppedOffAtUtc?: Date | null;
  cancelledAtUtc?: Date | null;
  noShowAtUtc?: Date | null;
  terminalReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const rideParticipantSchema = new Schema<IRideParticipant>(
  {
    rideId: { type: Schema.Types.ObjectId, ref: "Ride", required: true },
    rideRequestId: { type: Schema.Types.ObjectId, ref: "RideRequest", required: true },
    passengerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    intentId: { type: Schema.Types.ObjectId, ref: "PoolingIntent", default: null },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    partySize: { type: Number, required: true, min: 1, max: 4 },
    coarseDestinationLabel: { type: String, required: true, trim: true, maxlength: 120 },
    dropoffPoint: {
      type: new Schema(
        { type: { type: String, enum: ["Point"], required: true }, coordinates: { type: [Number], required: true } },
        { _id: false }
      ),
      default: null,
    },
    dropoffStopIndex: { type: Number, required: true, min: 1 },
    estimatedFarePaise: { type: Number, required: true, min: 0 },
    soloComparablePaise: { type: Number, default: null },
    status: {
      type: String,
      enum: ["expected", "boarded", "dropped_off", "cancelled", "no_show"],
      required: true,
      default: "expected",
    },
    active: { type: Boolean, required: true, default: true },
    confirmedAtUtc: { type: Date, required: true },
    boardedAtUtc: { type: Date, default: null },
    droppedOffAtUtc: { type: Date, default: null },
    cancelledAtUtc: { type: Date, default: null },
    noShowAtUtc: { type: Date, default: null },
    terminalReason: { type: String, trim: true, maxlength: 240, default: null },
  },
  { timestamps: true, collection: "RideParticipants" }
);

rideParticipantSchema.index({ rideId: 1, passengerUserId: 1 }, { unique: true });
// Guarantees at most one active RideParticipant membership per passenger
rideParticipantSchema.index(
  { passengerUserId: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);
rideParticipantSchema.index({ passengerUserId: 1, createdAt: -1 });
rideParticipantSchema.index({ rideId: 1, status: 1 });

export const RideParticipantModel: Model<IRideParticipant> =
  mongoose.models.RideParticipant ||
  mongoose.model<IRideParticipant>("RideParticipant", rideParticipantSchema);
