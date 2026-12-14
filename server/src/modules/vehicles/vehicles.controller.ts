import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { VehicleModel } from "../../models/Vehicle.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { maskIdentifier } from "../../utils/crypto.js";
import { parsePagination } from "../../utils/pagination.js";

const createVehicleSchema = z
  .object({
    vehicleCategory: z.enum([
      "auto_rickshaw",
      "electric_auto",
      "shared_shuttle",
      "van",
      "cab",
    ]),
    registrationNumber: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9-]{6,20}$/, "Invalid vehicle registration number format."),
    manufacturer: z
      .string()
      .trim()
      .max(80)
      .transform(sanitizePlainText)
      .optional(),
    modelName: z
      .string()
      .trim()
      .max(80)
      .transform(sanitizePlainText)
      .optional(),
    seatingCapacity: z.number().int().min(1).max(30),
    operatorId: z.string().trim().optional(),
    permitInfo: z
      .object({
        commercialPermitDeclared: z.boolean().default(false),
        permitNumber: z.string().trim().max(40).optional(),
        insuranceValidUntilUtc: z.string().datetime().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const updateVehicleSchema = z
  .object({
    manufacturer: z
      .string()
      .trim()
      .max(80)
      .transform(sanitizePlainText)
      .optional(),
    modelName: z
      .string()
      .trim()
      .max(80)
      .transform(sanitizePlainText)
      .optional(),
    seatingCapacity: z.number().int().min(1).max(30).optional(),
    operationalStatus: z.enum(["inactive", "maintenance"]).optional(),
    permitInfo: z
      .object({
        commercialPermitDeclared: z.boolean().optional(),
        permitNumber: z.string().trim().max(40).optional(),
        insuranceValidUntilUtc: z.string().datetime().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export async function createVehicle(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = createVehicleSchema.parse(req.body);
    const normalizedReg = input.registrationNumber.replace(/\s+/g, "");

    const existing = await VehicleModel.findOne({ registrationNumber: normalizedReg });
    if (existing) {
      throw new AppError(
        "A vehicle with this registration number already exists.",
        409,
        "DUPLICATE_VEHICLE"
      );
    }

    let driverId: mongoose.Types.ObjectId | null = null;
    if (req.authUser!.role === "driver") {
      const driver = await DriverProfileModel.findOne({ userId: req.authUser!._id });
      if (driver) driverId = driver._id as mongoose.Types.ObjectId;
    }

    let operatorObjectId: mongoose.Types.ObjectId | null = null;
    if (input.operatorId) {
      if (!mongoose.Types.ObjectId.isValid(input.operatorId)) {
        throw new AppError("Invalid operator identifier.", 400, "INVALID_ID");
      }
      const op = await MobilityOperatorModel.findById(input.operatorId);
      if (!op || String(op.ownerUserId) !== String(req.authUser!._id)) {
        throw new AppError(
          "Operator organization not found or unauthorized.",
          403,
          "OWNERSHIP_REQUIRED"
        );
      }
      operatorObjectId = op._id as mongoose.Types.ObjectId;
    }

    const vehicle = await VehicleModel.create({
      ownerUserId: req.authUser!._id,
      assignedDriverId: driverId,
      operatorId: operatorObjectId,
      vehicleCategory: input.vehicleCategory,
      registrationNumber: normalizedReg,
      manufacturer: input.manufacturer ?? null,
      modelName: input.modelName ?? null,
      seatingCapacity: input.seatingCapacity,
      verificationStatus: "pending",
      operationalStatus: "inactive",
      permitInfo: input.permitInfo
        ? {
            commercialPermitDeclared: input.permitInfo.commercialPermitDeclared,
            permitNumberMasked: maskIdentifier(input.permitInfo.permitNumber),
            insuranceValidUntilUtc: input.permitInfo.insuranceValidUntilUtc
              ? new Date(input.permitInfo.insuranceValidUntilUtc)
              : null,
          }
        : undefined,
    });

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "VEHICLE_REGISTERED",
      targetResource: "Vehicles",
      targetId: String(vehicle._id),
      safeMetadata: { vehicleCategory: vehicle.vehicleCategory },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(201).json({ vehicle });
  } catch (error) {
    next(error);
  }
}

export async function listMyVehicles(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>
    );
    const filter = { ownerUserId: req.authUser!._id };

    const [vehicles, total] = await Promise.all([
      VehicleModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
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

export async function getVehicleById(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid vehicle identifier.", 400, "INVALID_ID");
    }

    const vehicle = await VehicleModel.findById(id);
    if (!vehicle) {
      throw new AppError("Vehicle not found.", 404, "VEHICLE_NOT_FOUND");
    }

    if (
      req.authUser!.role !== "admin" &&
      String(vehicle.ownerUserId) !== String(req.authUser!._id)
    ) {
      throw new AppError(
        "Access denied: vehicle belongs to another user.",
        403,
        "OWNERSHIP_REQUIRED"
      );
    }

    res.status(200).json({ vehicle });
  } catch (error) {
    next(error);
  }
}

export async function updateVehicle(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid vehicle identifier.", 400, "INVALID_ID");
    }

    const vehicle = await VehicleModel.findById(id);
    if (!vehicle) {
      throw new AppError("Vehicle not found.", 404, "VEHICLE_NOT_FOUND");
    }

    if (
      req.authUser!.role !== "admin" &&
      String(vehicle.ownerUserId) !== String(req.authUser!._id)
    ) {
      throw new AppError(
        "Access denied: vehicle belongs to another user.",
        403,
        "OWNERSHIP_REQUIRED"
      );
    }

    const input = updateVehicleSchema.parse(req.body);
    if (input.manufacturer !== undefined) vehicle.manufacturer = input.manufacturer;
    if (input.modelName !== undefined) vehicle.modelName = input.modelName;
    if (input.seatingCapacity !== undefined) {
      vehicle.seatingCapacity = input.seatingCapacity;
    }
    if (input.operationalStatus !== undefined) {
      vehicle.operationalStatus = input.operationalStatus;
    }
    if (input.permitInfo) {
      vehicle.permitInfo = {
        commercialPermitDeclared:
          input.permitInfo.commercialPermitDeclared ??
          vehicle.permitInfo?.commercialPermitDeclared ??
          false,
        permitNumberMasked: input.permitInfo.permitNumber
          ? maskIdentifier(input.permitInfo.permitNumber)
          : vehicle.permitInfo?.permitNumberMasked ?? null,
        insuranceValidUntilUtc: input.permitInfo.insuranceValidUntilUtc
          ? new Date(input.permitInfo.insuranceValidUntilUtc)
          : vehicle.permitInfo?.insuranceValidUntilUtc ?? null,
      };
    }

    await vehicle.save();

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "VEHICLE_UPDATED",
      targetResource: "Vehicles",
      targetId: String(vehicle._id),
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({ vehicle });
  } catch (error) {
    next(error);
  }
}
