import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { VerificationStatus } from "./DriverProfile.model.js";

export type VehicleCategory =
  | "auto_rickshaw"
  | "electric_auto"
  | "shared_shuttle"
  | "van"
  | "cab";
export type VehicleOperationalStatus =
  | "inactive"
  | "active"
  | "maintenance"
  | "suspended";

export interface IVehicle extends Document {
  ownerUserId: Types.ObjectId;
  assignedDriverId?: Types.ObjectId | null;
  operatorId?: Types.ObjectId | null;
  vehicleCategory: VehicleCategory;
  registrationNumber: string;
  manufacturer?: string | null;
  modelName?: string | null;
  seatingCapacity: number;
  verificationStatus: VerificationStatus;
  documentIds: Types.ObjectId[];
  permitInfo?: {
    commercialPermitDeclared: boolean;
    permitNumberMasked?: string | null;
    insuranceValidUntilUtc?: Date | null;
  };
  operationalStatus: VehicleOperationalStatus;
  reviewInfo?: {
    reviewedByAdminId?: Types.ObjectId | null;
    reviewedAtUtc?: Date | null;
    rejectionReason?: string | null;
  };
  createdAt: Date;
  updatedAt: Date;
}

const vehicleSchema = new Schema<IVehicle>(
  {
    ownerUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    assignedDriverId: {
      type: Schema.Types.ObjectId,
      ref: "DriverProfile",
      default: null,
    },
    operatorId: {
      type: Schema.Types.ObjectId,
      ref: "MobilityOperator",
      default: null,
    },
    vehicleCategory: {
      type: String,
      enum: ["auto_rickshaw", "electric_auto", "shared_shuttle", "van", "cab"],
      required: true,
    },
    registrationNumber: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      maxlength: 24,
    },
    manufacturer: {
      type: String,
      trim: true,
      maxlength: 80,
      default: null,
    },
    modelName: {
      type: String,
      trim: true,
      maxlength: 80,
      default: null,
    },
    seatingCapacity: {
      type: Number,
      required: true,
      min: 1,
      max: 30,
    },
    verificationStatus: {
      type: String,
      enum: ["pending", "under_review", "approved", "rejected", "suspended"],
      required: true,
      default: "pending",
    },
    documentIds: {
      type: [{ type: Schema.Types.ObjectId, ref: "VerificationDocument" }],
      default: [],
    },
    permitInfo: {
      commercialPermitDeclared: { type: Boolean, default: false },
      permitNumberMasked: { type: String, trim: true, maxlength: 40, default: null },
      insuranceValidUntilUtc: { type: Date, default: null },
    },
    operationalStatus: {
      type: String,
      enum: ["inactive", "active", "maintenance", "suspended"],
      required: true,
      default: "inactive",
    },
    reviewInfo: {
      reviewedByAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
      reviewedAtUtc: { type: Date, default: null },
      rejectionReason: { type: String, trim: true, maxlength: 500, default: null },
    },
  },
  {
    collection: "Vehicles",
    timestamps: true,
  }
);

vehicleSchema.index({ registrationNumber: 1 }, { unique: true });
vehicleSchema.index({ ownerUserId: 1, verificationStatus: 1 });
vehicleSchema.index({ verificationStatus: 1, updatedAt: -1 });
vehicleSchema.index({ operatorId: 1, operationalStatus: 1 });

export const VehicleModel: Model<IVehicle> =
  mongoose.models.Vehicle || mongoose.model<IVehicle>("Vehicle", vehicleSchema);
