import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface IDisruptionIdempotencyRecord extends Document {
  actorUserId: Types.ObjectId;
  operation: string;
  idempotencyKey: string;
  payloadFingerprint: string;
  responseStatusCode: number;
  responseBody: Record<string, unknown>;
  expiresAtUtc: Date;
  createdAt: Date;
  updatedAt: Date;
}

const disruptionIdempotencyRecordSchema = new Schema<IDisruptionIdempotencyRecord>(
  {
    actorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    operation: { type: String, required: true, trim: true, maxlength: 80 },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 120 },
    payloadFingerprint: { type: String, required: true, trim: true, maxlength: 64 },
    responseStatusCode: { type: Number, required: true },
    responseBody: { type: Schema.Types.Mixed, required: true },
    expiresAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 24 * 3600_000),
    },
  },
  { timestamps: true, collection: "DisruptionIdempotencyRecords" }
);

disruptionIdempotencyRecordSchema.index(
  { actorUserId: 1, operation: 1, idempotencyKey: 1 },
  { unique: true }
);
disruptionIdempotencyRecordSchema.index({ expiresAtUtc: 1 }, { expireAfterSeconds: 0 });

export const DisruptionIdempotencyRecordModel: Model<IDisruptionIdempotencyRecord> =
  mongoose.models.DisruptionIdempotencyRecord ||
  mongoose.model<IDisruptionIdempotencyRecord>(
    "DisruptionIdempotencyRecord",
    disruptionIdempotencyRecordSchema
  );
