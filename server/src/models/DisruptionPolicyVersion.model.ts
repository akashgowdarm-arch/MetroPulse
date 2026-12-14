import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface IDisruptionPolicyVersion extends Document {
  versionTag: string;
  active: boolean;
  allowRealOperational: boolean;
  corridorIds: string[];
  maxAlternativesPerQuery: number;
  staleNoticeMinutes: number;
  maxPollRetriesBeforeUnknown: number;
  conflictResolutionDefault: "require_review" | "prefer_official_partner";
  fallbackDistanceMode: "straight_line_fallback" | "route_estimate";
  autoSupersedeOnHigherAuthority: boolean;
  createdByAdminId?: Types.ObjectId | null;
  notes?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const disruptionPolicyVersionSchema = new Schema<IDisruptionPolicyVersion>(
  {
    versionTag: { type: String, required: true, unique: true, trim: true, maxlength: 64 },
    active: { type: Boolean, required: true, default: false },
    allowRealOperational: { type: Boolean, required: true, default: false },
    corridorIds: { type: [String], default: ["purple-indiranagar-whitefield"] },
    maxAlternativesPerQuery: { type: Number, required: true, min: 1, max: 8, default: 8 },
    staleNoticeMinutes: { type: Number, required: true, min: 5, max: 720, default: 60 },
    maxPollRetriesBeforeUnknown: { type: Number, required: true, min: 1, max: 10, default: 2 },
    conflictResolutionDefault: {
      type: String,
      enum: ["require_review", "prefer_official_partner"],
      required: true,
      default: "require_review",
    },
    fallbackDistanceMode: {
      type: String,
      enum: ["straight_line_fallback", "route_estimate"],
      required: true,
      default: "straight_line_fallback",
    },
    autoSupersedeOnHigherAuthority: { type: Boolean, required: true, default: false },
    createdByAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    notes: { type: String, trim: true, maxlength: 400, default: null },
  },
  { timestamps: true, collection: "DisruptionPolicyVersions" }
);

disruptionPolicyVersionSchema.index(
  { active: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);

export const DisruptionPolicyVersionModel: Model<IDisruptionPolicyVersion> =
  mongoose.models.DisruptionPolicyVersion ||
  mongoose.model<IDisruptionPolicyVersion>(
    "DisruptionPolicyVersion",
    disruptionPolicyVersionSchema
  );
