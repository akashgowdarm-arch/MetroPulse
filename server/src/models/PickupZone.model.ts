import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export type PickupZoneReviewStatus =
  | "candidate"
  | "reviewed"
  | "field_verified"
  | "rejected"
  | "deactivated";
export type PickupZoneOperationalStatus = "candidate" | "active" | "inactive";
export type SuggestedPickupType = "auto_bay" | "shuttle_bay" | "mixed_last_mile";

export interface IPickupZone extends Document {
  zoneCode: string;
  stationId: Types.ObjectId;
  stationCode: string;
  name: string;
  entranceReference?: string | null;
  location: {
    type: "Point";
    coordinates: [number, number]; // [longitude, latitude]
  };
  suggestedPickupType: SuggestedPickupType;
  vehicleSuitability: string[];
  accessibilityNotes?: string | null;
  capacity?: number | null;
  parkingPermissions?: string | null;
  accessConstraints?: string | null;
  reviewStatus: PickupZoneReviewStatus;
  operationalStatus: PickupZoneOperationalStatus;
  provenance: string;
  sourceRef: string;
  datasetVersion: string;
  reviewedByAdminId?: Types.ObjectId | null;
  reviewedAtUtc?: Date | null;
  reviewReason?: string | null;
  softDeactivatedAtUtc?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const pickupZoneSchema = new Schema<IPickupZone>(
  {
    zoneCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      maxlength: 40,
    },
    stationId: {
      type: Schema.Types.ObjectId,
      ref: "MetroStation",
      required: true,
    },
    stationCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      maxlength: 24,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    entranceReference: {
      type: String,
      trim: true,
      maxlength: 160,
      default: null,
    },
    location: {
      type: {
        type: String,
        enum: ["Point"],
        required: true,
        default: "Point",
      },
      coordinates: {
        type: [Number],
        required: true,
        validate: {
          validator: (coords: number[]) =>
            Array.isArray(coords) &&
            coords.length === 2 &&
            Number.isFinite(coords[0]) &&
            Number.isFinite(coords[1]) &&
            coords[0] >= -180 &&
            coords[0] <= 180 &&
            coords[1] >= -90 &&
            coords[1] <= 90,
          message: "GeoJSON coordinates must be valid [longitude, latitude].",
        },
      },
    },
    suggestedPickupType: {
      type: String,
      enum: ["auto_bay", "shuttle_bay", "mixed_last_mile"],
      required: true,
      default: "mixed_last_mile",
    },
    vehicleSuitability: {
      type: [String],
      default: ["auto_rickshaw", "electric_auto", "shared_shuttle"],
    },
    accessibilityNotes: {
      type: String,
      trim: true,
      maxlength: 300,
      default: null,
    },
    // Nullable unless legitimately sourced or field-verified; never invented
    capacity: {
      type: Number,
      min: 1,
      max: 200,
      default: null,
    },
    parkingPermissions: {
      type: String,
      trim: true,
      maxlength: 200,
      default: null,
    },
    accessConstraints: {
      type: String,
      trim: true,
      maxlength: 200,
      default: null,
    },
    reviewStatus: {
      type: String,
      enum: ["candidate", "reviewed", "field_verified", "rejected", "deactivated"],
      required: true,
      default: "candidate",
    },
    operationalStatus: {
      type: String,
      enum: ["candidate", "active", "inactive"],
      required: true,
      default: "candidate",
    },
    provenance: {
      type: String,
      required: true,
      default: "scheduled",
    },
    sourceRef: {
      type: String,
      required: true,
    },
    datasetVersion: {
      type: String,
      required: true,
    },
    reviewedByAdminId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedAtUtc: {
      type: Date,
      default: null,
    },
    reviewReason: {
      type: String,
      trim: true,
      maxlength: 400,
      default: null,
    },
    softDeactivatedAtUtc: {
      type: Date,
      default: null,
    },
  },
  {
    collection: "PickupZones",
    timestamps: true,
  }
);

pickupZoneSchema.index({ zoneCode: 1 }, { unique: true });
pickupZoneSchema.index({ location: "2dsphere" });
pickupZoneSchema.index({ stationId: 1, reviewStatus: 1, operationalStatus: 1 });
pickupZoneSchema.index({ stationCode: 1, reviewStatus: 1 });
pickupZoneSchema.index({ reviewStatus: 1, updatedAt: -1 });

export const PickupZoneModel: Model<IPickupZone> =
  mongoose.models.PickupZone ||
  mongoose.model<IPickupZone>("PickupZone", pickupZoneSchema);
