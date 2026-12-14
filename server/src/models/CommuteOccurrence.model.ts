import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";
import type { VehicleCategory } from "./Vehicle.model.js";
import type {
  CommuteDirection,
  CommuteLegLabel,
  CommuteRidePreference,
} from "./ScheduledCommute.model.js";

export type CommuteOccurrenceStatus =
  | "planned"
  | "review_available"
  | "consented"
  | "handoff_pending"
  | "handed_off"
  | "fulfilled"
  | "skipped"
  | "expired"
  | "blocked"
  | "cancelled";

export interface ICommuteOccurrence extends Document {
  occurrenceCode: string;
  occurrenceKey: string;
  scheduledCommuteId: Types.ObjectId;
  templateVersionGenerated: number;
  passengerUserId: Types.ObjectId;
  legLabel: CommuteLegLabel;
  direction: CommuteDirection;
  dispatchSupported: boolean;
  dataMode: PositioningDataMode;
  timezone: string;
  localDate: string;
  serviceDateIst: string;
  localTimeHHMM: string;
  desiredDepartureUtc: Date;
  windowStartUtc: Date;
  windowEndUtc: Date;
  matchWindowOpensUtc: Date;
  dispatchWindowOpensUtc: Date;
  expiresAtUtc: Date;
  nextActionAtUtc?: Date | null;
  corridorId: string;
  stationId: Types.ObjectId;
  stationCode: string;
  pickupZoneId: Types.ObjectId;
  pickupZoneCode: string;
  destinationPoint: {
    type: "Point";
    coordinates: [number, number];
  };
  destinationDisplayArea: string;
  partySize: number;
  ridePreference: CommuteRidePreference;
  maxExtraDetourMinutes: number;
  maxExtraDetourMeters: number;
  maxEstimatedFarePaise?: number | null;
  preferredVehicleCategory?: VehicleCategory | null;
  accessibilityRequired: boolean;
  remindersEnabled: boolean;
  reminderLeadMinutes: number;
  reminderEventKey: string;
  reminderSentAtUtc?: Date | null;
  hasDateOverride: boolean;
  reviewSnapshot?: {
    computedAtUtc: Date;
    validUntilUtc: Date;
    routeDistanceMeters: number;
    routeDurationMinutes: number;
    soloEstimatedPaise: number;
    sharedEstimatedPaise?: number | null;
    farePolicyVersionTag: string;
    routingProviderId: string;
    provenance: string;
    quoteHash: string;
    blockedReason?: string | null;
  } | null;
  perOccurrenceConsentGranted: boolean;
  consentedAtUtc?: Date | null;
  consentedQuoteHash?: string | null;
  consentedOption?: "solo" | "shared" | null;
  poolingIntentId?: Types.ObjectId | null;
  poolingProposalId?: Types.ObjectId | null;
  poolingQuoteVersion?: number | null;
  rideRequestId?: Types.ObjectId | null;
  rideId?: Types.ObjectId | null;
  handoffIdempotencyKey: string;
  status: CommuteOccurrenceStatus;
  active: boolean;
  version: number;
  retryCount: number;
  lastErrorCode?: string | null;
  lastErrorNote?: string | null;
  closedReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const geoPointSchema = new Schema(
  {
    type: { type: String, enum: ["Point"], required: true, default: "Point" },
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
        message: "Valid WGS84 [lng, lat] coordinates are required.",
      },
    },
  },
  { _id: false }
);

const commuteOccurrenceSchema = new Schema<ICommuteOccurrence>(
  {
    occurrenceCode: { type: String, required: true, unique: true, trim: true },
    occurrenceKey: { type: String, required: true, unique: true, trim: true },
    scheduledCommuteId: { type: Schema.Types.ObjectId, ref: "ScheduledCommute", required: true },
    templateVersionGenerated: { type: Number, required: true, min: 1 },
    passengerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    legLabel: {
      type: String,
      enum: ["morning", "evening", "custom"],
      required: true,
      default: "morning",
    },
    direction: {
      type: String,
      enum: ["station_to_destination", "destination_to_station"],
      required: true,
    },
    dispatchSupported: { type: Boolean, required: true, default: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    timezone: { type: String, required: true, default: "Asia/Kolkata" },
    localDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    serviceDateIst: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    localTimeHHMM: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
    desiredDepartureUtc: { type: Date, required: true },
    windowStartUtc: { type: Date, required: true },
    windowEndUtc: { type: Date, required: true },
    matchWindowOpensUtc: { type: Date, required: true },
    dispatchWindowOpensUtc: { type: Date, required: true },
    expiresAtUtc: { type: Date, required: true },
    nextActionAtUtc: { type: Date, default: null },
    corridorId: { type: String, required: true, default: "purple-indiranagar-whitefield" },
    stationId: { type: Schema.Types.ObjectId, ref: "MetroStation", required: true },
    stationCode: { type: String, required: true, uppercase: true, trim: true },
    pickupZoneId: { type: Schema.Types.ObjectId, ref: "PickupZone", required: true },
    pickupZoneCode: { type: String, required: true, uppercase: true, trim: true },
    destinationPoint: { type: geoPointSchema, required: true },
    destinationDisplayArea: { type: String, required: true, trim: true, maxlength: 80 },
    partySize: { type: Number, required: true, min: 1, max: 3, default: 1 },
    ridePreference: {
      type: String,
      enum: ["solo", "shared", "either"],
      required: true,
      default: "either",
    },
    maxExtraDetourMinutes: { type: Number, required: true, min: 0, max: 30, default: 10 },
    maxExtraDetourMeters: { type: Number, required: true, min: 0, max: 6000, default: 2500 },
    maxEstimatedFarePaise: { type: Number, min: 0, max: 200000, default: null },
    preferredVehicleCategory: {
      type: String,
      enum: ["auto_rickshaw", "electric_auto", "shared_shuttle", "van", "cab"],
      default: null,
    },
    accessibilityRequired: { type: Boolean, required: true, default: false },
    remindersEnabled: { type: Boolean, required: true, default: true },
    reminderLeadMinutes: { type: Number, required: true, min: 15, max: 180, default: 60 },
    reminderEventKey: { type: String, required: true, trim: true },
    reminderSentAtUtc: { type: Date, default: null },
    hasDateOverride: { type: Boolean, required: true, default: false },
    reviewSnapshot: {
      type: {
        computedAtUtc: { type: Date, required: true },
        validUntilUtc: { type: Date, required: true },
        routeDistanceMeters: { type: Number, required: true, min: 0 },
        routeDurationMinutes: { type: Number, required: true, min: 0 },
        soloEstimatedPaise: { type: Number, required: true, min: 0 },
        sharedEstimatedPaise: { type: Number, min: 0, default: null },
        farePolicyVersionTag: { type: String, required: true },
        routingProviderId: { type: String, required: true },
        provenance: { type: String, required: true },
        quoteHash: { type: String, required: true },
        blockedReason: { type: String, default: null },
      },
      _id: false,
      default: null,
    },
    perOccurrenceConsentGranted: { type: Boolean, required: true, default: false },
    consentedAtUtc: { type: Date, default: null },
    consentedQuoteHash: { type: String, default: null },
    consentedOption: { type: String, enum: ["solo", "shared"], default: null },
    poolingIntentId: { type: Schema.Types.ObjectId, ref: "PoolingIntent", default: null },
    poolingProposalId: { type: Schema.Types.ObjectId, ref: "PoolingProposal", default: null },
    poolingQuoteVersion: { type: Number, default: null },
    rideRequestId: { type: Schema.Types.ObjectId, ref: "RideRequest", default: null },
    rideId: { type: Schema.Types.ObjectId, ref: "Ride", default: null },
    handoffIdempotencyKey: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: [
        "planned",
        "review_available",
        "consented",
        "handoff_pending",
        "handed_off",
        "fulfilled",
        "skipped",
        "expired",
        "blocked",
        "cancelled",
      ],
      required: true,
      default: "planned",
    },
    active: { type: Boolean, required: true, default: true },
    version: { type: Number, required: true, default: 1, min: 1 },
    retryCount: { type: Number, required: true, default: 0, min: 0 },
    lastErrorCode: { type: String, trim: true, maxlength: 80, default: null },
    lastErrorNote: { type: String, trim: true, maxlength: 240, default: null },
    closedReason: { type: String, trim: true, maxlength: 240, default: null },
  },
  { timestamps: true, collection: "CommuteOccurrences" }
);

commuteOccurrenceSchema.index({ passengerUserId: 1, localDate: 1, status: 1 });
commuteOccurrenceSchema.index({ scheduledCommuteId: 1, localDate: 1 });
commuteOccurrenceSchema.index({ active: 1, status: 1, nextActionAtUtc: 1 });
commuteOccurrenceSchema.index({
  dataMode: 1,
  stationCode: 1,
  pickupZoneCode: 1,
  direction: 1,
  active: 1,
  desiredDepartureUtc: 1,
});
// Enforce per-participant 1-to-1 downstream linkage (pooled RideRequests cleanly span 1 occurrence per rider)
commuteOccurrenceSchema.index(
  { poolingIntentId: 1 },
  { unique: true, partialFilterExpression: { poolingIntentId: { $type: "objectId" } } }
);
commuteOccurrenceSchema.index(
  { rideRequestId: 1, passengerUserId: 1 },
  { unique: true, partialFilterExpression: { rideRequestId: { $type: "objectId" } } }
);
commuteOccurrenceSchema.index({ rideId: 1 }, { sparse: true });

export const CommuteOccurrenceModel: Model<ICommuteOccurrence> =
  mongoose.models.CommuteOccurrence ||
  mongoose.model<ICommuteOccurrence>("CommuteOccurrence", commuteOccurrenceSchema);
