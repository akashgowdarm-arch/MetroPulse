import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";
import type { PositioningDataMode } from "./DriverAvailability.model.js";
import type { VehicleCategory } from "./Vehicle.model.js";

export type CommuteLegLabel = "morning" | "evening" | "custom";
export type CommuteDirection = "station_to_destination" | "destination_to_station";
export type CommuteRidePreference = "solo" | "shared" | "either";
export type ScheduledCommuteStatus = "active" | "paused" | "archived";

export interface IScheduledCommute extends Document {
  commuteCode: string;
  passengerUserId: Types.ObjectId;
  nickname: string;
  legLabel: CommuteLegLabel;
  direction: CommuteDirection;
  dispatchSupported: boolean;
  dataMode: PositioningDataMode;
  status: ScheduledCommuteStatus;
  templateVersion: number;
  timezone: string;
  weekdays: number[];
  localTimeHHMM: string;
  startDateLocal: string;
  endDateLocal: string;
  departureFlexMinutes: number;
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
  planningConsentGranted: boolean;
  planningConsentedAtUtc: Date;
  pauseUntilDateLocal?: string | null;
  pausedAtUtc?: Date | null;
  archivedAtUtc?: Date | null;
  policyVersionTag: string;
  institutionLabel?: string | null;
  duplicatedFromCommuteId?: Types.ObjectId | null;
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

const scheduledCommuteSchema = new Schema<IScheduledCommute>(
  {
    commuteCode: { type: String, required: true, unique: true, trim: true },
    passengerUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    nickname: { type: String, required: true, trim: true, maxlength: 80 },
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
      default: "station_to_destination",
    },
    dispatchSupported: { type: Boolean, required: true, default: true },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true, default: "SIMULATED" },
    status: {
      type: String,
      enum: ["active", "paused", "archived"],
      required: true,
      default: "active",
    },
    templateVersion: { type: Number, required: true, default: 1, min: 1 },
    timezone: { type: String, required: true, default: "Asia/Kolkata" },
    weekdays: {
      type: [Number],
      required: true,
      validate: {
        validator: (days: number[]) =>
          Array.isArray(days) &&
          days.length >= 1 &&
          days.length <= 7 &&
          days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6),
        message: "Weekdays must be integers 0 (Sun) through 6 (Sat).",
      },
    },
    localTimeHHMM: {
      type: String,
      required: true,
      match: /^([01]\d|2[0-3]):[0-5]\d$/,
    },
    startDateLocal: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    endDateLocal: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
    },
    departureFlexMinutes: { type: Number, required: true, min: 5, max: 30, default: 10 },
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
    planningConsentGranted: { type: Boolean, required: true, default: false },
    planningConsentedAtUtc: { type: Date, required: true },
    pauseUntilDateLocal: { type: String, default: null },
    pausedAtUtc: { type: Date, default: null },
    archivedAtUtc: { type: Date, default: null },
    policyVersionTag: { type: String, required: true },
    institutionLabel: { type: String, trim: true, maxlength: 80, default: null },
    duplicatedFromCommuteId: { type: Schema.Types.ObjectId, ref: "ScheduledCommute", default: null },
  },
  { timestamps: true, collection: "ScheduledCommutes" }
);

scheduledCommuteSchema.index({ passengerUserId: 1, status: 1, updatedAt: -1 });
scheduledCommuteSchema.index({ status: 1, dataMode: 1, stationCode: 1 });
scheduledCommuteSchema.index({ passengerUserId: 1, startDateLocal: 1, endDateLocal: 1 });

export const ScheduledCommuteModel: Model<IScheduledCommute> =
  mongoose.models.ScheduledCommute ||
  mongoose.model<IScheduledCommute>("ScheduledCommute", scheduledCommuteSchema);
