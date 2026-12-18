import mongoose, { Schema, type Document, type Model } from "mongoose";

export type UserRole = "passenger" | "driver" | "operator" | "admin";
export type AccountStatus = "active" | "suspended" | "pending_verification";
export type PreferredLanguage = "en" | "kn";

export interface IUser extends Document {
  fullName: string;
  email: string;
  phone?: string;
  firebaseUid?: string;
  passwordHash: string;
  role: UserRole;
  status: AccountStatus;
  emailVerified: boolean;
  phoneVerified: boolean;
  profileImageRef?: string | null;
  preferredLanguage: PreferredLanguage;
  tokenVersion: number;
  lastLoginAtUtc?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const userSchema = new Schema<IUser>(
  {
    fullName: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    phone: {
      type: String,
      trim: true,
      default: undefined,
    },
    firebaseUid: { type: String, unique: true, sparse: true, select: false },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ["passenger", "driver", "operator", "admin"],
      required: true,
      default: "passenger",
    },
    status: {
      type: String,
      enum: ["active", "suspended", "pending_verification"],
      required: true,
      default: "active",
    },
    emailVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
    phoneVerified: {
      type: Boolean,
      required: true,
      default: false,
    },
    profileImageRef: {
      type: String,
      default: null,
    },
    preferredLanguage: {
      type: String,
      enum: ["en", "kn"],
      required: true,
      default: "en",
    },
    tokenVersion: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    lastLoginAtUtc: {
      type: Date,
      default: null,
    },
  },
  {
    collection: "Users",
    timestamps: true,
    toJSON: {
      transform(_doc, ret: Record<string, unknown>) {
        delete ret.passwordHash;
        delete ret.__v;
        return ret;
      },
    },
  }
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index(
  { phone: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: "string" } } }
);
userSchema.index({ role: 1, status: 1, createdAt: -1 });

export const UserModel: Model<IUser> =
  mongoose.models.User || mongoose.model<IUser>("User", userSchema);
