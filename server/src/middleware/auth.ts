import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { DriverProfileModel } from "../models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../models/MobilityOperator.model.js";
import {
  OperatorMembershipModel,
  type OperatorMembershipRole,
} from "../models/OperatorMembership.model.js";
import { UserModel, type UserRole } from "../models/User.model.js";
import { verifyAccessToken } from "../utils/jwt.js";
import { AppError } from "./errorHandler.js";

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.header("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
    }

    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch {
      throw new AppError(
        "Invalid or expired access token.",
        401,
        "INVALID_ACCESS_TOKEN"
      );
    }

    if (!mongoose.Types.ObjectId.isValid(payload.sub)) {
      throw new AppError("Invalid authentication subject.", 401, "INVALID_ACCESS_TOKEN");
    }

    const user = await UserModel.findById(payload.sub);
    if (!user) {
      throw new AppError("Authenticated user not found.", 401, "AUTH_USER_NOT_FOUND");
    }

    if (user.tokenVersion !== payload.tokenVersion) {
      throw new AppError(
        "Session has been revoked. Please sign in again.",
        401,
        "SESSION_REVOKED"
      );
    }

    req.authUser = user;
    next();
  } catch (error) {
    next(error);
  }
}

export function requireActiveAccount(
  req: Request,
  _res: Response,
  next: NextFunction
): void {
  if (!req.authUser) {
    next(new AppError("Authentication required.", 401, "AUTH_REQUIRED"));
    return;
  }

  if (req.authUser.status === "suspended") {
    next(
      new AppError(
        "This account has been suspended. Contact support.",
        403,
        "ACCOUNT_SUSPENDED"
      )
    );
    return;
  }

  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      next(new AppError("Authentication required.", 401, "AUTH_REQUIRED"));
      return;
    }

    if (!allowedRoles.includes(req.authUser.role)) {
      next(
        new AppError(
          "You do not have permission to access this resource.",
          403,
          "INSUFFICIENT_ROLE"
        )
      );
      return;
    }

    next();
  };
}

export async function requireVerifiedDriver(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.authUser) {
      throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
    }
    if (req.authUser.role !== "driver") {
      throw new AppError("Driver role required.", 403, "INSUFFICIENT_ROLE");
    }

    const profile = await DriverProfileModel.findOne({ userId: req.authUser._id });
    if (!profile || profile.verificationStatus !== "approved") {
      throw new AppError(
        "Driver account verification must be approved before accessing this capability.",
        403,
        "DRIVER_NOT_VERIFIED"
      );
    }

    next();
  } catch (error) {
    next(error);
  }
}

export async function requireVerifiedOperator(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.authUser) {
      throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
    }

    const rawId = req.params.id ?? req.params.operatorId;
    const operatorId = typeof rawId === "string" ? rawId : "";
    if (!operatorId || !mongoose.Types.ObjectId.isValid(operatorId)) {
      throw new AppError("Invalid operator identifier.", 400, "INVALID_ID");
    }

    const operator = await MobilityOperatorModel.findById(operatorId);
    if (!operator) {
      throw new AppError("Mobility operator not found.", 404, "OPERATOR_NOT_FOUND");
    }

    if (
      operator.verificationStatus !== "approved" ||
      operator.operationalStatus !== "active"
    ) {
      throw new AppError(
        "Mobility operator organization must be verified and active.",
        403,
        "OPERATOR_NOT_VERIFIED"
      );
    }

    next();
  } catch (error) {
    next(error);
  }
}

export function requireResourceOwnership(
  resolveOwnerId: (req: Request) => Promise<string | null> | string | null
) {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      if (!req.authUser) {
        throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
      }
      if (req.authUser.role === "admin") {
        next();
        return;
      }

      const ownerId = await resolveOwnerId(req);
      if (!ownerId) {
        throw new AppError("Resource not found.", 404, "RESOURCE_NOT_FOUND");
      }

      if (ownerId !== String(req.authUser._id)) {
        throw new AppError(
          "Access denied: resource belongs to another account.",
          403,
          "OWNERSHIP_REQUIRED"
        );
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireOperatorMembership(
  allowedRoles: OperatorMembershipRole[] = ["owner", "manager", "dispatcher", "fleet_driver"]
) {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      if (!req.authUser) {
        throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
      }

      const rawId = req.params.id ?? req.params.operatorId;
      const operatorId = typeof rawId === "string" ? rawId : "";
      if (!operatorId || !mongoose.Types.ObjectId.isValid(operatorId)) {
        throw new AppError("Invalid operator identifier.", 400, "INVALID_ID");
      }

      if (req.authUser.role === "admin") {
        next();
        return;
      }

      const operator = await MobilityOperatorModel.findById(operatorId);
      if (!operator) {
        throw new AppError("Mobility operator not found.", 404, "OPERATOR_NOT_FOUND");
      }

      if (String(operator.ownerUserId) === String(req.authUser._id)) {
        if (allowedRoles.includes("owner")) {
          next();
          return;
        }
      }

      const membership = await OperatorMembershipModel.findOne({
        operatorId: operator._id,
        userId: req.authUser._id,
        status: "active",
      });

      if (!membership || !allowedRoles.includes(membership.membershipRole)) {
        throw new AppError(
          "You do not hold active membership permissions for this operator organization.",
          403,
          "OPERATOR_MEMBERSHIP_REQUIRED"
        );
      }

      next();
    } catch (error) {
      next(error);
    }
  };
}
