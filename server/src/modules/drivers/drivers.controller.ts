import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { VehicleModel } from "../../models/Vehicle.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { maskIdentifier } from "../../utils/crypto.js";

const updateDriverProfileSchema = z
  .object({
    driverCategory: z.enum(["auto_rickshaw", "shared_shuttle", "cab"]).optional(),
    drivingExperienceYears: z.number().int().min(0).max(70).optional(),
    licenseNumber: z
      .string()
      .trim()
      .min(6)
      .max(32)
      .transform(sanitizePlainText)
      .optional(),
    preferredStations: z.array(z.string().trim().min(2).max(80)).max(16).optional(),
    preferredZones: z.array(z.string().trim().min(2).max(80)).max(16).optional(),
    activeVehicleId: z.string().trim().nullable().optional(),
  })
  .strict();

export async function getMyDriverProfile(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    let profile = await DriverProfileModel.findOne({ userId: req.authUser!._id });
    if (!profile) {
      profile = await DriverProfileModel.create({
        userId: req.authUser!._id,
        driverCategory: "auto_rickshaw",
        verificationStatus: "pending",
        availabilityStatus: "offline",
      });
    }

    res.status(200).json({ driverProfile: profile });
  } catch (error) {
    next(error);
  }
}

export async function updateMyDriverProfile(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = updateDriverProfileSchema.parse(req.body);
    const updates: Record<string, unknown> = {};

    if (input.driverCategory !== undefined) updates.driverCategory = input.driverCategory;
    if (input.drivingExperienceYears !== undefined) {
      updates.drivingExperienceYears = input.drivingExperienceYears;
    }
    if (input.licenseNumber !== undefined) {
      updates.licenseNumberMasked = maskIdentifier(input.licenseNumber);
    }
    if (input.preferredStations !== undefined) {
      updates.preferredStations = input.preferredStations;
    }
    if (input.preferredZones !== undefined) {
      updates.preferredZones = input.preferredZones;
    }
    if (input.activeVehicleId !== undefined) {
      if (input.activeVehicleId === null) {
        updates.activeVehicleId = null;
      } else {
        if (!mongoose.Types.ObjectId.isValid(input.activeVehicleId)) {
          throw new AppError("Invalid vehicle identifier.", 400, "INVALID_ID");
        }
        const vehicle = await VehicleModel.findById(input.activeVehicleId);
        if (!vehicle || String(vehicle.ownerUserId) !== String(req.authUser!._id)) {
          throw new AppError(
            "Vehicle not found or belongs to another account.",
            403,
            "OWNERSHIP_REQUIRED"
          );
        }
        updates.activeVehicleId = vehicle._id;
      }
    }

    const profile = await DriverProfileModel.findOneAndUpdate(
      { userId: req.authUser!._id },
      { $set: updates },
      { new: true, runValidators: true }
    );

    if (!profile) {
      throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
    }

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "DRIVER_PROFILE_UPDATED",
      targetResource: "DriverProfiles",
      targetId: String(profile._id),
      safeMetadata: { fields: Object.keys(updates) },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({ driverProfile: profile });
  } catch (error) {
    next(error);
  }
}

export async function submitDriverVerification(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const profile = await DriverProfileModel.findOne({ userId: req.authUser!._id });
    if (!profile) {
      throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
    }

    if (profile.verificationStatus === "suspended") {
      throw new AppError(
        "Suspended driver profiles cannot submit verification requests.",
        403,
        "DRIVER_SUSPENDED"
      );
    }

    if (profile.verificationStatus === "approved") {
      res.status(200).json({
        message: "Driver profile is already approved.",
        driverProfile: profile,
      });
      return;
    }

    profile.verificationStatus = "under_review";
    if (profile.reviewInfo) {
      profile.reviewInfo.rejectionReason = null;
    }
    await profile.save();

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "DRIVER_VERIFICATION_SUBMITTED",
      targetResource: "DriverProfiles",
      targetId: String(profile._id),
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({
      message: "Driver verification application submitted for administrator review.",
      driverProfile: profile,
    });
  } catch (error) {
    next(error);
  }
}

export async function getMyDriverVerificationStatus(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const profile = await DriverProfileModel.findOne({
      userId: req.authUser!._id,
    }).populate(
      "documentIds",
      "documentCategory verificationStatus rejectionReason uploadedAtUtc"
    );

    if (!profile) {
      throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
    }

    res.status(200).json({
      verificationStatus: profile.verificationStatus,
      reviewInfo: profile.reviewInfo ?? null,
      documents: profile.documentIds,
      restrictions: profile.restrictions,
    });
  } catch (error) {
    next(error);
  }
}

export function getOperationalReadiness(req: Request, res: Response): void {
  res.status(200).json({
    operationalAccessGranted: true,
    driverUserId: String(req.authUser!._id),
    note: "Verified driver operational capability gate passed (Phase 2 foundation).",
  });
}
