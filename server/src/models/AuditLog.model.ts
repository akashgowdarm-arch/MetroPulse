import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export type AuditOperationResult = "success" | "failure" | "denied";

export interface IAuditLog extends Document {
  actorUserId?: Types.ObjectId | null;
  actorRole: string;
  actionType: string;
  targetResource: string;
  targetId?: string | null;
  safeMetadata: Record<string, unknown>;
  correlationId: string;
  result: AuditOperationResult;
  timestampUtc: Date;
}

const auditLogSchema = new Schema<IAuditLog>(
  {
    actorUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    actorRole: {
      type: String,
      required: true,
      default: "anonymous",
      maxlength: 40,
    },
    actionType: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    targetResource: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    targetId: {
      type: String,
      trim: true,
      maxlength: 120,
      default: null,
    },
    safeMetadata: {
      type: Schema.Types.Mixed,
      default: {},
    },
    correlationId: {
      type: String,
      required: true,
      maxlength: 80,
    },
    result: {
      type: String,
      enum: ["success", "failure", "denied"],
      required: true,
    },
    timestampUtc: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
  },
  {
    collection: "AuditLogs",
    timestamps: false,
  }
);

auditLogSchema.index({ timestampUtc: -1 });
auditLogSchema.index({ actorUserId: 1, timestampUtc: -1 });
auditLogSchema.index({ actionType: 1, timestampUtc: -1 });
auditLogSchema.index({ targetResource: 1, targetId: 1, timestampUtc: -1 });

export const AuditLogModel: Model<IAuditLog> =
  mongoose.models.AuditLog ||
  mongoose.model<IAuditLog>("AuditLog", auditLogSchema);
