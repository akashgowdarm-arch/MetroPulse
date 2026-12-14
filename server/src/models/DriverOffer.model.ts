import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type DriverOfferStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "expired"
  | "superseded"
  | "cancelled";

export interface IDriverOffer extends Document {
  offerCode: string;
  rideRequestId: Types.ObjectId;
  dataMode: PositioningDataMode;
  driverProfileId: Types.ObjectId;
  driverUserId: Types.ObjectId;
  vehicleId: Types.ObjectId;
  pickupStationCode: string;
  pickupZoneCode: string;
  requiredSeats: number;
  roundNumber: number;
  score: number;
  scoreBreakdown: {
    proximityComponent: number;
    seatFitComponent: number;
    commitmentAlignmentComponent: number;
  };
  reasonCodes: string[];
  straightLineDistanceMeters: number | null;
  status: DriverOfferStatus;
  active: boolean;
  expiresAtUtc: Date;
  respondedAtUtc?: Date | null;
  declineReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const driverOfferSchema = new Schema<IDriverOffer>(
  {
    offerCode: { type: String, required: true, unique: true, trim: true },
    rideRequestId: { type: Schema.Types.ObjectId, ref: "RideRequest", required: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    driverProfileId: { type: Schema.Types.ObjectId, ref: "DriverProfile", required: true },
    driverUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: "Vehicle", required: true },
    pickupStationCode: { type: String, required: true, uppercase: true, trim: true },
    pickupZoneCode: { type: String, required: true, uppercase: true, trim: true },
    requiredSeats: { type: Number, required: true, min: 1 },
    roundNumber: { type: Number, required: true, min: 1 },
    score: { type: Number, required: true },
    scoreBreakdown: {
      proximityComponent: { type: Number, required: true },
      seatFitComponent: { type: Number, required: true },
      commitmentAlignmentComponent: { type: Number, required: true },
    },
    reasonCodes: [{ type: String }],
    straightLineDistanceMeters: { type: Number, default: null },
    status: {
      type: String,
      enum: ["pending", "accepted", "declined", "expired", "superseded", "cancelled"],
      required: true,
      default: "pending",
    },
    active: { type: Boolean, required: true, default: true },
    expiresAtUtc: { type: Date, required: true },
    respondedAtUtc: { type: Date, default: null },
    declineReason: { type: String, trim: true, maxlength: 200, default: null },
  },
  { timestamps: true, collection: "DriverOffers" }
);

// Single active offer per ride request and per driver
driverOfferSchema.index(
  { rideRequestId: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);
driverOfferSchema.index(
  { driverProfileId: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);
driverOfferSchema.index({ driverUserId: 1, status: 1, expiresAtUtc: 1 });
driverOfferSchema.index({ active: 1, expiresAtUtc: 1 });

export const DriverOfferModel: Model<IDriverOffer> =
  mongoose.models.DriverOffer ||
  mongoose.model<IDriverOffer>("DriverOffer", driverOfferSchema);
