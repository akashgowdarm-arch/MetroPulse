import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export type DisruptionImpactStatus =
  | "affected"
  | "possibly_affected"
  | "unaffected_within_known_scope"
  | "unknown";

export type DisruptionContextType =
  | "corridor"
  | "station"
  | "ad_hoc_journey"
  | "pooling_intent"
  | "ride_request"
  | "ride"
  | "commute_occurrence";

export interface IDisruptionAssessment extends Document {
  assessmentCode: string;
  dataMode: "SIMULATED" | "REAL";
  isSimulated: boolean;
  passengerUserId?: Types.ObjectId | null;
  contextType: DisruptionContextType;
  contextEntityId?: Types.ObjectId | null;
  corridorId: string;
  originStationCode?: string | null;
  originZoneCode?: string | null;
  direction?: "eastbound_whitefield" | "westbound_challaghatta" | "station_to_destination" | "destination_to_station" | null;
  status: DisruptionImpactStatus;
  explanation: string;
  uncertaintyReasons: string[];
  disruptionIds: Types.ObjectId[];
  disruptionCodes: string[];
  disruptionRevisionDigest: string;
  affectedStationCodes: string[];
  affectedZoneCodes: string[];
  evaluatedAtUtc: Date;
  expiresAtUtc: Date;
  createdAt: Date;
  updatedAt: Date;
}

const disruptionAssessmentSchema = new Schema<IDisruptionAssessment>(
  {
    assessmentCode: { type: String, required: true, unique: true, trim: true, maxlength: 48 },
    dataMode: { type: String, enum: ["SIMULATED", "REAL"], required: true },
    isSimulated: { type: Boolean, required: true, default: true },
    passengerUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    contextType: {
      type: String,
      enum: [
        "corridor",
        "station",
        "ad_hoc_journey",
        "pooling_intent",
        "ride_request",
        "ride",
        "commute_occurrence",
      ],
      required: true,
    },
    contextEntityId: { type: Schema.Types.ObjectId, default: null },
    corridorId: { type: String, required: true, trim: true, maxlength: 80 },
    originStationCode: { type: String, uppercase: true, trim: true, maxlength: 24, default: null },
    originZoneCode: { type: String, uppercase: true, trim: true, maxlength: 40, default: null },
    direction: { type: String, trim: true, maxlength: 40, default: null },
    status: {
      type: String,
      enum: ["affected", "possibly_affected", "unaffected_within_known_scope", "unknown"],
      required: true,
    },
    explanation: { type: String, required: true, trim: true, maxlength: 500 },
    uncertaintyReasons: { type: [String], default: [] },
    disruptionIds: {
      type: [{ type: Schema.Types.ObjectId, ref: "ServiceDisruption" }],
      default: [],
    },
    disruptionCodes: { type: [String], default: [] },
    disruptionRevisionDigest: { type: String, required: true, trim: true, maxlength: 64 },
    affectedStationCodes: { type: [String], default: [] },
    affectedZoneCodes: { type: [String], default: [] },
    evaluatedAtUtc: { type: Date, required: true },
    expiresAtUtc: { type: Date, required: true },
  },
  { timestamps: true, collection: "DisruptionAssessments" }
);

disruptionAssessmentSchema.index({ passengerUserId: 1, contextType: 1, evaluatedAtUtc: -1 });

export const DisruptionAssessmentModel: Model<IDisruptionAssessment> =
  mongoose.models.DisruptionAssessment ||
  mongoose.model<IDisruptionAssessment>(
    "DisruptionAssessment",
    disruptionAssessmentSchema
  );
