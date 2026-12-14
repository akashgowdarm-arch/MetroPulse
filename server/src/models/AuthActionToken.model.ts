import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export type AuthActionPurpose = "email_verification" | "password_reset";

export interface IAuthActionToken extends Document {
  userId: Types.ObjectId;
  purpose: AuthActionPurpose;
  tokenHash: string;
  expiresAt: Date;
  usedAtUtc?: Date | null;
  createdAt: Date;
}

const authActionTokenSchema = new Schema<IAuthActionToken>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    purpose: {
      type: String,
      enum: ["email_verification", "password_reset"],
      required: true,
    },
    tokenHash: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
    usedAtUtc: {
      type: Date,
      default: null,
    },
  },
  {
    collection: "AuthActionTokens",
    timestamps: { createdAt: true, updatedAt: false },
  }
);

authActionTokenSchema.index({ tokenHash: 1 }, { unique: true });
authActionTokenSchema.index({ userId: 1, purpose: 1, usedAtUtc: 1 });
authActionTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AuthActionTokenModel: Model<IAuthActionToken> =
  mongoose.models.AuthActionToken ||
  mongoose.model<IAuthActionToken>("AuthActionToken", authActionTokenSchema);
