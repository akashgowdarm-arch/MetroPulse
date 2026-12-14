import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { UserModel } from "../../models/User.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { serializeSafeUser } from "../auth/auth.service.js";

const updateProfileSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .transform(sanitizePlainText)
      .optional(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[1-9]\d{7,14}$/, "Invalid international phone number format.")
      .nullable()
      .optional(),
    preferredLanguage: z.enum(["en", "kn"]).optional(),
  })
  .strict();

export function getMyProfile(req: Request, res: Response): void {
  res.status(200).json({
    user: serializeSafeUser(req.authUser!),
  });
}

export async function updateMyProfile(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = updateProfileSchema.parse(req.body);
    const updateFields: Record<string, unknown> = {};
    if (input.fullName !== undefined) updateFields.fullName = input.fullName;
    if (input.phone !== undefined) updateFields.phone = input.phone ?? undefined;
    if (input.preferredLanguage !== undefined) {
      updateFields.preferredLanguage = input.preferredLanguage;
    }

    const updated = await UserModel.findByIdAndUpdate(
      req.authUser!._id,
      { $set: updateFields },
      { new: true, runValidators: true }
    );

    await recordAuditLog({
      actorUserId: String(req.authUser!._id),
      actorRole: req.authUser!.role,
      actionType: "USER_PROFILE_UPDATED",
      targetResource: "Users",
      targetId: String(req.authUser!._id),
      safeMetadata: { fields: Object.keys(updateFields) },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({
      user: serializeSafeUser(updated!),
    });
  } catch (error) {
    next(error);
  }
}
