import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface IRideIdempotencyRecord extends Document {
  actorUserId: Types.ObjectId;
  operation: string;
  idempotencyKey: string;
  requestHash: string;
  statusCode: number;
  responseBody: Record<string, unknown>;
  expiresAtUtc: Date;
  createdAt: Date;
}

const rideIdempotencyRecordSchema = new Schema<IRideIdempotencyRecord>(
  {
    actorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    operation: { type: String, required: true, trim: true },
    idempotencyKey: { type: String, required: true, trim: true },
    requestHash: { type: String, required: true },
    statusCode: { type: Number, required: true },
    responseBody: { type: Schema.Types.Mixed, required: true },
    expiresAtUtc: { type: Date, required: true },
  },
  { timestamps: true, collection: "RideIdempotencyRecords" }
);

rideIdempotencyRecordSchema.index(
  { actorUserId: 1, operation: 1, idempotencyKey: 1 },
  { unique: true }
);
rideIdempotencyRecordSchema.index({ expiresAtUtc: 1 }, { expireAfterSeconds: 0 });

export const RideIdempotencyRecordModel: Model<IRideIdempotencyRecord> =
  mongoose.models.RideIdempotencyRecord ||
  mongoose.model<IRideIdempotencyRecord>("RideIdempotencyRecord", rideIdempotencyRecordSchema);
