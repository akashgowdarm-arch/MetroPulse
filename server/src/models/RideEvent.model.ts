import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";

export type RideEventType =
  | "request.created"
  | "request.confirmed"
  | "request.search_started"
  | "request.no_driver"
  | "request.cancelled"
  | "request.expired"
  | "offer.created"
  | "offer.accepted"
  | "offer.declined"
  | "offer.expired"
  | "ride.assigned"
  | "ride.en_route"
  | "ride.arrived"
  | "ride.boarding_started"
  | "pickup.code_issued"
  | "pickup.verified"
  | "pickup.failed"
  | "participant.boarded"
  | "participant.dropped_off"
  | "participant.no_show"
  | "participant.cancelled"
  | "ride.started"
  | "ride.completed"
  | "ride.cancelled"
  | "ride.interrupted"
  | "ride.location_updated"
  | "ride.admin_flagged"
  | "chat.message_created";

export interface IRideEvent extends Document {
  eventKey?: string | null;
  rideId?: Types.ObjectId | null;
  rideRequestId?: Types.ObjectId | null;
  partyUserId?: Types.ObjectId | null;
  dataMode: PositioningDataMode;
  sequence: number;
  aggregateVersion: number;
  eventType: RideEventType;
  actorUserId?: Types.ObjectId | null;
  actorRole: string;
  stationCode: string;
  zoneCode: string;
  reasonCode?: string | null;
  safeSummary: string;
  provenance: string;
  metricsSnapshot?: {
    partiesCount?: number;
    seatsReserved?: number;
    seatOccupancyRatio?: number;
    estimatedWaitSeconds?: number | null;
    pickupLeadSeconds?: number | null;
    routeDistanceMeters?: number | null;
  } | null;
  occurredAtUtc: Date;
  createdAt: Date;
}

const rideEventSchema = new Schema<IRideEvent>(
  {
    eventKey: { type: String, trim: true, default: null },
    rideId: { type: Schema.Types.ObjectId, ref: "Ride", default: null },
    rideRequestId: { type: Schema.Types.ObjectId, ref: "RideRequest", default: null },
    partyUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    sequence: { type: Number, required: true, min: 1 },
    aggregateVersion: { type: Number, required: true, default: 1 },
    eventType: { type: String, required: true, trim: true },
    actorUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    actorRole: { type: String, required: true, trim: true },
    stationCode: { type: String, required: true, uppercase: true, trim: true },
    zoneCode: { type: String, required: true, uppercase: true, trim: true },
    reasonCode: { type: String, trim: true, maxlength: 100, default: null },
    safeSummary: { type: String, required: true, trim: true, maxlength: 260 },
    provenance: { type: String, required: true, trim: true, default: "SIMULATED" },
    metricsSnapshot: {
      type: new Schema(
        {
          partiesCount: { type: Number, default: null },
          seatsReserved: { type: Number, default: null },
          seatOccupancyRatio: { type: Number, default: null },
          estimatedWaitSeconds: { type: Number, default: null },
          pickupLeadSeconds: { type: Number, default: null },
          routeDistanceMeters: { type: Number, default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    occurredAtUtc: { type: Date, required: true },
  },
  { timestamps: true, collection: "RideEvents" }
);

rideEventSchema.index(
  { eventKey: 1 },
  { unique: true, partialFilterExpression: { eventKey: { $type: "string" } } }
);
rideEventSchema.index(
  { rideId: 1, sequence: 1 },
  { unique: true, partialFilterExpression: { rideId: { $type: "objectId" } } }
);
rideEventSchema.index({ rideRequestId: 1, sequence: 1 });
rideEventSchema.index({ dataMode: 1, eventType: 1, occurredAtUtc: -1 });

export const RideEventModel: Model<IRideEvent> =
  mongoose.models.RideEvent || mongoose.model<IRideEvent>("RideEvent", rideEventSchema);
