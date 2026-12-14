import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface ICommuteIdempotencyRecord extends Document {
  actorUserId: Types.ObjectId;
  operation: string;
  idempotencyKey: string;
  payloadFingerprint: string;
  responseStatusCode: number;
  responseBody: Record<string, unknown>;
  expiresAtUtc: Date;
  createdAt: Date;
}

const commuteIdempotencyRecordSchema = new Schema<ICommuteIdempotencyRecord>(
  {
    actorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    operation: { type: String, required: true, trim: true, maxlength: 100 },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 120 },
    payloadFingerprint: { type: String, required: true, trim: true, maxlength: 80 },
    responseStatusCode: { type: Number, required: true },
    responseBody: { type: Schema.Types.Mixed, required: true },
    expiresAtUtc: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "CommuteIdempotencyRecords" }
);

commuteIdempotencyRecordSchema.index(
  { actorUserId: 1, operation: 1, idempotencyKey: 1 },
  { unique: true }
);
commuteIdempotencyRecordSchema.index({ expiresAtUtc: 1 }, { expireAfterSeconds: 0 });

export const CommuteIdempotencyRecordModel: Model<ICommuteIdempotencyRecord> =
  mongoose.models.CommuteIdempotencyRecord ||
  mongoose.model<ICommuteIdempotencyRecord>("CommuteIdempotencyRecord", commuteIdempotencyRecordSchema);
