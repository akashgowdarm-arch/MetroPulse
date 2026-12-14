import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface IDisruptionAlternativeOption {
  rank: number;
  optionType: "alternative_station_pickup" | "same_station_alternate_zone" | "planning_only_notice";
  candidateStationCode: string;
  candidateStationName: string;
  candidateZoneCode: string;
  candidateZoneName: string;
  zoneReviewStatus: string;
  distanceFromOriginalMeters: number;
  distanceBasis: "route_estimate" | "straight_line_fallback";
  lastMileDistanceMeters: number | null;
  lastMileDistanceBasis: "route_estimate" | "straight_line_fallback" | "unavailable";
  estimatedTravelMinutes: number | null;
  estimatedFarePaise: number | null;
  fareProvenance: string;
  supplyCoverageStatus: string;
  presentEligibleVehicles: number | null;
  score: number;
  scoreFactors: string[];
  safetyDisclaimer: string;
  quoteHash: string;
}

export interface IDisruptionAlternative extends Document {
  alternativeCode: string;
  assessmentId: Types.ObjectId;
  assessmentCode: string;
  disruptionRevisionDigest: string;
  dataMode: "SIMULATED" | "REAL";
  isSimulated: boolean;
  passengerUserId?: Types.ObjectId | null;
  originStationCode: string;
  originZoneCode?: string | null;
  destinationDisplayArea?: string | null;
  reviewOnly: boolean;
  waitEstimateAvailable: boolean;
  exclusionsApplied: string[];
  options: IDisruptionAlternativeOption[];
  selectedRank?: number | null;
  selectedAtUtc?: Date | null;
  confirmedQuoteHash?: string | null;
  expiresAtUtc: Date;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const alternativeOptionSchema = new Schema<IDisruptionAlternativeOption>(
  {
    rank: { type: Number, required: true, min: 1, max: 8 },
    optionType: {
      type: String,
      enum: ["alternative_station_pickup", "same_station_alternate_zone", "planning_only_notice"],
      required: true,
    },
    candidateStationCode: { type: String, required: true, uppercase: true, trim: true },
    candidateStationName: { type: String, required: true, trim: true },
    candidateZoneCode: { type: String, required: true, uppercase: true, trim: true },
    candidateZoneName: { type: String, required: true, trim: true },
    zoneReviewStatus: { type: String, required: true, trim: true },
    distanceFromOriginalMeters: { type: Number, required: true, min: 0 },
    distanceBasis: {
      type: String,
      enum: ["route_estimate", "straight_line_fallback"],
      required: true,
    },
    lastMileDistanceMeters: { type: Number, default: null },
    lastMileDistanceBasis: {
      type: String,
      enum: ["route_estimate", "straight_line_fallback", "unavailable"],
      required: true,
    },
    estimatedTravelMinutes: { type: Number, default: null },
    estimatedFarePaise: { type: Number, default: null },
    fareProvenance: { type: String, required: true, trim: true },
    supplyCoverageStatus: { type: String, required: true, trim: true },
    presentEligibleVehicles: { type: Number, default: null },
    score: { type: Number, required: true },
    scoreFactors: { type: [String], default: [] },
    safetyDisclaimer: { type: String, required: true, trim: true, maxlength: 300 },
    quoteHash: { type: String, required: true, trim: true, maxlength: 64 },
  },
  { _id: false }
);

const disruptionAlternativeSchema = new Schema<IDisruptionAlternative>(
  {
    alternativeCode: { type: String, required: true, unique: true, trim: true, maxlength: 48 },
    assessmentId: { type: Schema.Types.ObjectId, ref: "DisruptionAssessment", required: true },
    assessmentCode: { type: String, required: true, trim: true, maxlength: 48 },
    disruptionRevisionDigest: { type: String, required: true, trim: true, maxlength: 64 },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
    isSimulated: { type: Boolean, required: true, default: true },
    passengerUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    originStationCode: { type: String, required: true, uppercase: true, trim: true },
    originZoneCode: { type: String, uppercase: true, trim: true, default: null },
    destinationDisplayArea: { type: String, trim: true, maxlength: 140, default: null },
    reviewOnly: { type: Boolean, required: true, default: true },
    waitEstimateAvailable: { type: Boolean, required: true, default: false },
    exclusionsApplied: { type: [String], default: [] },
    options: { type: [alternativeOptionSchema], default: [] },
    selectedRank: { type: Number, default: null },
    selectedAtUtc: { type: Date, default: null },
    confirmedQuoteHash: { type: String, default: null },
    expiresAtUtc: { type: Date, required: true },
    version: { type: Number, required: true, min: 1, default: 1 },
  },
  { timestamps: true, collection: "DisruptionAlternatives" }
);

disruptionAlternativeSchema.index({ passengerUserId: 1, createdAt: -1 });
disruptionAlternativeSchema.index({ assessmentId: 1 });

export const DisruptionAlternativeModel: Model<IDisruptionAlternative> =
  mongoose.models.DisruptionAlternative ||
  mongoose.model<IDisruptionAlternative>(
    "DisruptionAlternative",
    disruptionAlternativeSchema
  );
