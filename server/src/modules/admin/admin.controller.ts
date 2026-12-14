import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { AuditLogModel } from "../../models/AuditLog.model.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { RefreshSessionModel } from "../../models/RefreshSession.model.js";
import { UserModel } from "../../models/User.model.js";
import { VehicleModel } from "../../models/Vehicle.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { disconnectUserSockets } from "../../sockets/index.js";
import { invalidateDriverPositioningState } from "../positioning/eligibility.service.js";
import { invalidatePassengerPoolingOnAccountSuspension } from "../pooling/poolingCoordination.service.js";
import { invalidatePassengerCommutesOnSuspension } from "../commutes/commuteSync.service.js";
import { invalidatePassengerRideOnAccountSuspension } from "../rides/rideCoordination.service.js";
import { revokeAllSafetyGrantsForSuspendedUser } from "../safety/tripShare.service.js";
import { parsePagination } from "../../utils/pagination.js";
import { serializeSafeUser } from "../auth/auth.service.js";

const userStatusSchema = z
  .object({
    status: z.enum(["active", "suspended"]),
    reason: z.string().trim().max(300).transform(sanitizePlainText).optional(),
  })
  .strict();

const reviewDecisionSchema = z
  .object({
    decision: z.enum(["approved", "rejected", "under_review", "suspended"]),
    rejectionReason: z
      .string()
      .trim()
      .min(3)
      .max(500)
      .transform(sanitizePlainText)
      .optional(),
    notes: z.string().trim().max(500).transform(sanitizePlainText).optional(),
  })
  .strict()
  .refine(
    (data) => data.decision !== "rejected" || Boolean(data.rejectionReason),
    {
      message: "A rejectionReason is required when rejecting an application.",
      path: ["rejectionReason"],
    }
  );

export async function listUsers(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>
    );
    const filter: Record<string, unknown> = {};
    if (
      typeof req.query.role === "string" &&
      ["passenger", "driver", "operator", "admin"].includes(req.query.role)
    ) {
      filter.role = req.query.role;
    }
    if (
      typeof req.query.status === "string" &&
      ["active", "suspended", "pending_verification"].includes(req.query.status)
    ) {
      filter.status = req.query.status;
    }

    const [users, total] = await Promise.all([
      UserModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      UserModel.countDocuments(filter),
    ]);

    res.status(200).json({
      users: users.map(serializeSafeUser),
      pagination: { page, limit, total },
    });
  } catch (error) {
    next(error);
  }
}

export async function listDrivers(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>
    );
    const filter: Record<string, unknown> = {};
    if (
      typeof req.query.verificationStatus === "string" &&
      ["pending", "under_review", "approved", "rejected", "suspended"].includes(
        req.query.verificationStatus
      )
    ) {
      filter.verificationStatus = req.query.verificationStatus;
    }

    const [drivers, total] = await Promise.all([
      DriverProfileModel.find(filter)
        .populate("userId", "fullName email phone status")
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit),
      DriverProfileModel.countDocuments(filter),
    ]);

    res.status(200).json({
      drivers,
      pagination: { page, limit, total },
    });
  } catch (error) {
    next(error);
  }
}

export async function listVehicles(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>
    );
    const filter: Record<string, unknown> = {};
    if (
      typeof req.query.verificationStatus === "string" &&
      ["pending", "under_review", "approved", "rejected", "suspended"].includes(
        req.query.verificationStatus
      )
    ) {
      filter.verificationStatus = req.query.verificationStatus;
    }

    const [vehicles, total] = await Promise.all([
      VehicleModel.find(filter)
        .populate("ownerUserId", "fullName email role")
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit),
      VehicleModel.countDocuments(filter),
    ]);

    res.status(200).json({
      vehicles,
      pagination: { page, limit, total },
    });
  } catch (error) {
    next(error);
  }
}

export async function listOperators(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>
    );
    const filter: Record<string, unknown> = {};
    if (
      typeof req.query.verificationStatus === "string" &&
      ["pending", "under_review", "approved", "rejected", "suspended"].includes(
        req.query.verificationStatus
      )
    ) {
      filter.verificationStatus = req.query.verificationStatus;
    }

    const [operators, total] = await Promise.all([
      MobilityOperatorModel.find(filter)
        .populate("ownerUserId", "fullName email")
        .sort({ updatedAt: -1 })
        .skip(skip)
        .limit(limit),
      MobilityOperatorModel.countDocuments(filter),
    ]);

    res.status(200).json({
      operators,
      pagination: { page, limit, total },
    });
  } catch (error) {
    next(error);
  }
}

export async function updateUserStatus(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const targetUserId = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      throw new AppError("Invalid user identifier.", 400, "INVALID_ID");
    }

    if (targetUserId === String(req.authUser!._id)) {
      throw new AppError(
        "Administrators cannot suspend or alter their own status here.",
        400,
        "SELF_STATUS_EDIT_FORBIDDEN"
      );
    }

    const input = userStatusSchema.parse(req.body);
    const user = await UserModel.findById(targetUserId);
    if (!user) {
      throw new AppError("User not found.", 404, "USER_NOT_FOUND");
    }

    user.status = input.status;
    if (input.status === "suspended") {
      user.tokenVersion += 1;
      await RefreshSessionModel.updateMany(
        { userId: user._id, revokedAtUtc: null },
        {
          $set: {
            revokedAtUtc: new Date(),
            revocationReason: "admin_account_suspended",
          },
        }
      );
      disconnectUserSockets(targetUserId);
      await revokeAllSafetyGrantsForSuspendedUser({
        userId: user._id,
        reason: "User account suspended by administrator.",
      });
      if (user.role === "driver") {
        await invalidateDriverPositioningState({
          userId: user._id,
          reason: "Driver user account suspended by administrator.",
          correlationId: req.correlationId,
          actorUserId: String(req.authUser!._id),
          actorRole: req.authUser!.role,
          revokeLocationConsent: true,
        });
      } else if (user.role === "passenger") {
        await invalidatePassengerPoolingOnAccountSuspension(
          user._id,
          "Passenger account suspended by administrator.",
          req.correlationId
        );
        await invalidatePassengerRideOnAccountSuspension(
          user._id,
          "Passenger account suspended by administrator."
        );
        await invalidatePassengerCommutesOnSuspension(
          user._id,
          "Passenger account suspended by administrator."
        );
      }
    }
    await user.save();

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: `ADMIN_USER_${input.status.toUpperCase()}`,
      targetResource: "Users",
      targetId: targetUserId,
      safeMetadata: { reason: input.reason ?? null },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({ user: serializeSafeUser(user) });
  } catch (error) {
    next(error);
  }
}

export async function reviewDriver(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const driverId = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(driverId)) {
      throw new AppError("Invalid driver profile identifier.", 400, "INVALID_ID");
    }

    const input = reviewDecisionSchema.parse(req.body);
    const driver = await DriverProfileModel.findById(driverId);
    if (!driver) {
      throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
    }

    driver.verificationStatus = input.decision;
    driver.reviewInfo = {
      reviewedByAdminId: req.authUser!._id as mongoose.Types.ObjectId,
      reviewedAtUtc: new Date(),
      rejectionReason:
        input.decision === "rejected" ? input.rejectionReason ?? null : null,
      notes: input.notes ?? null,
    };
    await driver.save();

    if (input.decision !== "approved") {
      await invalidateDriverPositioningState({
        userId: driver.userId,
        reason: `Driver profile verification status set to '${input.decision}'.`,
        correlationId: req.correlationId,
        actorUserId: String(req.authUser!._id),
        actorRole: req.authUser!.role,
        revokeLocationConsent: input.decision === "suspended",
      });
    }

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: `ADMIN_DRIVER_${input.decision.toUpperCase()}`,
      targetResource: "DriverProfiles",
      targetId: driverId,
      safeMetadata: { decision: input.decision },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({ driverProfile: driver });
  } catch (error) {
    next(error);
  }
}

export async function reviewVehicle(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const vehicleId = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(vehicleId)) {
      throw new AppError("Invalid vehicle identifier.", 400, "INVALID_ID");
    }

    const input = reviewDecisionSchema.parse(req.body);
    const vehicle = await VehicleModel.findById(vehicleId);
    if (!vehicle) {
      throw new AppError("Vehicle not found.", 404, "VEHICLE_NOT_FOUND");
    }

    vehicle.verificationStatus = input.decision;
    vehicle.operationalStatus =
      input.decision === "approved"
        ? "active"
        : input.decision === "suspended"
          ? "suspended"
          : "inactive";
    vehicle.reviewInfo = {
      reviewedByAdminId: req.authUser!._id as mongoose.Types.ObjectId,
      reviewedAtUtc: new Date(),
      rejectionReason:
        input.decision === "rejected" ? input.rejectionReason ?? null : null,
    };
    await vehicle.save();

    if (input.decision !== "approved") {
      const affectedDrivers = await DriverProfileModel.find({
        $or: [{ activeVehicleId: vehicle._id }, { _id: vehicle.assignedDriverId }],
      })
        .select("userId")
        .lean();
      const userIds = new Set<string>([
        String(vehicle.ownerUserId),
        ...affectedDrivers.map((d) => String(d.userId)),
      ]);
      for (const uid of userIds) {
        await invalidateDriverPositioningState({
          userId: uid,
          reason: `Assigned or owned vehicle verification changed to '${input.decision}'.`,
          correlationId: req.correlationId,
          actorUserId: String(req.authUser!._id),
          actorRole: req.authUser!.role,
        });
      }
    }

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: `ADMIN_VEHICLE_${input.decision.toUpperCase()}`,
      targetResource: "Vehicles",
      targetId: vehicleId,
      safeMetadata: { decision: input.decision },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({ vehicle });
  } catch (error) {
    next(error);
  }
}

export async function reviewOperator(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const operatorId = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(operatorId)) {
      throw new AppError("Invalid operator identifier.", 400, "INVALID_ID");
    }

    const input = reviewDecisionSchema.parse(req.body);
    const operator = await MobilityOperatorModel.findById(operatorId);
    if (!operator) {
      throw new AppError("Mobility operator not found.", 404, "OPERATOR_NOT_FOUND");
    }

    operator.verificationStatus = input.decision;
    operator.operationalStatus =
      input.decision === "approved"
        ? "active"
        : input.decision === "suspended"
          ? "suspended"
          : "inactive";
    operator.reviewInfo = {
      reviewedByAdminId: req.authUser!._id as mongoose.Types.ObjectId,
      reviewedAtUtc: new Date(),
      rejectionReason:
        input.decision === "rejected" ? input.rejectionReason ?? null : null,
    };
    await operator.save();

    if (input.decision !== "approved") {
      const affectedDrivers = await DriverProfileModel.find({ operatorId: operator._id })
        .select("userId")
        .lean();
      for (const d of affectedDrivers) {
        await invalidateDriverPositioningState({
          userId: d.userId,
          reason: `Affiliated mobility operator verification changed to '${input.decision}'.`,
          correlationId: req.correlationId,
          actorUserId: String(req.authUser!._id),
          actorRole: req.authUser!.role,
        });
      }
    }

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: `ADMIN_OPERATOR_${input.decision.toUpperCase()}`,
      targetResource: "MobilityOperators",
      targetId: operatorId,
      safeMetadata: { decision: input.decision },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({ operator });
  } catch (error) {
    next(error);
  }
}

export async function revokeUserSessions(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const targetUserId = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(targetUserId)) {
      throw new AppError("Invalid user identifier.", 400, "INVALID_ID");
    }

    const user = await UserModel.findById(targetUserId);
    if (!user) {
      throw new AppError("User not found.", 404, "USER_NOT_FOUND");
    }

    user.tokenVersion += 1;
    await user.save();

    await RefreshSessionModel.updateMany(
      { userId: user._id, revokedAtUtc: null },
      {
        $set: {
          revokedAtUtc: new Date(),
          revocationReason: "admin_revoked_sessions",
        },
      }
    );

    disconnectUserSockets(targetUserId);

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "ADMIN_SESSIONS_REVOKED",
      targetResource: "RefreshSessions",
      targetId: targetUserId,
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({ message: "All user authentication sessions revoked." });
  } catch (error) {
    next(error);
  }
}

export async function listAuditLogs(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>
    );
    const filter: Record<string, unknown> = {};
    if (typeof req.query.actionType === "string" && req.query.actionType.trim()) {
      filter.actionType = req.query.actionType.trim();
    }
    if (
      typeof req.query.targetResource === "string" &&
      req.query.targetResource.trim()
    ) {
      filter.targetResource = req.query.targetResource.trim();
    }

    const [logs, total] = await Promise.all([
      AuditLogModel.find(filter).sort({ timestampUtc: -1 }).skip(skip).limit(limit),
      AuditLogModel.countDocuments(filter),
    ]);

    res.status(200).json({
      logs,
      pagination: { page, limit, total },
    });
  } catch (error) {
    next(error);
  }
}
