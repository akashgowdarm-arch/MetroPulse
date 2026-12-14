import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export type OperatorMembershipRole = "owner" | "manager" | "dispatcher" | "fleet_driver";
export type OperatorMembershipStatus =
  | "invited"
  | "active"
  | "declined"
  | "removed"
  | "suspended";

export interface IOperatorMembership extends Document {
  operatorId: Types.ObjectId;
  userId: Types.ObjectId;
  membershipRole: OperatorMembershipRole;
  status: OperatorMembershipStatus;
  invitedByUserId?: Types.ObjectId | null;
  invitedAtUtc: Date;
  acceptedAtUtc?: Date | null;
  permissions: string[];
  createdAt: Date;
  updatedAt: Date;
}

const operatorMembershipSchema = new Schema<IOperatorMembership>(
  {
    operatorId: {
      type: Schema.Types.ObjectId,
      ref: "MobilityOperator",
      required: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    membershipRole: {
      type: String,
      enum: ["owner", "manager", "dispatcher", "fleet_driver"],
      required: true,
      default: "fleet_driver",
    },
    status: {
      type: String,
      enum: ["invited", "active", "declined", "removed", "suspended"],
      required: true,
      default: "invited",
    },
    invitedByUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    invitedAtUtc: {
      type: Date,
      required: true,
      default: () => new Date(),
    },
    acceptedAtUtc: {
      type: Date,
      default: null,
    },
    permissions: {
      type: [String],
      default: [],
    },
  },
  {
    collection: "OperatorMemberships",
    timestamps: true,
  }
);

operatorMembershipSchema.index({ operatorId: 1, userId: 1 }, { unique: true });
operatorMembershipSchema.index({ userId: 1, status: 1 });

export const OperatorMembershipModel: Model<IOperatorMembership> =
  mongoose.models.OperatorMembership ||
  mongoose.model<IOperatorMembership>("OperatorMembership", operatorMembershipSchema);
