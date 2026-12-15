import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";
import type { VehicleCategory } from "./Vehicle.model.js";

export type RideRequestStatus =
  | "awaiting_dispatch_consent"
  | "searching"
  | "offer_pending"
  | "assigned"
  | "cancelled"
  | "expired"
  | "no_driver";

export interface IRideRequestParticipantSnapshot {
  passengerUserId: Types.ObjectId;
  intentId?: Types.ObjectId | null;
  intentVersionAtQuote?: number | null;
  sourceCommuteOccurrenceId?: Types.ObjectId | null;
  partySize: number;
  dropoffPoint: {
    type: "Point";
    coordinates: [number, number];
  } | null;
  coarseDestinationLabel: string;
  soloEstimatedPaise: number | null;
  acceptedSharePaise: number;
  dispatchConsentGranted: boolean;
  dispatchConsentedAtUtc?: Date | null;
}

export interface IRideRequest extends Document {
  requestCode: string;
  dataMode: PositioningDataMode;
  requestType: "individual" | "pooled";
  sourceProposalId?: Types.ObjectId | null;
  sourceProposalQuoteVersion?: number | null;
  sourcePoolHoldId?: Types.ObjectId | null;
  initiatorUserId: Types.ObjectId;
  corridorId: string;
  pickupStationId: Types.ObjectId;
  pickupStationCode: string;
  pickupZoneId: Types.ObjectId;
  pickupZoneCode: string;
  pickupZoneReviewStatus: string;
  pickupZoneOperationalStatus: string;
  isSimulatedZoneFallback: boolean;
  requiredSeats: number;
  vehicleCategory: VehicleCategory;
  accessibilityRequired: boolean;
  requestedDepartureUtc: Date;
  simulationConsentGranted: boolean;
  fareSnapshot: {
    currency: "INR";
    totalEstimatedPaise: number;
    farePolicyVersionTag: string;
    quoteHash: string;
    provenance: string;
    isFictionalSimulationTariff: boolean;
    routingProviderId: string;
    routingProvenance: string;
    routingDisclaimer: string;
    totalDistanceMeters: number;
    totalDurationMinutes: number;
    itineraryStops: Array<{
      stopIndex: number;
      action: "pickup" | "drop_off";
      passengerUserId?: Types.ObjectId | null;
      displayLabel: string;
      distanceFromPrevMeters: number;
      onboardSeatsAfter: number;
    }>;
  };
  participants: IRideRequestParticipantSnapshot[];
  rejectedDriverProfileIds: Types.ObjectId[];
  offerRoundsCompleted: number;
  status: RideRequestStatus;
  active: boolean;
  version: number;
  expiresAtUtc: Date;
  assignedRideId?: Types.ObjectId | null;
  closedReason?: string | null;
  idempotencyKey?: string | null;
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

const rideRequestSchema = new Schema<IRideRequest>(
  {
    requestCode: { type: String, required: true, unique: true, trim: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    requestType: { type: String, enum: ["individual", "pooled"], required: true },
    sourceProposalId: { type: Schema.Types.ObjectId, ref: "PoolingProposal", default: null },
    sourceProposalQuoteVersion: { type: Number, default: null },
    sourcePoolHoldId: { type: Schema.Types.ObjectId, ref: "PoolingCapacityHold", default: null },
    initiatorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    corridorId: { type: String, required: true, default: "purple-indiranagar-whitefield" },
    pickupStationId: { type: Schema.Types.ObjectId, ref: "MetroStation", required: true },
    pickupStationCode: { type: String, required: true, uppercase: true, trim: true },
    pickupZoneId: { type: Schema.Types.ObjectId, ref: "PickupZone", required: true },
    pickupZoneCode: { type: String, required: true, uppercase: true, trim: true },
    pickupZoneReviewStatus: { type: String, required: true },
    pickupZoneOperationalStatus: { type: String, required: true },
    isSimulatedZoneFallback: { type: Boolean, required: true, default: true },
    requiredSeats: { type: Number, required: true, min: 1, max: 6 },
    vehicleCategory: {
      type: String,
      enum: ["auto_rickshaw", "electric_auto", "shared_shuttle", "van", "cab"],
      required: true,
      default: "auto_rickshaw",
    },
    accessibilityRequired: { type: Boolean, default: false },
    requestedDepartureUtc: { type: Date, required: true },
    simulationConsentGranted: { type: Boolean, required: true },
    fareSnapshot: {
      currency: { type: String, enum: ["INR"], required: true, default: "INR" },
      totalEstimatedPaise: { type: Number, required: true, min: 0 },
      farePolicyVersionTag: { type: String, required: true },
      quoteHash: { type: String, required: true },
      provenance: { type: String, required: true },
      isFictionalSimulationTariff: { type: Boolean, required: true, default: true },
      routingProviderId: { type: String, required: true },
      routingProvenance: { type: String, required: true },
      routingDisclaimer: { type: String, required: true },
      totalDistanceMeters: { type: Number, required: true, min: 0 },
      totalDurationMinutes: { type: Number, required: true, min: 0 },
      itineraryStops: {
        type: [
          new Schema(
            {
              stopIndex: { type: Number, required: true },
              action: { type: String, enum: ["pickup", "drop_off"], required: true },
              passengerUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
              displayLabel: { type: String, required: true },
              distanceFromPrevMeters: { type: Number, required: true },
              onboardSeatsAfter: { type: Number, required: true },
            },
            { _id: false }
          ),
        ],
        required: true,
      },
    },
    participants: {
      type: [
        new Schema(
          {
            passengerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
            intentId: { type: Schema.Types.ObjectId, ref: "PoolingIntent", default: null },
            intentVersionAtQuote: { type: Number, default: null },
            sourceCommuteOccurrenceId: {
              type: Schema.Types.ObjectId,
              ref: "CommuteOccurrence",
              default: null,
            },
            partySize: { type: Number, required: true, min: 1, max: 4 },
            dropoffPoint: { type: geoPointSchema, default: null },
            coarseDestinationLabel: { type: String, required: true, trim: true, maxlength: 120 },
            soloEstimatedPaise: { type: Number, default: null },
            acceptedSharePaise: { type: Number, required: true, min: 0 },
            dispatchConsentGranted: { type: Boolean, required: true, default: false },
            dispatchConsentedAtUtc: { type: Date, default: null },
          },
          { _id: false }
        ),
      ],
      required: true,
    },
    rejectedDriverProfileIds: [{ type: Schema.Types.ObjectId, ref: "DriverProfile" }],
    offerRoundsCompleted: { type: Number, required: true, default: 0 },
    status: {
      type: String,
      enum: [
        "awaiting_dispatch_consent",
        "searching",
        "offer_pending",
        "assigned",
        "cancelled",
        "expired",
        "no_driver",
      ],
      required: true,
      default: "awaiting_dispatch_consent",
    },
    active: { type: Boolean, required: true, default: true },
    version: { type: Number, required: true, default: 1 },
    expiresAtUtc: { type: Date, required: true },
    assignedRideId: { type: Schema.Types.ObjectId, ref: "Ride", default: null },
    closedReason: { type: String, trim: true, maxlength: 240, default: null },
    idempotencyKey: { type: String, trim: true, maxlength: 120, default: null },
  },
  { timestamps: true, collection: "RideRequests" }
);

// Guarantees at most one RideRequest ever converts from a single Phase 7 PoolingProposal
rideRequestSchema.index(
  { sourceProposalId: 1 },
  { unique: true, partialFilterExpression: { sourceProposalId: { $type: "objectId" } } }
);
// Guarantees at most one active RideRequest per participant passenger at a time
rideRequestSchema.index(
  { "participants.passengerUserId": 1 },
  { unique: true, partialFilterExpression: { active: true } }
);
// Guarantees at most one RideRequest per scheduled commute occurrence
rideRequestSchema.index(
  { "participants.sourceCommuteOccurrenceId": 1 },
  {
    unique: true,
    partialFilterExpression: { "participants.sourceCommuteOccurrenceId": { $type: "objectId" } },
  }
);
rideRequestSchema.index({ dataMode: 1, status: 1, expiresAtUtc: 1 });
rideRequestSchema.index({ pickupStationCode: 1, dataMode: 1, createdAt: -1 });

export const RideRequestModel: Model<IRideRequest> =
  mongoose.models.RideRequest ||
  mongoose.model<IRideRequest>("RideRequest", rideRequestSchema);
