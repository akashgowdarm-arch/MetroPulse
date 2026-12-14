import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";
import type {
  PickupZoneOperationalStatus,
  PickupZoneReviewStatus,
} from "./PickupZone.model.js";

export type RecommendationStatus =
  | "offered"
  | "accepted"
  | "declined"
  | "expired"
  | "cancelled"
  | "superseded";

export interface IRecommendationScoreBreakdown {
  demandGapComponent: number;
  zoneQualityComponent: number;
  headroomComponent: number;
  travelPenaltyComponent: number;
}

export interface IRecommendationCandidate {
  rank: number;
  stationId: Types.ObjectId;
  stationCode: string;
  stationName: string;
  zoneId: Types.ObjectId;
  zoneCode: string;
  zoneName: string;
  zoneReviewStatus: PickupZoneReviewStatus;
  zoneOperationalStatus: PickupZoneOperationalStatus;
  zoneCapacity: number | null;
  effectiveCapacity: number;
  isSimulatedZoneFallback: boolean;
  score: number;
  scoreBreakdown: IRecommendationScoreBreakdown;
  reasonCodes: string[];
  straightLineDistanceMeters: number;
  distanceType: "straight_line_geodesic";
  estimatedTravelSpeedNote: string;
  demandRequests: number | null;
  demandCategory: string;
  estimatedServiceCapacity: number | null;
  demandGapRequests: number | null;
  presentVehicles: number;
  incomingCommittedVehicles: number;
  zoneHeadroomRemaining: number;
}

export interface IWaitEstimate {
  available: boolean;
  minMinutes: number | null;
  maxMinutes: number | null;
  method: string | null;
  reason: string;
}

export interface IPositioningRecommendation extends Document {
  driverProfileId: Types.ObjectId;
  userId: Types.ObjectId;
  dataMode: PositioningDataMode;
  originUtc: Date;
  horizonMinutes: 5 | 15 | 30;
  policyVersion: string;
  status: RecommendationStatus;
  stayPutRecommended: boolean;
  stayPutReason?: string | null;
  candidates: IRecommendationCandidate[];
  selectedStationCode?: string | null;
  selectedZoneCode?: string | null;
  waitEstimate: IWaitEstimate;
  inputSnapshotHash: string;
  expiresAtUtc: Date;
  respondedAtUtc?: Date | null;
  declineReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const candidateSchema = new Schema<IRecommendationCandidate>(
  {
    rank: { type: Number, required: true, min: 1 },
    stationId: { type: Schema.Types.ObjectId, ref: "MetroStation", required: true },
    stationCode: { type: String, required: true, uppercase: true, trim: true },
    stationName: { type: String, required: true, trim: true },
    zoneId: { type: Schema.Types.ObjectId, ref: "PickupZone", required: true },
    zoneCode: { type: String, required: true, uppercase: true, trim: true },
    zoneName: { type: String, required: true, trim: true },
    zoneReviewStatus: {
      type: String,
      enum: ["candidate", "reviewed", "field_verified", "rejected", "deactivated"],
      required: true,
    },
    zoneOperationalStatus: {
      type: String,
      enum: ["candidate", "active", "inactive"],
      required: true,
    },
    zoneCapacity: { type: Number, default: null },
    effectiveCapacity: { type: Number, required: true, min: 1 },
    isSimulatedZoneFallback: { type: Boolean, required: true, default: false },
    score: { type: Number, required: true },
    scoreBreakdown: {
      type: {
        demandGapComponent: { type: Number, required: true },
        zoneQualityComponent: { type: Number, required: true },
        headroomComponent: { type: Number, required: true },
        travelPenaltyComponent: { type: Number, required: true },
      },
      _id: false,
      required: true,
    },
    reasonCodes: { type: [String], default: [] },
    straightLineDistanceMeters: { type: Number, required: true, min: 0 },
    distanceType: {
      type: String,
      enum: ["straight_line_geodesic"],
      required: true,
      default: "straight_line_geodesic",
    },
    estimatedTravelSpeedNote: {
      type: String,
      required: true,
      default: "Straight-line geodesic estimate only (no live road routing)",
    },
    demandRequests: { type: Number, default: null },
    demandCategory: { type: String, required: true, default: "unavailable" },
    estimatedServiceCapacity: { type: Number, default: null },
    demandGapRequests: { type: Number, default: null },
    presentVehicles: { type: Number, required: true, min: 0 },
    incomingCommittedVehicles: { type: Number, required: true, min: 0 },
    zoneHeadroomRemaining: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const positioningRecommendationSchema = new Schema<IPositioningRecommendation>(
  {
    driverProfileId: {
      type: Schema.Types.ObjectId,
      ref: "DriverProfile",
      required: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    dataMode: {
      type: String,
      enum: ["SIMULATED", "REAL"],
      required: true,
    },
    originUtc: { type: Date, required: true },
    horizonMinutes: { type: Number, enum: [5, 15, 30], required: true },
    policyVersion: { type: String, required: true, trim: true, maxlength: 48 },
    status: {
      type: String,
      enum: ["offered", "accepted", "declined", "expired", "cancelled", "superseded"],
      required: true,
      default: "offered",
    },
    stayPutRecommended: { type: Boolean, required: true, default: false },
    stayPutReason: { type: String, trim: true, maxlength: 240, default: null },
    candidates: { type: [candidateSchema], default: [] },
    selectedStationCode: { type: String, uppercase: true, trim: true, default: null },
    selectedZoneCode: { type: String, uppercase: true, trim: true, default: null },
    waitEstimate: {
      type: {
        available: { type: Boolean, required: true, default: false },
        minMinutes: { type: Number, default: null },
        maxMinutes: { type: Number, default: null },
        method: { type: String, default: null },
        reason: {
          type: String,
          required: true,
          default: "Observed station turnaround calibration unavailable in current pilot phase.",
        },
      },
      _id: false,
      required: true,
    },
    inputSnapshotHash: { type: String, required: true, maxlength: 128 },
    expiresAtUtc: { type: Date, required: true },
    respondedAtUtc: { type: Date, default: null },
    declineReason: { type: String, trim: true, maxlength: 200, default: null },
  },
  {
    collection: "PositioningRecommendations",
    timestamps: true,
  }
);

positioningRecommendationSchema.index({ driverProfileId: 1, createdAt: -1 });
positioningRecommendationSchema.index({ dataMode: 1, status: 1, expiresAtUtc: 1 });
positioningRecommendationSchema.index({ userId: 1, status: 1, expiresAtUtc: -1 });

export const PositioningRecommendationModel: Model<IPositioningRecommendation> =
  mongoose.models.PositioningRecommendation ||
  mongoose.model<IPositioningRecommendation>(
    "PositioningRecommendation",
    positioningRecommendationSchema
  );
