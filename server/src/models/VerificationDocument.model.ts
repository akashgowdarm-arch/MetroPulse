import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export type DocumentEntityType = "driver" | "vehicle" | "operator" | "profile";
export type DocumentCategory =
  | "driving_license"
  | "vehicle_rc"
  | "commercial_permit"
  | "insurance_certificate"
  | "operator_registration"
  | "profile_image"
  | "vehicle_photo";
export type DocumentVerificationStatus =
  | "pending"
  | "under_review"
  | "approved"
  | "rejected";

export interface IVerificationDocument extends Document {
  ownerUserId: Types.ObjectId;
  entityType: DocumentEntityType;
  entityId: Types.ObjectId;
  documentCategory: DocumentCategory;
  storageProvider: "supabase" | "local_private_dev" | "unconfigured";
  storageBucket: string;
  storageObjectKey: string;
  originalFilenameSanitized: string;
  mimeType: string;
  sizeBytes: number;
  sha256Checksum: string;
  verificationStatus: DocumentVerificationStatus;
  reviewerUserId?: Types.ObjectId | null;
  reviewedAtUtc?: Date | null;
  rejectionReason?: string | null;
  retentionUntilUtc: Date;
  uploadedAtUtc: Date;
  createdAt: Date;
  updatedAt: Date;
}

const verificationDocumentSchema = new Schema<IVerificationDocument>(
  {
    ownerUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    entityType: {
      type: String,
      enum: ["driver", "vehicle", "operator", "profile"],
      required: true,
    },
    entityId: {
      type: Schema.Types.ObjectId,
      required: true,
    },
    documentCategory: {
      type: String,
      enum: [
        "driving_license",
        "vehicle_rc",
        "commercial_permit",
        "insurance_certificate",
        "operator_registration",
        "profile_image",
        "vehicle_photo",
      ],
      required: true,
    },
    storageProvider: {
      type: String,
      enum: ["supabase", "local_private_dev", "unconfigured"],
      required: true,
    },
    storageBucket: {
      type: String,
      required: true,
      trim: true,
    },
    storageObjectKey: {
      type: String,
      required: true,
      trim: true,
    },
    originalFilenameSanitized: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    mimeType: {
      type: String,
      required: true,
    },
    sizeBytes: {
      type: Number,
      required: true,
      min: 1,
    },
    sha256Checksum: {
      type: String,
      required: true,
    },
    verificationStatus: {
      type: String,
      enum: ["pending", "under_review", "approved", "rejected"],
      required: true,
      default: "pending",
    },
    reviewerUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedAtUtc: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 500,
      default: null,
    },
    retentionUntilUtc: {
      type: Date,
      required: true,
    },
    uploadedAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
  },
  {
    collection: "VerificationDocuments",
    timestamps: true,
  }
);

verificationDocumentSchema.index({ storageObjectKey: 1 }, { unique: true });
verificationDocumentSchema.index({ ownerUserId: 1, entityType: 1, createdAt: -1 });
verificationDocumentSchema.index({ entityType: 1, entityId: 1, verificationStatus: 1 });
verificationDocumentSchema.index({ verificationStatus: 1, uploadedAtUtc: 1 });

export const VerificationDocumentModel: Model<IVerificationDocument> =
  mongoose.models.VerificationDocument ||
  mongoose.model<IVerificationDocument>(
    "VerificationDocument",
    verificationDocumentSchema
  );
