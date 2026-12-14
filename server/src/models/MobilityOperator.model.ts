import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { VerificationStatus } from "./DriverProfile.model.js";

export type OperatorCategory =
  | "shuttle_fleet"
  | "auto_collective"
  | "corporate_commute"
  | "educational_campus";
export type OperatorOperationalStatus = "inactive" | "active" | "suspended";

export interface IMobilityOperator extends Document {
  organizationCode: string;
  organizationName: string;
  ownerUserId: Types.ObjectId;
  operatorCategory: OperatorCategory;
  contactEmail: string;
  contactPhone?: string | null;
  operatingRegions: string[];
  verificationStatus: VerificationStatus;
  operationalStatus: OperatorOperationalStatus;
  documentIds: Types.ObjectId[];
  reviewInfo?: {
    reviewedByAdminId?: Types.ObjectId | null;
    reviewedAtUtc?: Date | null;
    rejectionReason?: string | null;
  };
  createdAt: Date;
  updatedAt: Date;
}

const mobilityOperatorSchema = new Schema<IMobilityOperator>(
  {
    organizationCode: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 64,
    },
    organizationName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    ownerUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    operatorCategory: {
      type: String,
      enum: [
        "shuttle_fleet",
        "auto_collective",
        "corporate_commute",
        "educational_campus",
      ],
      required: true,
      default: "shuttle_fleet",
    },
    contactEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    contactPhone: {
      type: String,
      trim: true,
      maxlength: 24,
      default: null,
    },
    operatingRegions: {
      type: [String],
      default: ["indiranagar-whitefield"],
    },
    verificationStatus: {
      type: String,
      enum: ["pending", "under_review", "approved", "rejected", "suspended"],
      required: true,
      default: "pending",
    },
    operationalStatus: {
      type: String,
      enum: ["inactive", "active", "suspended"],
      required: true,
      default: "inactive",
    },
    documentIds: {
      type: [{ type: Schema.Types.ObjectId, ref: "VerificationDocument" }],
      default: [],
    },
    reviewInfo: {
      reviewedByAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
      reviewedAtUtc: { type: Date, default: null },
      rejectionReason: { type: String, trim: true, maxlength: 500, default: null },
    },
  },
  {
    collection: "MobilityOperators",
    timestamps: true,
  }
);

mobilityOperatorSchema.index({ organizationCode: 1 }, { unique: true });
mobilityOperatorSchema.index({ ownerUserId: 1 });
mobilityOperatorSchema.index({ verificationStatus: 1, updatedAt: -1 });

export const MobilityOperatorModel: Model<IMobilityOperator> =
  mongoose.models.MobilityOperator ||
  mongoose.model<IMobilityOperator>("MobilityOperator", mobilityOperatorSchema);
