import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface IPoolingScoringWeights {
  routeOverlap: number;
  detourEfficiency: number;
  timeAlignment: number;
  directionAlignment: number;
  seatUtilization: number;
}

export interface IPoolingPolicyVersion extends Document {
  versionTag: string;
  status: "active" | "archived";
  allowRealOperationalPooling: boolean;
  regulatoryApprovalVerified: boolean;
  weights: IPoolingScoringWeights;
  minCompatibilityScore: number;
  maxGroupParties: number;
  maxVehiclePassengerSeats: number;
  maxCandidateSearchLimit: number;
  intentTtlSeconds: number;
  proposalTtlSeconds: number;
  defaultMaxDetourMinutes: number;
  defaultMaxDetourMeters: number;
  simulatedPoolSeatsPerZoneWindow: number;
  updatedByAdminId?: Types.ObjectId | null;
  updateReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const poolingPolicyVersionSchema = new Schema<IPoolingPolicyVersion>(
  {
    versionTag: { type: String, required: true, trim: true, maxlength: 48 },
    status: {
      type: String,
      enum: ["active", "archived"],
      required: true,
      default: "active",
    },
    allowRealOperationalPooling: { type: Boolean, required: true, default: false },
    regulatoryApprovalVerified: { type: Boolean, required: true, default: false },
    weights: {
      type: {
        routeOverlap: { type: Number, required: true, min: 0, max: 1, default: 0.3 },
        detourEfficiency: { type: Number, required: true, min: 0, max: 1, default: 0.25 },
        timeAlignment: { type: Number, required: true, min: 0, max: 1, default: 0.2 },
        directionAlignment: { type: Number, required: true, min: 0, max: 1, default: 0.15 },
        seatUtilization: { type: Number, required: true, min: 0, max: 1, default: 0.1 },
      },
      _id: false,
      required: true,
    },
    minCompatibilityScore: { type: Number, required: true, min: 0, max: 100, default: 45 },
    maxGroupParties: { type: Number, required: true, min: 2, max: 4, default: 3 },
    maxVehiclePassengerSeats: { type: Number, required: true, min: 1, max: 12, default: 3 },
    maxCandidateSearchLimit: { type: Number, required: true, min: 3, max: 30, default: 12 },
    intentTtlSeconds: { type: Number, required: true, min: 300, max: 7200, default: 1800 },
    proposalTtlSeconds: { type: Number, required: true, min: 60, max: 900, default: 300 },
    defaultMaxDetourMinutes: { type: Number, required: true, min: 1, max: 30, default: 10 },
    defaultMaxDetourMeters: { type: Number, required: true, min: 200, max: 6000, default: 2500 },
    simulatedPoolSeatsPerZoneWindow: {
      type: Number,
      required: true,
      min: 1,
      max: 100,
      default: 9,
    },
    updatedByAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    updateReason: { type: String, trim: true, maxlength: 300, default: null },
  },
  {
    collection: "PoolingPolicyVersions",
    timestamps: true,
  }
);

poolingPolicyVersionSchema.index({ versionTag: 1 }, { unique: true });
poolingPolicyVersionSchema.index({ status: 1, updatedAt: -1 });

export const PoolingPolicyVersionModel: Model<IPoolingPolicyVersion> =
  mongoose.models.PoolingPolicyVersion ||
  mongoose.model<IPoolingPolicyVersion>(
    "PoolingPolicyVersion",
    poolingPolicyVersionSchema
  );
