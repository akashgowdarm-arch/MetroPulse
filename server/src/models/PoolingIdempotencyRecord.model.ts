import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export interface IPoolingIdempotencyRecord extends Document {
  actorUserId: Types.ObjectId;
  operation: string;
  idempotencyKey: string;
  payloadFingerprint: string;
  responseStatusCode: number;
  responseBody: Record<string, unknown>;
  expiresAtUtc: Date;
  createdAt: Date;
}

const poolingIdempotencySchema = new Schema<IPoolingIdempotencyRecord>(
  {
    actorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    operation: { type: String, required: true, trim: true, maxlength: 64 },
    idempotencyKey: { type: String, required: true, trim: true, maxlength: 96 },
    payloadFingerprint: { type: String, required: true, maxlength: 128 },
    responseStatusCode: { type: Number, required: true, default: 200 },
    responseBody: { type: Schema.Types.Mixed, required: true },
    expiresAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  },
  {
    collection: "PoolingIdempotencyRecords",
    timestamps: { createdAt: true, updatedAt: false },
  }
);

poolingIdempotencySchema.index(
  { actorUserId: 1, operation: 1, idempotencyKey: 1 },
  { unique: true }
);
poolingIdempotencySchema.index({ expiresAtUtc: 1 }, { expireAfterSeconds: 0 });

export const PoolingIdempotencyRecordModel: Model<IPoolingIdempotencyRecord> =
  mongoose.models.PoolingIdempotencyRecord ||
  mongoose.model<IPoolingIdempotencyRecord>(
    "PoolingIdempotencyRecord",
    poolingIdempotencySchema
  );
