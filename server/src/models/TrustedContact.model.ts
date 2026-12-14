import mongoose, { Schema, type Document, type Model, type Types } from "mongoose";

export type TrustedContactChannelType = "phone" | "email";
export type RecipientVerificationStatus = "unverified_local" | "opted_out";

export interface ITrustedContact extends Document {
  slot?:number;
  ownerUserId: Types.ObjectId;
  ownerRole: "passenger" | "driver";
  nickname: string;
  relationshipLabel?: string | null;
  channelType: TrustedContactChannelType;
  contactMasked: string;
  contactDigest: string;
  ownerConsentToShare: boolean;
  ownerConsentedAtUtc?: Date | null;
  recipientVerificationStatus: RecipientVerificationStatus;
  active: boolean;
  removedAtUtc?: Date | null;
  retentionClass: "active_user_contact_until_removed";
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

const trustedContactSchema = new Schema<ITrustedContact>(
  {
    slot: {type:Number,min:0,max:4},
    ownerUserId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    ownerRole: {
      type: String,
      enum: ["passenger", "driver"],
      required: true,
    },
    nickname: { type: String, required: true, trim: true, maxlength: 60 },
    relationshipLabel: { type: String, trim: true, maxlength: 40, default: null },
    channelType: {
      type: String,
      enum: ["phone", "email"],
      required: true,
    },
    contactMasked: { type: String, required: true, trim: true, maxlength: 80 },
    contactDigest: { type: String, required: true, trim: true, maxlength: 128 },
    ownerConsentToShare: { type: Boolean, required: true, default: false },
    ownerConsentedAtUtc: { type: Date, default: null },
    recipientVerificationStatus: {
      type: String,
      enum: ["unverified_local", "opted_out"],
      required: true,
      default: "unverified_local",
    },
    active: { type: Boolean, required: true, default: true },
    removedAtUtc: { type: Date, default: null },
    retentionClass: {
      type: String,
      enum: ["active_user_contact_until_removed"],
      required: true,
      default: "active_user_contact_until_removed",
    },
    version: { type: Number, required: true, default: 1 },
  },
  {
    collection: "TrustedContacts",
    timestamps: true,
  }
);

trustedContactSchema.index({ownerUserId:1,slot:1},{unique:true,partialFilterExpression:{active:true,slot:{$type:"number"}}});
trustedContactSchema.index({removedAtUtc:1},{expireAfterSeconds:86400,partialFilterExpression:{active:false}});
trustedContactSchema.index({ ownerUserId: 1, active: 1, createdAt: -1 });
trustedContactSchema.index(
  { ownerUserId: 1, contactDigest: 1 },
  { unique: true, partialFilterExpression: { active: true } }
);

export const TrustedContactModel: Model<ITrustedContact> =
  mongoose.models.TrustedContact ||
  mongoose.model<ITrustedContact>("TrustedContact", trustedContactSchema);
