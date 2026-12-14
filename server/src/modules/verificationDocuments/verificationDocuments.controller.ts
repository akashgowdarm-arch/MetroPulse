import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import multer from "multer";
import { z } from "zod";
import { AppError } from "../../middleware/errorHandler.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { VehicleModel } from "../../models/Vehicle.model.js";
import { VerificationDocumentModel } from "../../models/VerificationDocument.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import {
  createSignedDocumentAccessToken,
  deletePrivateDocumentBytes,
  MAX_DOCUMENT_SIZE_BYTES,
  readPrivateDocumentBytes,
  sanitizeFilename,
  storePrivateDocument,
  validateFileBuffer,
  verifySignedDocumentAccessToken,
} from "../../services/storage.service.js";
import { parsePagination } from "../../utils/pagination.js";

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_DOCUMENT_SIZE_BYTES,
    files: 1,
  },
});

const uploadMetadataSchema = z
  .object({
    entityType: z.enum(["driver", "vehicle", "operator", "profile"]),
    entityId: z.string().trim().min(12),
    documentCategory: z.enum([
      "driving_license",
      "vehicle_rc",
      "commercial_permit",
      "insurance_certificate",
      "operator_registration",
      "profile_image",
      "vehicle_photo",
    ]),
  })
  .strict();

async function verifyEntityOwnership(
  userId: string,
  entityType: "driver" | "vehicle" | "operator" | "profile",
  entityId: string
): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(entityId)) {
    throw new AppError("Invalid target entity identifier.", 400, "INVALID_ID");
  }

  if (entityType === "profile") {
    if (entityId !== userId) {
      throw new AppError("Cannot upload profile image for another user.", 403, "OWNERSHIP_REQUIRED");
    }
    return;
  }

  if (entityType === "driver") {
    const driver = await DriverProfileModel.findById(entityId);
    if (!driver) throw new AppError("Driver profile not found.", 404, "DRIVER_NOT_FOUND");
    if (String(driver.userId) !== userId) {
      throw new AppError("Driver profile belongs to another user.", 403, "OWNERSHIP_REQUIRED");
    }
    return;
  }

  if (entityType === "vehicle") {
    const vehicle = await VehicleModel.findById(entityId);
    if (!vehicle) throw new AppError("Vehicle not found.", 404, "VEHICLE_NOT_FOUND");
    if (String(vehicle.ownerUserId) !== userId) {
      throw new AppError("Vehicle belongs to another user.", 403, "OWNERSHIP_REQUIRED");
    }
    return;
  }

  if (entityType === "operator") {
    const operator = await MobilityOperatorModel.findById(entityId);
    if (!operator) throw new AppError("Mobility operator not found.", 404, "OPERATOR_NOT_FOUND");
    if (String(operator.ownerUserId) !== userId) {
      throw new AppError("Operator belongs to another user.", 403, "OWNERSHIP_REQUIRED");
    }
  }
}

export async function uploadVerificationDocument(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  let storedObject: {
    provider: "supabase" | "local_private_dev" | "unconfigured";
    objectKey: string;
  } | null = null;

  try {
    const file = req.file;
    if (!file) {
      throw new AppError("Document file is required.", 400, "FILE_REQUIRED");
    }

    const meta = uploadMetadataSchema.parse(req.body);
    const ownerUserId = String(req.authUser!._id);
    await verifyEntityOwnership(ownerUserId, meta.entityType, meta.entityId);

    const { ext } = validateFileBuffer(file.buffer, file.mimetype);
    const stored = await storePrivateDocument({
      entityType: meta.entityType,
      ownerUserId,
      buffer: file.buffer,
      ext,
    });
    storedObject = { provider: stored.provider, objectKey: stored.objectKey };

    const retentionUntilUtc = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);

    const doc = await VerificationDocumentModel.create({
      ownerUserId: req.authUser!._id,
      entityType: meta.entityType,
      entityId: new mongoose.Types.ObjectId(meta.entityId),
      documentCategory: meta.documentCategory,
      storageProvider: stored.provider,
      storageBucket: stored.bucket,
      storageObjectKey: stored.objectKey,
      originalFilenameSanitized: sanitizeFilename(file.originalname),
      mimeType: file.mimetype,
      sizeBytes: file.size,
      sha256Checksum: stored.sha256Checksum,
      verificationStatus: "pending",
      retentionUntilUtc,
    });

    if (meta.entityType === "driver") {
      await DriverProfileModel.findByIdAndUpdate(meta.entityId, {
        $addToSet: { documentIds: doc._id },
      });
    } else if (meta.entityType === "vehicle") {
      await VehicleModel.findByIdAndUpdate(meta.entityId, {
        $addToSet: { documentIds: doc._id },
      });
    } else if (meta.entityType === "operator") {
      await MobilityOperatorModel.findByIdAndUpdate(meta.entityId, {
        $addToSet: { documentIds: doc._id },
      });
    }

    await recordAuditLog({
      actorUserId: ownerUserId,
      actorRole: req.authUser!.role,
      actionType: "VERIFICATION_DOCUMENT_UPLOADED",
      targetResource: "VerificationDocuments",
      targetId: String(doc._id),
      safeMetadata: {
        entityType: meta.entityType,
        documentCategory: meta.documentCategory,
        storageProvider: stored.provider,
      },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(201).json({
      document: {
        id: String(doc._id),
        entityType: doc.entityType,
        entityId: String(doc.entityId),
        documentCategory: doc.documentCategory,
        mimeType: doc.mimeType,
        sizeBytes: doc.sizeBytes,
        verificationStatus: doc.verificationStatus,
        storageProvider: doc.storageProvider,
        externalStorageConfigured: stored.externalStorageConfigured,
        uploadedAtUtc: doc.uploadedAtUtc,
      },
    });
  } catch (error) {
    if (storedObject) {
      await deletePrivateDocumentBytes(storedObject);
    }
    next(error);
  }
}

export async function listMyVerificationDocuments(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>
    );
    const filter = { ownerUserId: req.authUser!._id };

    const [docs, total] = await Promise.all([
      VerificationDocumentModel.find(filter)
        .select(
          "entityType entityId documentCategory mimeType sizeBytes verificationStatus rejectionReason storageProvider uploadedAtUtc"
        )
        .sort({ uploadedAtUtc: -1 })
        .skip(skip)
        .limit(limit),
      VerificationDocumentModel.countDocuments(filter),
    ]);

    res.status(200).json({
      documents: docs.map((d) => ({
        id: String(d._id),
        entityType: d.entityType,
        entityId: String(d.entityId),
        documentCategory: d.documentCategory,
        mimeType: d.mimeType,
        sizeBytes: d.sizeBytes,
        verificationStatus: d.verificationStatus,
        rejectionReason: d.rejectionReason ?? null,
        storageProvider: d.storageProvider,
        uploadedAtUtc: d.uploadedAtUtc,
      })),
      pagination: { page, limit, total },
    });
  } catch (error) {
    next(error);
  }
}

export async function getDocumentSignedAccess(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const docId = String(req.params.id);
    if (!mongoose.Types.ObjectId.isValid(docId)) {
      throw new AppError("Invalid document identifier.", 400, "INVALID_ID");
    }

    const doc = await VerificationDocumentModel.findById(docId);
    if (!doc) {
      throw new AppError("Verification document not found.", 404, "DOCUMENT_NOT_FOUND");
    }

    const isOwner = String(doc.ownerUserId) === String(req.authUser!._id);
    const isAdmin = req.authUser!.role === "admin";
    if (!isOwner && !isAdmin) {
      throw new AppError(
        "You are not authorized to access this verification document.",
        403,
        "DOCUMENT_ACCESS_DENIED"
      );
    }

    const signed = createSignedDocumentAccessToken({
      documentId: String(doc._id),
      requesterUserId: String(req.authUser!._id),
      ttlSeconds: 120,
    });

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "DOCUMENT_SIGNED_ACCESS_ISSUED",
      targetResource: "VerificationDocuments",
      targetId: String(doc._id),
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({
      documentId: String(doc._id),
      storageProvider: doc.storageProvider,
      accessPath: `/api/v1/verification-documents/${doc._id}/content?token=${signed.token}`,
      expiresAtUtc: signed.expiresAtUtc,
    });
  } catch (error) {
    next(error);
  }
}

export async function streamPrivateDocumentContent(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const docId = String(req.params.id);
    const token = typeof req.query.token === "string" ? req.query.token : "";
    if (!mongoose.Types.ObjectId.isValid(docId) || !token) {
      throw new AppError("Valid document id and signed token required.", 403, "INVALID_DOCUMENT_TOKEN");
    }

    verifySignedDocumentAccessToken(token, docId);

    const doc = await VerificationDocumentModel.findById(docId);
    if (!doc) {
      throw new AppError("Verification document not found.", 404, "DOCUMENT_NOT_FOUND");
    }

    const bytes = await readPrivateDocumentBytes({
      provider: doc.storageProvider,
      objectKey: doc.storageObjectKey,
    });

    res.setHeader("Content-Type", doc.mimeType);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.status(200).send(bytes);
  } catch (error) {
    next(error);
  }
}
