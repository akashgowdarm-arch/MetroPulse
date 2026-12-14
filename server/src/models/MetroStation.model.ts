import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export type StationOperationalStatus = "operational" | "partial" | "closed" | "planned";
export type StationReviewState = "candidate" | "reviewed" | "approved" | "archived";

export interface IStationEntrance {
  entranceId: string;
  name: string;
  location: {
    type: "Point";
    coordinates: [number, number]; // [longitude, latitude]
  };
}

export interface IMetroStation extends Document {
  stationCode: string;
  canonicalName: string;
  kannadaName?: string | null;
  aliases: string[];
  line: "purple";
  corridorId: string;
  corridorOrder: number;
  isCorridorEndpoint: boolean;
  isLineTerminus: boolean;
  location: {
    type: "Point";
    coordinates: [number, number]; // [longitude, latitude]
  };
  coordinatePrecision: string;
  operationalStatus: StationOperationalStatus;
  entrances: IStationEntrance[];
  eastboundOffsetSecondsFromIdn: number;
  westboundOffsetSecondsFromWhtm: number;
  sourceRef: string;
  datasetVersion: string;
  reviewState: StationReviewState;
  version: number;
  lastVerifiedAtUtc: Date;
  reviewedByAdminId?: Types.ObjectId | null;
  reviewedAtUtc?: Date | null;
  reviewReason?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const geoPointSchema = new Schema(
  {
    type: {
      type: String,
      enum: ["Point"],
      required: true,
      default: "Point",
    },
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
        message: "GeoJSON coordinates must be valid [longitude, latitude].",
      },
    },
  },
  { _id: false }
);

const metroStationSchema = new Schema<IMetroStation>(
  {
    stationCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      maxlength: 24,
    },
    canonicalName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    kannadaName: {
      type: String,
      trim: true,
      maxlength: 160,
      default: null,
    },
    aliases: {
      type: [String],
      default: [],
    },
    line: {
      type: String,
      enum: ["purple"],
      required: true,
      default: "purple",
    },
    corridorId: {
      type: String,
      required: true,
      trim: true,
    },
    corridorOrder: {
      type: Number,
      required: true,
      min: 1,
      max: 100,
    },
    isCorridorEndpoint: {
      type: Boolean,
      required: true,
      default: false,
    },
    isLineTerminus: {
      type: Boolean,
      required: true,
      default: false,
    },
    location: {
      type: geoPointSchema,
      required: true,
    },
    coordinatePrecision: {
      type: String,
      required: true,
      default: "osm_gtfs_station_centroid",
    },
    operationalStatus: {
      type: String,
      enum: ["operational", "partial", "closed", "planned"],
      required: true,
      default: "operational",
    },
    entrances: {
      type: [
        new Schema(
          {
            entranceId: { type: String, required: true },
            name: { type: String, required: true },
            location: { type: geoPointSchema, required: true },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    eastboundOffsetSecondsFromIdn: {
      type: Number,
      required: true,
      min: 0,
    },
    westboundOffsetSecondsFromWhtm: {
      type: Number,
      required: true,
      min: 0,
    },
    sourceRef: {
      type: String,
      required: true,
    },
    datasetVersion: {
      type: String,
      required: true,
    },
    reviewState: {
      type: String,
      enum: ["candidate", "reviewed", "approved", "archived"],
      required: true,
      default: "candidate",
    },
    version: {
      type: Number,
      required: true,
      default: 1,
      min: 1,
    },
    lastVerifiedAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    reviewedByAdminId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    reviewedAtUtc: {
      type: Date,
      default: null,
    },
    reviewReason: {
      type: String,
      trim: true,
      maxlength: 300,
      default: null,
    },
  },
  {
    collection: "MetroStations",
    timestamps: true,
  }
);

metroStationSchema.index({ stationCode: 1 }, { unique: true });
metroStationSchema.index({ location: "2dsphere" });
metroStationSchema.index({ corridorId: 1, corridorOrder: 1 }, { unique: true });
metroStationSchema.index({ line: 1, reviewState: 1, operationalStatus: 1 });
metroStationSchema.index({ aliases: 1 });

export const MetroStationModel: Model<IMetroStation> =
  mongoose.models.MetroStation ||
  mongoose.model<IMetroStation>("MetroStation", metroStationSchema);
