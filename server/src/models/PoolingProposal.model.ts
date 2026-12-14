import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";
import type {
  PickupZoneOperationalStatus,
  PickupZoneReviewStatus,
} from "./PickupZone.model.js";

export type PoolingProposalState =
  | "pending_consent"
  | "accepted_by_all"
  | "cancelled"
  | "declined"
  | "expired"
  | "superseded"
  | "ready_for_phase8_handoff";

export type ParticipantConsentStatus =
  | "pending"
  | "accepted"
  | "declined"
  | "withdrawn";

export interface IPoolingRouteStop {
  stopIndex: number;
  action: "pickup" | "drop_off";
  displayLabel: string;
  distanceFromPrevMeters: number;
  onboardSeatsAfter: number;
  intentRefIndex: number;
}

export interface IPoolingParticipant {
  intentId: Types.ObjectId;
  passengerUserId: Types.ObjectId;
  intentVersionAtQuote: number;
  partySize: number;
  coarseDestinationLabel: string;
  soloDistanceMeters: number;
  soloDurationMinutes: number;
  inVehicleDistanceMeters: number;
  inVehicleDurationMinutes: number;
  additionalDistanceMeters: number;
  additionalDurationMinutes: number;
  pickupDelayMinutes: number;
  soloEstimatedPaise: number | null;
  sharedEstimatedPaise: number | null;
  perSeatPaise: number | null;
  estimatedSavingsPaise: number | null;
  savingsAvailable: boolean;
  consentStatus: ParticipantConsentStatus;
  respondedAtUtc?: Date | null;
}

export interface IPoolingProposal extends Document {
  proposalCode: string;
  dataMode: PositioningDataMode;
  corridorId: string;
  pickupStationId: Types.ObjectId;
  pickupStationCode: string;
  pickupZoneId: Types.ObjectId;
  pickupZoneCode: string;
  pickupZoneReviewStatus: PickupZoneReviewStatus;
  pickupZoneOperationalStatus: PickupZoneOperationalStatus;
  isSimulatedZoneFallback: boolean;
  quoteVersion: number;
  state: PoolingProposalState;
  active: boolean;
  requiredSeats: number;
  vehicleCategory: string;
  assumedVehicleCapacity: number;
  compatibilityScore: number;
  scoreBreakdown: {
    routeOverlapComponent: number;
    detourEfficiencyComponent: number;
    timeAlignmentComponent: number;
    directionAlignmentComponent: number;
    seatUtilizationComponent: number;
  };
  reasonCodes: string[];
  routeSummary: {
    routingProviderId: string;
    routingProvenance: "SIMULATED" | "ESTIMATED";
    routingDisclaimer: string;
    totalDistanceMeters: number;
    totalDurationMinutes: number;
    segmentOccupancyMaxSeats: number;
    stops: IPoolingRouteStop[];
  };
  participants: IPoolingParticipant[];
  fareSummary: {
    currency: "INR";
    totalGroupPaise: number;
    sumParticipantPaise: number;
    farePolicyVersionTag: string;
    attributionMethod: string;
    provenance: string;
    quoteHash: string;
    isFictionalSimulationTariff: boolean;
  };
  poolingPolicyVersionTag: string;
  consentDeadlineUtc: Date;
  committedAtUtc?: Date | null;
  closedReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const routeStopSchema = new Schema<IPoolingRouteStop>(
  {
    stopIndex: { type: Number, required: true, min: 0 },
    action: { type: String, enum: ["pickup", "drop_off"], required: true },
    displayLabel: { type: String, required: true, trim: true, maxlength: 120 },
    distanceFromPrevMeters: { type: Number, required: true, min: 0 },
    onboardSeatsAfter: { type: Number, required: true, min: 0 },
    intentRefIndex: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const participantSchema = new Schema<IPoolingParticipant>(
  {
    intentId: { type: Schema.Types.ObjectId, ref: "PoolingIntent", required: true },
    passengerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    intentVersionAtQuote: { type: Number, required: true, min: 1 },
    partySize: { type: Number, required: true, min: 1, max: 4 },
    coarseDestinationLabel: { type: String, required: true, trim: true, maxlength: 120 },
    soloDistanceMeters: { type: Number, required: true, min: 0 },
    soloDurationMinutes: { type: Number, required: true, min: 0 },
    inVehicleDistanceMeters: { type: Number, required: true, min: 0 },
    inVehicleDurationMinutes: { type: Number, required: true, min: 0 },
    additionalDistanceMeters: { type: Number, required: true, min: 0 },
    additionalDurationMinutes: { type: Number, required: true, min: 0 },
    pickupDelayMinutes: { type: Number, required: true, min: 0 },
    soloEstimatedPaise: { type: Number, default: null },
    sharedEstimatedPaise: { type: Number, default: null },
    perSeatPaise: { type: Number, default: null },
    estimatedSavingsPaise: { type: Number, default: null },
    savingsAvailable: { type: Boolean, required: true, default: false },
    consentStatus: {
      type: String,
      enum: ["pending", "accepted", "declined", "withdrawn"],
      required: true,
      default: "pending",
    },
    respondedAtUtc: { type: Date, default: null },
  },
  { _id: false }
);

const poolingProposalSchema = new Schema<IPoolingProposal>(
  {
    proposalCode: { type: String, required: true, trim: true, maxlength: 48 },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
    corridorId: { type: String, required: true, trim: true },
    pickupStationId: {
      type: Schema.Types.ObjectId,
      ref: "MetroStation",
      required: true,
    },
    pickupStationCode: { type: String, required: true, uppercase: true, trim: true },
    pickupZoneId: { type: Schema.Types.ObjectId, ref: "PickupZone", required: true },
    pickupZoneCode: { type: String, required: true, uppercase: true, trim: true },
    pickupZoneReviewStatus: {
      type: String,
      enum: ["candidate", "reviewed", "field_verified", "rejected", "deactivated"],
      required: true,
    },
    pickupZoneOperationalStatus: {
      type: String,
      enum: ["candidate", "active", "inactive"],
      required: true,
    },
    isSimulatedZoneFallback: { type: Boolean, required: true, default: true },
    quoteVersion: { type: Number, required: true, min: 1, default: 1 },
    state: {
      type: String,
      enum: [
        "pending_consent",
        "accepted_by_all",
        "cancelled",
        "declined",
        "expired",
        "superseded",
        "ready_for_phase8_handoff",
      ],
      required: true,
      default: "pending_consent",
    },
    active: { type: Boolean, required: true, default: true },
    requiredSeats: { type: Number, required: true, min: 1, max: 12 },
    vehicleCategory: { type: String, required: true, default: "auto_rickshaw" },
    assumedVehicleCapacity: { type: Number, required: true, min: 1, max: 12 },
    compatibilityScore: { type: Number, required: true, min: 0, max: 100 },
    scoreBreakdown: {
      type: {
        routeOverlapComponent: { type: Number, required: true },
        detourEfficiencyComponent: { type: Number, required: true },
        timeAlignmentComponent: { type: Number, required: true },
        directionAlignmentComponent: { type: Number, required: true },
        seatUtilizationComponent: { type: Number, required: true },
      },
      _id: false,
      required: true,
    },
    reasonCodes: { type: [String], default: [] },
    routeSummary: {
      type: {
        routingProviderId: { type: String, required: true },
        routingProvenance: {
          type: String,
          enum: ["SIMULATED", "ESTIMATED"],
          required: true,
        },
        routingDisclaimer: { type: String, required: true },
        totalDistanceMeters: { type: Number, required: true, min: 0 },
        totalDurationMinutes: { type: Number, required: true, min: 0 },
        segmentOccupancyMaxSeats: { type: Number, required: true, min: 1 },
        stops: { type: [routeStopSchema], default: [] },
      },
      _id: false,
      required: true,
    },
    participants: { type: [participantSchema], default: [] },
    fareSummary: {
      type: {
        currency: { type: String, enum: ["INR"], required: true, default: "INR" },
        totalGroupPaise: { type: Number, required: true, min: 0 },
        sumParticipantPaise: { type: Number, required: true, min: 0 },
        farePolicyVersionTag: { type: String, required: true },
        attributionMethod: { type: String, required: true },
        provenance: { type: String, required: true },
        quoteHash: { type: String, required: true },
        isFictionalSimulationTariff: { type: Boolean, required: true, default: true },
      },
      _id: false,
      required: true,
    },
    poolingPolicyVersionTag: { type: String, required: true },
    consentDeadlineUtc: { type: Date, required: true },
    committedAtUtc: { type: Date, default: null },
    closedReason: { type: String, trim: true, maxlength: 200, default: null },
  },
  {
    collection: "PoolingProposals",
    timestamps: true,
  }
);

poolingProposalSchema.index({ proposalCode: 1 }, { unique: true });
poolingProposalSchema.index({ dataMode: 1, state: 1, consentDeadlineUtc: 1 });
poolingProposalSchema.index({ "participants.passengerUserId": 1, createdAt: -1 });
poolingProposalSchema.index({ "participants.intentId": 1, active: 1 });

export const PoolingProposalModel: Model<IPoolingProposal> =
  mongoose.models.PoolingProposal ||
  mongoose.model<IPoolingProposal>("PoolingProposal", poolingProposalSchema);
