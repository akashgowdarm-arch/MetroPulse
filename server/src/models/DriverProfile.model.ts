import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export type DriverCategory = "auto_rickshaw" | "shared_shuttle" | "cab";
export type VerificationStatus =
  | "pending"
  | "under_review"
  | "approved"
  | "rejected"
  | "suspended";
export type DriverAvailabilityStatus =
  | "offline"
  | "available"
  | "en_route"
  | "on_trip";

export interface IDriverReviewInfo {
  reviewedByAdminId?: Types.ObjectId | null;
  reviewedAtUtc?: Date | null;
  rejectionReason?: string | null;
  notes?: string | null;
}

export interface IDriverProfile extends Document {
  userId: Types.ObjectId;
  driverCategory: DriverCategory;
  drivingExperienceYears?: number | null;
  licenseNumberMasked?: string | null;
  verificationStatus: VerificationStatus;
  documentIds: Types.ObjectId[];
  preferredStations: string[];
  preferredZones: string[];
  activeVehicleId?: Types.ObjectId | null;
  operatorId?: Types.ObjectId | null;
  availabilityStatus: DriverAvailabilityStatus;
  reviewInfo?: IDriverReviewInfo;
  restrictions: string[];
  createdAt: Date;
  updatedAt: Date;
}

const driverProfileSchema = new Schema<IDriverProfile>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    driverCategory: {
      type: String,
      enum: ["auto_rickshaw", "shared_shuttle", "cab"],
      required: true,
      default: "auto_rickshaw",
    },
    drivingExperienceYears: {
      type: Number,
      min: 0,
      max: 70,
      default: null,
    },
    licenseNumberMasked: {
      type: String,
      trim: true,
      maxlength: 32,
      default: null,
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
    preferredStations: {
      type: [String],
      default: [],
    },
    preferredZones: {
      type: [String],
      default: [],
    },
    activeVehicleId: {
      type: Schema.Types.ObjectId,
      ref: "Vehicle",
      default: null,
    },
    operatorId: {
      type: Schema.Types.ObjectId,
      ref: "MobilityOperator",
      default: null,
    },
    availabilityStatus: {
      type: String,
      enum: ["offline", "available", "en_route", "on_trip"],
      required: true,
      default: "offline",
    },
    reviewInfo: {
      reviewedByAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
      reviewedAtUtc: { type: Date, default: null },
      rejectionReason: { type: String, trim: true, maxlength: 500, default: null },
      notes: { type: String, trim: true, maxlength: 500, default: null },
    },
    restrictions: {
      type: [String],
      default: [],
    },
  },
  {
    collection: "DriverProfiles",
    timestamps: true,
  }
);

driverProfileSchema.index({ userId: 1 }, { unique: true });
driverProfileSchema.index({ verificationStatus: 1, updatedAt: -1 });
driverProfileSchema.index({ operatorId: 1, verificationStatus: 1 });

export const DriverProfileModel: Model<IDriverProfile> =
  mongoose.models.DriverProfile ||
  mongoose.model<IDriverProfile>("DriverProfile", driverProfileSchema);
