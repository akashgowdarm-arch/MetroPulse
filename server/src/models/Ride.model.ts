import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";
import type { VehicleCategory } from "./Vehicle.model.js";

export type RideStatus =
  | "assigned"
  | "driver_en_route"
  | "driver_arrived"
  | "boarding"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "interrupted";

export interface IRideItineraryStop {
  stopIndex: number;
  action: "pickup" | "drop_off";
  passengerUserId?: Types.ObjectId | null;
  displayLabel: string;
  distanceFromPrevMeters: number;
  onboardSeatsAfter: number;
  status: "pending" | "reached" | "skipped";
  reachedAtUtc?: Date | null;
}

export interface IRide extends Document {
  rideCode: string;
  rideRequestId: Types.ObjectId;
  sourceProposalId?: Types.ObjectId | null;
  sourcePoolHoldId?: Types.ObjectId | null;
  dataMode: PositioningDataMode;
  rideType: "solo" | "pooled";
  corridorId: string;
  pickupStationId: Types.ObjectId;
  pickupStationCode: string;
  pickupZoneId: Types.ObjectId;
  pickupZoneCode: string;
  pickupZoneReviewStatus: string;
  pickupZoneOperationalStatus: string;
  isSimulatedZoneFallback: boolean;
  driverProfileId: Types.ObjectId;
  driverUserId: Types.ObjectId;
  vehicleId: Types.ObjectId;
  operatorId?: Types.ObjectId | null;
  driverDisplayName: string;
  vehicleCategory: VehicleCategory;
  vehicleRegistrationDisplay: string;
  vehicleSeatingCapacity: number;
  requiredSeats: number;
  status: RideStatus;
  active: boolean;
  aggregateVersion: number;
  itineraryStops: IRideItineraryStop[];
  totalEstimatedFarePaise: number;
  currency: "INR";
  farePolicyVersionTag: string;
  quoteHash: string;
  isFictionalSimulationTariff: boolean;
  routingProviderId: string;
  routingProvenance: string;
  routingDisclaimer: string;
  totalDistanceMeters: number;
  totalDurationMinutes: number;
  latestDriverLocation?: {
    source: string;
    stationCode?: string | null;
    displayLabel: string;
    updatedAtUtc?: Date | null;
    isSimulated: boolean;
  } | null;
  assignedAtUtc: Date;
  enRouteAtUtc?: Date | null;
  arrivedAtUtc?: Date | null;
  boardingStartedAtUtc?: Date | null;
  startedAtUtc?: Date | null;
  completedAtUtc?: Date | null;
  cancelledAtUtc?: Date | null;
  interruptedAtUtc?: Date | null;
  terminalReasonCode?: string | null;
  terminalReasonNote?: string | null;
  supportFlaggedAtUtc?: Date | null;
  supportNotes?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const rideSchema = new Schema<IRide>(
  {
    rideCode: { type: String, required: true, unique: true, trim: true },
    rideRequestId: { type: Schema.Types.ObjectId, ref: "RideRequest", required: true, unique: true },
    sourceProposalId: { type: Schema.Types.ObjectId, ref: "PoolingProposal", default: null },
    sourcePoolHoldId: { type: Schema.Types.ObjectId, ref: "PoolingCapacityHold", default: null },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    rideType: { type: String, enum: ["solo", "pooled"], required: true },
    corridorId: { type: String, required: true, default: "purple-indiranagar-whitefield" },
    pickupStationId: { type: Schema.Types.ObjectId, ref: "MetroStation", required: true },
    pickupStationCode: { type: String, required: true, uppercase: true, trim: true },
    pickupZoneId: { type: Schema.Types.ObjectId, ref: "PickupZone", required: true },
    pickupZoneCode: { type: String, required: true, uppercase: true, trim: true },
    pickupZoneReviewStatus: { type: String, required: true },
    pickupZoneOperationalStatus: { type: String, required: true },
    isSimulatedZoneFallback: { type: Boolean, required: true, default: true },
    driverProfileId: { type: Schema.Types.ObjectId, ref: "DriverProfile", required: true },
    driverUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    vehicleId: { type: Schema.Types.ObjectId, ref: "Vehicle", required: true },
    operatorId: { type: Schema.Types.ObjectId, ref: "MobilityOperator", default: null },
    driverDisplayName: { type: String, required: true, trim: true },
    vehicleCategory: {
      type: String,
      enum: ["auto_rickshaw", "electric_auto", "shared_shuttle", "van", "cab"],
      required: true,
    },
    vehicleRegistrationDisplay: { type: String, required: true, trim: true },
    vehicleSeatingCapacity: { type: Number, required: true, min: 1 },
    requiredSeats: { type: Number, required: true, min: 1 },
    status: {
      type: String,
      enum: [
        "assigned",
        "driver_en_route",
        "driver_arrived",
        "boarding",
        "in_progress",
        "completed",
        "cancelled",
        "interrupted",
      ],
      required: true,
      default: "assigned",
    },
    active: { type: Boolean, required: true, default: true },
    aggregateVersion: { type: Number, required: true, default: 1 },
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
            status: { type: String, enum: ["pending", "reached", "skipped"], default: "pending" },
            reachedAtUtc: { type: Date, default: null },
          },
          { _id: false }
        ),
      ],
      required: true,
    },
    totalEstimatedFarePaise: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: ["INR"], required: true, default: "INR" },
    farePolicyVersionTag: { type: String, required: true },
    quoteHash: { type: String, required: true },
    isFictionalSimulationTariff: { type: Boolean, required: true, default: true },
    routingProviderId: { type: String, required: true },
    routingProvenance: { type: String, required: true },
    routingDisclaimer: { type: String, required: true },
    totalDistanceMeters: { type: Number, required: true, min: 0 },
    totalDurationMinutes: { type: Number, required: true, min: 0 },
    latestDriverLocation: {
      type: new Schema(
        {
          source: { type: String, required: true },
          stationCode: { type: String, default: null },
          displayLabel: { type: String, required: true },
          updatedAtUtc: { type: Date, default: null },
          isSimulated: { type: Boolean, required: true, default: true },
        },
        { _id: false }
      ),
      default: null,
    },
    assignedAtUtc: { type: Date, required: true },
    enRouteAtUtc: { type: Date, default: null },
    arrivedAtUtc: { type: Date, default: null },
    boardingStartedAtUtc: { type: Date, default: null },
    startedAtUtc: { type: Date, default: null },
    completedAtUtc: { type: Date, default: null },
    cancelledAtUtc: { type: Date, default: null },
    interruptedAtUtc: { type: Date, default: null },
    terminalReasonCode: { type: String, trim: true, maxlength: 80, default: null },
    terminalReasonNote: { type: String, trim: true, maxlength: 300, default: null },
    supportFlaggedAtUtc: { type: Date, default: null },
    supportNotes: { type: String, trim: true, maxlength: 400, default: null },
  },
  { timestamps: true, collection: "Rides" }
);

// Guarantees at most one active Ride per driver and per vehicle
rideSchema.index(
  { driverProfileId: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);
rideSchema.index(
  { vehicleId: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);
rideSchema.index(
  { sourceProposalId: 1 },
  { unique: true, partialFilterExpression: { sourceProposalId: { $type: "objectId" } } }
);
rideSchema.index({ driverUserId: 1, active: 1, createdAt: -1 });
rideSchema.index({ operatorId: 1, dataMode: 1, status: 1, createdAt: -1 });
rideSchema.index({ dataMode: 1, status: 1, createdAt: -1 });

export const RideModel: Model<IRide> =
  mongoose.models.Ride || mongoose.model<IRide>("Ride", rideSchema);
