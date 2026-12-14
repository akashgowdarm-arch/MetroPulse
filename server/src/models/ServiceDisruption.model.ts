import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { DataMode } from "../types/provenance.js";

export type DisruptionIncidentType =
  | "delay"
  | "reduced_frequency"
  | "partial_suspension"
  | "station_closed"
  | "segment_closed"
  | "entrance_restricted"
  | "planned_maintenance"
  | "service_resumed"
  | "unknown";

export type DisruptionLifecycleState =
  | "draft"
  | "pending_review"
  | "published"
  | "resolved"
  | "expired"
  | "withdrawn"
  | "superseded";

export type DisruptionVerificationStatus =
  | "unverified"
  | "pending_review"
  | "verified_official_notice"
  | "reviewed_advisory"
  | "simulated_fixture"
  | "disputed";

export type DisruptionEstimatedImpactLevel =
  | "low"
  | "moderate"
  | "high"
  | "critical"
  | "unknown";

export type CorridorSegmentDirection =
  | "eastbound_whitefield"
  | "westbound_challaghatta"
  | "both";

export interface IAffectedSegment {
  fromStationCode: string;
  toStationCode: string;
  direction: CorridorSegmentDirection;
}

export interface IServiceDisruption extends Document {
  disruptionCode: string;
  dataMode: "SIMULATED" | "REAL";
  isSimulated: boolean;
  provenance: DataMode;
  verificationStatus: DisruptionVerificationStatus;
  lifecycleState: DisruptionLifecycleState;
  active: boolean;
  incidentType: DisruptionIncidentType;
  sourceSeverityLabel?: string | null;
  estimatedImpactLevel: DisruptionEstimatedImpactLevel;
  corridorId: string;
  affectedStationCodes: string[];
  affectedSegments: IAffectedSegment[];
  restrictedPickupZoneCodes: string[];
  restrictedEntranceIds: string[];
  title: string;
  summaryPlainText: string;
  uncertaintyNote?: string | null;
  confidenceExplanation: string;
  sourceId: Types.ObjectId;
  sourceKey: string;
  publisher: string;
  upstreamEventId?: string | null;
  contentFingerprint: string;
  dedupKey: string;
  conflictFlag: boolean;
  conflictReason?: string | null;
  conflictingDisruptionIds: Types.ObjectId[];
  supersededByDisruptionId?: Types.ObjectId | null;
  publishedAtUtc: Date;
  retrievedAtUtc: Date;
  effectiveStartUtc: Date;
  effectiveEndUtc?: Date | null;
  delayMinutesReported?: number | null;
  evidenceExcerpt?: string | null;
  evidenceUrl?: string | null;
  evidenceDigest?: string | null;
  scenarioKey?: string | null;
  version: number;
  createdByUserId?: Types.ObjectId | null;
  reviewedByAdminId?: Types.ObjectId | null;
  reviewedAtUtc?: Date | null;
  reviewNote?: string | null;
  resolvedAtUtc?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const affectedSegmentSchema = new Schema<IAffectedSegment>(
  {
    fromStationCode: { type: String, required: true, uppercase: true, trim: true, maxlength: 24 },
    toStationCode: { type: String, required: true, uppercase: true, trim: true, maxlength: 24 },
    direction: {
      type: String,
      enum: ["eastbound_whitefield", "westbound_challaghatta", "both"],
      required: true,
      default: "both",
    },
  },
  { _id: false }
);

const serviceDisruptionSchema = new Schema<IServiceDisruption>(
  {
    disruptionCode: { type: String, required: true, unique: true, trim: true, maxlength: 40 },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
    isSimulated: { type: Boolean, required: true, default: true },
    provenance: {
      type: String,
      enum: ["LIVE", "SCHEDULED", "ESTIMATED", "HISTORICAL", "SIMULATED"],
      required: true,
    },
    verificationStatus: {
      type: String,
      enum: [
        "unverified",
        "pending_review",
        "verified_official_notice",
        "reviewed_advisory",
        "simulated_fixture",
        "disputed",
      ],
      required: true,
      default: "pending_review",
    },
    lifecycleState: {
      type: String,
      enum: [
        "draft",
        "pending_review",
        "published",
        "resolved",
        "expired",
        "withdrawn",
        "superseded",
      ],
      required: true,
      default: "pending_review",
    },
    active: { type: Boolean, required: true, default: false },
    incidentType: {
      type: String,
      enum: [
        "delay",
        "reduced_frequency",
        "partial_suspension",
        "station_closed",
        "segment_closed",
        "entrance_restricted",
        "planned_maintenance",
        "service_resumed",
        "unknown",
      ],
      required: true,
    },
    sourceSeverityLabel: { type: String, trim: true, maxlength: 60, default: null },
    estimatedImpactLevel: {
      type: String,
      enum: ["low", "moderate", "high", "critical", "unknown"],
      required: true,
      default: "unknown",
    },
    corridorId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
      default: "purple-indiranagar-whitefield",
    },
    affectedStationCodes: { type: [String], default: [] },
    affectedSegments: { type: [affectedSegmentSchema], default: [] },
    restrictedPickupZoneCodes: { type: [String], default: [] },
    restrictedEntranceIds: { type: [String], default: [] },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    summaryPlainText: { type: String, required: true, trim: true, maxlength: 800 },
    uncertaintyNote: { type: String, trim: true, maxlength: 400, default: null },
    confidenceExplanation: { type: String, required: true, trim: true, maxlength: 400 },
    sourceId: { type: Schema.Types.ObjectId, ref: "DisruptionSource", required: true },
    sourceKey: { type: String, required: true, trim: true, maxlength: 80 },
    publisher: { type: String, required: true, trim: true, maxlength: 160 },
    upstreamEventId: { type: String, trim: true, maxlength: 120, default: null },
    contentFingerprint: { type: String, required: true, trim: true, maxlength: 64 },
    dedupKey: { type: String, required: true, unique: true, trim: true, maxlength: 240 },
    conflictFlag: { type: Boolean, required: true, default: false },
    conflictReason: { type: String, trim: true, maxlength: 300, default: null },
    conflictingDisruptionIds: {
      type: [{ type: Schema.Types.ObjectId, ref: "ServiceDisruption" }],
      default: [],
    },
    supersededByDisruptionId: {
      type: Schema.Types.ObjectId,
      ref: "ServiceDisruption",
      default: null,
    },
    publishedAtUtc: { type: Date, required: true },
    retrievedAtUtc: { type: Date, required: true },
    effectiveStartUtc: { type: Date, required: true },
    effectiveEndUtc: { type: Date, default: null },
    delayMinutesReported: { type: Number, min: 0, max: 300, default: null },
    evidenceExcerpt: { type: String, trim: true, maxlength: 300, default: null },
    evidenceUrl: { type: String, trim: true, maxlength: 300, default: null },
    evidenceDigest: { type: String, trim: true, maxlength: 64, default: null },
    scenarioKey: { type: String, trim: true, maxlength: 80, default: null },
    version: { type: Number, required: true, min: 1, default: 1 },
    createdByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewedByAdminId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAtUtc: { type: Date, default: null },
    reviewNote: { type: String, trim: true, maxlength: 400, default: null },
    resolvedAtUtc: { type: Date, default: null },
  },
  { timestamps: true, collection: "ServiceDisruptions" }
);

serviceDisruptionSchema.index({
  dataMode: 1,
  lifecycleState: 1,
  effectiveStartUtc: 1,
  effectiveEndUtc: 1,
});
serviceDisruptionSchema.index({ corridorId: 1, affectedStationCodes: 1, lifecycleState: 1 });
serviceDisruptionSchema.index(
  { dataMode: 1, sourceKey: 1, upstreamEventId: 1 },
  { unique: true, partialFilterExpression: { upstreamEventId: { $type: "string" } } }
);

export const ServiceDisruptionModel: Model<IServiceDisruption> =
  mongoose.models.ServiceDisruption ||
  mongoose.model<IServiceDisruption>("ServiceDisruption", serviceDisruptionSchema);
