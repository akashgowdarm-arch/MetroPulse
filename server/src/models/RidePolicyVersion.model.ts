import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface IRidePolicyVersion extends Document {
  versionTag: string;
  status: "active" | "archived";
  allowRealOperationalRides: boolean;
  commercialDispatchAuthorized: boolean;
  securityBlockersCleared: boolean;
  requestTtlSeconds: number;
  offerTtlSeconds: number;
  pickupCodeTtlSeconds: number;
  maxPickupAttempts: number;
  maxOfferRounds: number;
  maxActiveRequestsPerPassenger: number;
  chatGraceSeconds: number;
  updatedByAdminId?: Types.ObjectId | null;
  updateReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const ridePolicyVersionSchema = new Schema<IRidePolicyVersion>(
  {
    versionTag: { type: String, required: true, unique: true, trim: true },
    status: { type: String, enum: ["active", "archived"], required: true, default: "active" },
    allowRealOperationalRides: { type: Boolean, required: true, default: false },
    commercialDispatchAuthorized: { type: Boolean, required: true, default: false },
    securityBlockersCleared: { type: Boolean, required: true, default: false },
    requestTtlSeconds: { type: Number, required: true, min: 60, max: 3600, default: 600 },
    offerTtlSeconds: { type: Number, required: true, min: 15, max: 300, default: 45 },
    pickupCodeTtlSeconds: { type: Number, required: true, min: 120, max: 3600, default: 900 },
    maxPickupAttempts: { type: Number, required: true, min: 3, max: 10, default: 5 },
    maxOfferRounds: { type: Number, required: true, min: 1, max: 8, default: 4 },
    maxActiveRequestsPerPassenger: { type: Number, required: true, min: 1, max: 2, default: 1 },
    chatGraceSeconds: { type: Number, required: true, min: 60, max: 7200, default: 1800 },
    updatedByAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    updateReason: { type: String, trim: true, maxlength: 400, default: null },
  },
  { timestamps: true, collection: "RidePolicyVersions" }
);

ridePolicyVersionSchema.index({ status: 1, createdAt: -1 });

export const RidePolicyVersionModel: Model<IRidePolicyVersion> =
  mongoose.models.RidePolicyVersion ||
  mongoose.model<IRidePolicyVersion>("RidePolicyVersion", ridePolicyVersionSchema);
