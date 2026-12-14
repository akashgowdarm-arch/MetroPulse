import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export interface IFareParticipantBreakdown {
  intentId: Types.ObjectId;
  passengerUserId: Types.ObjectId;
  partySize: number;
  baseSharePaise: number;
  segmentDistanceSharePaise: number;
  durationSharePaise: number;
  remainderAdjustedPaise: number;
  partyTotalPaise: number;
  perSeatPaise: number;
  soloComparablePaise: number;
  estimatedSavingsPaise: number;
}

export interface IFareEstimate extends Document {
  proposalId: Types.ObjectId;
  quoteVersion: number;
  dataMode: PositioningDataMode;
  currency: "INR";
  groupTotalPaise: number;
  baseComponentPaise: number;
  distanceComponentPaise: number;
  durationComponentPaise: number;
  conservationVerified: boolean;
  policyVersionTag: string;
  attributionMethod: string;
  routingProviderId: string;
  routingProvenance: string;
  assumptions: string[];
  quoteHash: string;
  expiresAtUtc: Date;
  participantBreakdowns: IFareParticipantBreakdown[];
  createdAt: Date;
}

const participantBreakdownSchema = new Schema<IFareParticipantBreakdown>(
  {
    intentId: { type: Schema.Types.ObjectId, ref: "PoolingIntent", required: true },
    passengerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    partySize: { type: Number, required: true, min: 1 },
    baseSharePaise: { type: Number, required: true, min: 0 },
    segmentDistanceSharePaise: { type: Number, required: true, min: 0 },
    durationSharePaise: { type: Number, required: true, min: 0 },
    remainderAdjustedPaise: { type: Number, required: true },
    partyTotalPaise: { type: Number, required: true, min: 0 },
    perSeatPaise: { type: Number, required: true, min: 0 },
    soloComparablePaise: { type: Number, required: true, min: 0 },
    estimatedSavingsPaise: { type: Number, required: true },
  },
  { _id: false }
);

const fareEstimateSchema = new Schema<IFareEstimate>(
  {
    proposalId: {
      type: Schema.Types.ObjectId,
      ref: "PoolingProposal",
      required: true,
    },
    quoteVersion: { type: Number, required: true, min: 1 },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
    currency: { type: String, enum: ["INR"], required: true, default: "INR" },
    groupTotalPaise: { type: Number, required: true, min: 0 },
    baseComponentPaise: { type: Number, required: true, min: 0 },
    distanceComponentPaise: { type: Number, required: true, min: 0 },
    durationComponentPaise: { type: Number, required: true, min: 0 },
    conservationVerified: { type: Boolean, required: true, default: true },
    policyVersionTag: { type: String, required: true, trim: true },
    attributionMethod: { type: String, required: true, trim: true },
    routingProviderId: { type: String, required: true, trim: true },
    routingProvenance: { type: String, required: true, trim: true },
    assumptions: { type: [String], default: [] },
    quoteHash: { type: String, required: true, maxlength: 128 },
    expiresAtUtc: { type: Date, required: true },
    participantBreakdowns: { type: [participantBreakdownSchema], default: [] },
  },
  {
    collection: "FareEstimates",
    timestamps: { createdAt: true, updatedAt: false },
  }
);

fareEstimateSchema.index({ proposalId: 1, quoteVersion: 1 }, { unique: true });
fareEstimateSchema.index({ dataMode: 1, expiresAtUtc: 1 });

export const FareEstimateModel: Model<IFareEstimate> =
  mongoose.models.FareEstimate ||
  mongoose.model<IFareEstimate>("FareEstimate", fareEstimateSchema);
