import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { OperatorMembershipModel } from "../../models/OperatorMembership.model.js";
import { UserModel } from "../../models/User.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { parsePagination } from "../../utils/pagination.js";
import { runWithTransactionFallback } from "../../utils/transactions.js";

const createOperatorSchema = z
  .object({
    organizationName: z
      .string()
      .trim()
      .min(2)
      .max(140)
      .transform(sanitizePlainText),
    operatorCategory: z
      .enum([
        "shuttle_fleet",
        "auto_collective",
        "corporate_commute",
        "educational_campus",
      ])
      .default("shuttle_fleet"),
    contactEmail: z.string().trim().email().max(254).toLowerCase(),
    contactPhone: z
      .string()
      .trim()
      .regex(/^\+?[1-9]\d{7,14}$/, "Invalid phone format.")
      .optional(),
    operatingRegions: z.array(z.string().trim().min(2).max(64)).max(10).optional(),
  })
  .strict();

const updateOperatorSchema = z
  .object({
    organizationName: z
      .string()
      .trim()
      .min(2)
      .max(140)
      .transform(sanitizePlainText)
      .optional(),
    contactEmail: z.string().trim().email().max(254).toLowerCase().optional(),
    contactPhone: z
      .string()
      .trim()
      .regex(/^\+?[1-9]\d{7,14}$/, "Invalid phone format.")
      .nullable()
      .optional(),
    operatingRegions: z.array(z.string().trim().min(2).max(64)).max(10).optional(),
  })
  .strict();

const inviteMemberSchema = z
  .object({
    email: z.string().trim().email().max(254).toLowerCase(),
    membershipRole: z.enum(["manager", "dispatcher", "fleet_driver"]),
    permissions: z.array(z.string().trim().max(48)).max(12).optional(),
  })
  .strict();

const updateMembershipSchema = z
  .object({
    status: z.enum(["active", "declined", "removed", "suspended"]).optional(),
    membershipRole: z.enum(["manager", "dispatcher", "fleet_driver"]).optional(),
    permissions: z.array(z.string().trim().max(48)).max(12).optional(),
  })
  .strict();

function makeSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 44);
  return `${base || "operator"}-${crypto.randomBytes(3).toString("hex")}`;
}

export async function createOperator(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = createOperatorSchema.parse(req.body);
    let createdOperatorId: mongoose.Types.ObjectId | null = null;

    const operator = await runWithTransactionFallback(
      async (session) => {
        const opts = session ? { session } : undefined;
        const [op] = await MobilityOperatorModel.create(
          [
            {
              organizationCode: makeSlug(input.organizationName),
              organizationName: input.organizationName,
              ownerUserId: req.authUser!._id,
              operatorCategory: input.operatorCategory,
              contactEmail: input.contactEmail,
              contactPhone: input.contactPhone ?? null,
              operatingRegions: input.operatingRegions ?? ["indiranagar-whitefield"],
              verificationStatus: "pending",
              operationalStatus: "inactive",
            },
          ],
          opts
        );
        createdOperatorId = op._id as mongoose.Types.ObjectId;

        await OperatorMembershipModel.create(
          [
            {
              operatorId: op._id,
              userId: req.authUser!._id,
              membershipRole: "owner",
              status: "active",
              acceptedAtUtc: new Date(),
              permissions: ["manage_members", "manage_fleet", "submit_verification"],
            },
          ],
          opts
        );

        return op;
      },
      async () => {
        if (createdOperatorId) {
          await OperatorMembershipModel.deleteMany({ operatorId: createdOperatorId });
          await MobilityOperatorModel.deleteOne({ _id: createdOperatorId });
        }
      }
    );

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "OPERATOR_CREATED",
      targetResource: "MobilityOperators",
      targetId: String(operator._id),
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(201).json({ operator });
  } catch (error) {
    next(error);
  }
}

export async function getMyOperators(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const memberships = await OperatorMembershipModel.find({
      userId: req.authUser!._id,
      status: { $in: ["active", "invited"] },
    }).limit(50);

    const operatorIds = memberships.map((m) => m.operatorId);
    const operators = await MobilityOperatorModel.find({
      $or: [{ ownerUserId: req.authUser!._id }, { _id: { $in: operatorIds } }],
    }).sort({ createdAt: -1 });

    res.status(200).json({ operators, memberships });
  } catch (error) {
    next(error);
  }
}

export async function updateOperator(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = updateOperatorSchema.parse(req.body);
    const updates: Record<string, unknown> = {};
    if (input.organizationName !== undefined) {
      updates.organizationName = input.organizationName;
    }
    if (input.contactEmail !== undefined) updates.contactEmail = input.contactEmail;
    if (input.contactPhone !== undefined) updates.contactPhone = input.contactPhone;
    if (input.operatingRegions !== undefined) {
      updates.operatingRegions = input.operatingRegions;
    }

    const operator = await MobilityOperatorModel.findByIdAndUpdate(
      req.params.id,
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!operator) {
      throw new AppError("Mobility operator not found.", 404, "OPERATOR_NOT_FOUND");
    }

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "OPERATOR_UPDATED",
      targetResource: "MobilityOperators",
      targetId: String(operator._id),
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({ operator });
  } catch (error) {
    next(error);
  }
}

export async function submitOperatorVerification(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const operator = await MobilityOperatorModel.findById(req.params.id);
    if (!operator) {
      throw new AppError("Mobility operator not found.", 404, "OPERATOR_NOT_FOUND");
    }

    if (operator.verificationStatus === "suspended") {
      throw new AppError(
        "Suspended operators cannot submit verification.",
        403,
        "OPERATOR_SUSPENDED"
      );
    }

    if (operator.verificationStatus !== "approved") {
      operator.verificationStatus = "under_review";
      if (operator.reviewInfo) {
        operator.reviewInfo.rejectionReason = null;
      }
      await operator.save();
    }

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "OPERATOR_VERIFICATION_SUBMITTED",
      targetResource: "MobilityOperators",
      targetId: String(operator._id),
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({
      message: "Operator verification submitted for administrator review.",
      operator,
    });
  } catch (error) {
    next(error);
  }
}

export async function inviteOperatorMember(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = inviteMemberSchema.parse(req.body);
    const targetUser = await UserModel.findOne({ email: input.email });
    if (!targetUser) {
      throw new AppError(
        "Target user account not found for invitation.",
        404,
        "USER_NOT_FOUND"
      );
    }

    if (targetUser.status === "suspended") {
      throw new AppError(
        "Cannot invite a suspended account.",
        400,
        "TARGET_USER_SUSPENDED"
      );
    }

    const operatorId = new mongoose.Types.ObjectId(String(req.params.id));
    const existing = await OperatorMembershipModel.findOne({
      operatorId,
      userId: targetUser._id,
    });

    if (existing && ["active", "invited"].includes(existing.status)) {
      throw new AppError(
        "User is already an active or invited member of this operator.",
        409,
        "MEMBERSHIP_ALREADY_EXISTS"
      );
    }

    const membership = existing
      ? await OperatorMembershipModel.findByIdAndUpdate(
          existing._id,
          {
            $set: {
              membershipRole: input.membershipRole,
              status: "invited",
              invitedByUserId: req.authUser!._id,
              invitedAtUtc: new Date(),
              acceptedAtUtc: null,
              permissions: input.permissions ?? [],
            },
          },
          { new: true }
        )
      : await OperatorMembershipModel.create({
          operatorId,
          userId: targetUser._id,
          membershipRole: input.membershipRole,
          status: "invited",
          invitedByUserId: req.authUser!._id,
          invitedAtUtc: new Date(),
          permissions: input.permissions ?? [],
        });

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "OPERATOR_MEMBER_INVITED",
      targetResource: "OperatorMemberships",
      targetId: String(membership!._id),
      safeMetadata: { membershipRole: input.membershipRole },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(201).json({ membership });
  } catch (error) {
    next(error);
  }
}

export async function listOperatorMembers(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>
    );
    const filter = { operatorId: req.params.id };

    const [members, total] = await Promise.all([
      OperatorMembershipModel.find(filter)
        .populate("userId", "fullName email role status")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      OperatorMembershipModel.countDocuments(filter),
    ]);

    res.status(200).json({
      members,
      pagination: { page, limit, total },
    });
  } catch (error) {
    next(error);
  }
}

export async function updateOperatorMembership(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const operatorId = String(req.params.id);
    const memberId = String(req.params.memberId);
    if (
      !mongoose.Types.ObjectId.isValid(operatorId) ||
      !mongoose.Types.ObjectId.isValid(memberId)
    ) {
      throw new AppError("Invalid operator or membership identifier.", 400, "INVALID_ID");
    }

    const membership = await OperatorMembershipModel.findOne({
      _id: memberId,
      operatorId,
    });
    if (!membership) {
      throw new AppError("Membership record not found.", 404, "MEMBERSHIP_NOT_FOUND");
    }

    const input = updateMembershipSchema.parse(req.body);
    const isInvitee = String(membership.userId) === String(req.authUser!._id);

    if (isInvitee && input.status && ["active", "declined"].includes(input.status)) {
      if (membership.status !== "invited") {
        throw new AppError(
          "Only pending invitations can be accepted or declined.",
          400,
          "INVALID_MEMBERSHIP_TRANSITION"
        );
      }
      if (input.membershipRole || input.permissions) {
        throw new AppError(
          "Invited members cannot modify their own role or permissions.",
          403,
          "FORBIDDEN_SELF_PRIVILEGE_EDIT"
        );
      }
      membership.status = input.status;
      if (input.status === "active") membership.acceptedAtUtc = new Date();
      await membership.save();

      res.status(200).json({ membership });
      return;
    }

    // Otherwise caller must be verified operator owner/manager (or admin)
    const operator = await MobilityOperatorModel.findById(operatorId);
    if (!operator) {
      throw new AppError("Mobility operator not found.", 404, "OPERATOR_NOT_FOUND");
    }
    if (
      req.authUser!.role !== "admin" &&
      (operator.verificationStatus !== "approved" ||
        operator.operationalStatus !== "active")
    ) {
      throw new AppError(
        "Mobility operator must be verified before managing memberships.",
        403,
        "OPERATOR_NOT_VERIFIED"
      );
    }

    const callerMembership = await OperatorMembershipModel.findOne({
      operatorId,
      userId: req.authUser!._id,
      status: "active",
    });
    const isManager =
      req.authUser!.role === "admin" ||
      String(operator.ownerUserId) === String(req.authUser!._id) ||
      (callerMembership &&
        ["owner", "manager"].includes(callerMembership.membershipRole));

    if (!isManager) {
      throw new AppError(
        "Only verified organization owners or managers may update memberships.",
        403,
        "OPERATOR_MEMBERSHIP_REQUIRED"
      );
    }

    if (membership.membershipRole === "owner") {
      throw new AppError(
        "Organization ownership cannot be modified or removed via membership endpoint.",
        403,
        "OWNER_TRANSFER_FORBIDDEN"
      );
    }

    if (input.status !== undefined) membership.status = input.status;
    if (input.membershipRole !== undefined) {
      membership.membershipRole = input.membershipRole;
    }
    if (input.permissions !== undefined) membership.permissions = input.permissions;
    await membership.save();

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "OPERATOR_MEMBER_UPDATED",
      targetResource: "OperatorMemberships",
      targetId: String(membership._id),
      safeMetadata: { status: membership.status },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({ membership });
  } catch (error) {
    next(error);
  }
}
