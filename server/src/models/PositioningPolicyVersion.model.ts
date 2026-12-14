import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface IPositioningPolicyWeights {
  demandGap: number;
  zoneQuality: number;
  capacityHeadroom: number;
  travelPenalty: number;
  stayPutBias: number;
}

export interface IPositioningPolicyVersion extends Document {
  versionTag: string;
  status: "active" | "archived";
  allowRealOperationalPositioning: boolean;
  weights: IPositioningPolicyWeights;
  heartbeatTtlSeconds: number;
  locationTtlSeconds: number;
  recommendationTtlSeconds: number;
  commitmentTtlSeconds: number;
  cooldownSeconds: number;
  maxDeadheadMeters: number;
  stationCaptureRadiusMeters: number;
  assumedRequestsServedPerVehicle15m: number | null;
  validatedForRealOperations: boolean;
  simulatedZoneDefaultCapacity: number;
  maxZoneShareRatio: number;
  updatedByAdminId?: Types.ObjectId | null;
  updateReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const positioningPolicyVersionSchema = new Schema<IPositioningPolicyVersion>(
  {
    versionTag: {
      type: String,
      required: true,
      trim: true,
      maxlength: 48,
    },
    status: {
      type: String,
      enum: ["active", "archived"],
      required: true,
      default: "active",
    },
    allowRealOperationalPositioning: {
      type: Boolean,
      required: true,
      default: false,
    },
    weights: {
      type: {
        demandGap: { type: Number, required: true, min: 0, max: 1, default: 0.45 },
        zoneQuality: { type: Number, required: true, min: 0, max: 1, default: 0.2 },
        capacityHeadroom: { type: Number, required: true, min: 0, max: 1, default: 0.2 },
        travelPenalty: { type: Number, required: true, min: 0, max: 1, default: 0.15 },
        stayPutBias: { type: Number, required: true, min: 0, max: 1, default: 0.08 },
      },
      _id: false,
      required: true,
    },
    heartbeatTtlSeconds: {
      type: Number,
      required: true,
      min: 30,
      max: 600,
      default: 90,
    },
    locationTtlSeconds: {
      type: Number,
      required: true,
      min: 30,
      max: 600,
      default: 120,
    },
    recommendationTtlSeconds: {
      type: Number,
      required: true,
      min: 60,
      max: 900,
      default: 300,
    },
    commitmentTtlSeconds: {
      type: Number,
      required: true,
      min: 120,
      max: 1800,
      default: 900,
    },
    cooldownSeconds: {
      type: Number,
      required: true,
      min: 60,
      max: 1800,
      default: 480,
    },
    maxDeadheadMeters: {
      type: Number,
      required: true,
      min: 500,
      max: 15000,
      default: 4500,
    },
    stationCaptureRadiusMeters: {
      type: Number,
      required: true,
      min: 300,
      max: 5000,
      default: 1500,
    },
    assumedRequestsServedPerVehicle15m: {
      type: Number,
      min: 0.25,
      max: 20,
      default: 2.5,
    },
    validatedForRealOperations: {
      type: Boolean,
      required: true,
      default: false,
    },
    simulatedZoneDefaultCapacity: {
      type: Number,
      required: true,
      min: 1,
      max: 50,
      default: 6,
    },
    maxZoneShareRatio: {
      type: Number,
      required: true,
      min: 0.1,
      max: 1,
      default: 0.5,
    },
    updatedByAdminId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    updateReason: {
      type: String,
      trim: true,
      maxlength: 300,
      default: null,
    },
  },
  {
    collection: "PositioningPolicyVersions",
    timestamps: true,
  }
);

positioningPolicyVersionSchema.index({ versionTag: 1 }, { unique: true });
positioningPolicyVersionSchema.index({ status: 1, updatedAt: -1 });

export const PositioningPolicyVersionModel: Model<IPositioningPolicyVersion> =
  mongoose.models.PositioningPolicyVersion ||
  mongoose.model<IPositioningPolicyVersion>(
    "PositioningPolicyVersion",
    positioningPolicyVersionSchema
  );
