import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type TripShareGrantStatus = "active" | "revoked" | "expired" | "terminated";
export type TripShareScope = "status_only" | "masked_vehicle" | "pickup_station_label";

export interface ITripShareGrant extends Document {
  shareCode: string;
  dataMode: PositioningDataMode;
  rideId: Types.ObjectId;
  ownerUserId: Types.ObjectId;
  ownerRole: "passenger" | "driver";
  participantId?: Types.ObjectId | null;
  trustedContactId?: Types.ObjectId | null;
  trustedContactNickname?: string | null;
  tokenDigest: string;
  tokenKeyVersion: string;
  scopes: TripShareScope[];
  status: TripShareGrantStatus;
  active: boolean;
  consentGrantedAtUtc: Date;
  expiresAtUtc: Date;
  terminalGraceEndsAtUtc?: Date | null;
  revokedAtUtc?: Date | null;
  revokeReason?: string | null;
  terminatedAtUtc?: Date | null;
  terminatedReason?: string | null;
  lastViewedAtUtc?: Date | null;
  viewCount: number;
  retentionExpiresAtUtc: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const tripShareGrantSchema = new Schema<ITripShareGrant>(
  {
    shareCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 48,
    },
    dataMode: {
      type: String,
      enum: ["SIMULATED", "REAL"],
      required: true,
      default: "SIMULATED",
    },
    rideId: {
      type: Schema.Types.ObjectId,
      ref: "Ride",
      required: true,
    },
    ownerUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    ownerRole: {
      type: String,
      enum: ["passenger", "driver"],
      required: true,
    },
    participantId: {
      type: Schema.Types.ObjectId,
      ref: "RideParticipant",
      default: null,
    },
    trustedContactId: {
      type: Schema.Types.ObjectId,
      ref: "TrustedContact",
      default: null,
    },
    trustedContactNickname: { type: String, trim: true, maxlength: 60, default: null },
    tokenDigest: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 128,
    },
    tokenKeyVersion: { type: String, required: true, trim: true, default: "v1" },
    scopes: {
      type: [{ type: String, enum: ["status_only", "masked_vehicle", "pickup_station_label"] }],
      required: true,
      default: ["status_only"],
    },
    status: {
      type: String,
      enum: ["active", "revoked", "expired", "terminated"],
      required: true,
      default: "active",
    },
    active: { type: Boolean, required: true, default: true },
    consentGrantedAtUtc: { type: Date, required: true },
    expiresAtUtc: { type: Date, required: true },
    terminalGraceEndsAtUtc: { type: Date, default: null },
    revokedAtUtc: { type: Date, default: null },
    revokeReason: { type: String, trim: true, maxlength: 180, default: null },
    terminatedAtUtc: { type: Date, default: null },
    terminatedReason: { type: String, trim: true, maxlength: 180, default: null },
    lastViewedAtUtc: { type: Date, default: null },
    viewCount: { type: Number, required: true, min: 0, default: 0 },
    retentionExpiresAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 30 * 86_400_000),
    },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "TripShareGrants",
    timestamps: true,
  }
);

tripShareGrantSchema.index({active:1,status:1,expiresAtUtc:1});
tripShareGrantSchema.index({active:1,status:1,terminalGraceEndsAtUtc:1});
tripShareGrantSchema.index({ ownerUserId: 1, rideId: 1, active: 1 });
tripShareGrantSchema.index({ rideId: 1, status: 1, expiresAtUtc: 1 });
tripShareGrantSchema.index({ trustedContactId: 1, active: 1 });
tripShareGrantSchema.index({ retentionExpiresAtUtc: 1 }, { expireAfterSeconds: 0 });

export const TripShareGrantModel: Model<ITripShareGrant> =
  mongoose.models.TripShareGrant ||
  mongoose.model<ITripShareGrant>("TripShareGrant", tripShareGrantSchema);
