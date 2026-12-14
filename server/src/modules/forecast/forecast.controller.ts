import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { AuditLogModel } from "../../models/AuditLog.model.js";
import { DemandForecastModel } from "../../models/DemandForecast.model.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { ForecastModelRecordModel } from "../../models/ForecastModelRecord.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { OperatorMembershipModel } from "../../models/OperatorMembership.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { StationDemandObservationModel } from "../../models/StationDemandObservation.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { parsePagination } from "../../utils/pagination.js";
import {
  getAllowedMlMode,
  getForecastSystemStatus,
  getOrComputeCorridorForecasts,
  readLocalRegistryIndexSafe,
  resolveStationOrThrow,
  syncLocalMlRegistryToMongo,
} from "./forecast.service.js";

const stationForecastQuerySchema = z.object({
  horizon: z.coerce
    .number()
    .int()
    .refine((n) => [5, 15, 30].includes(n), "Horizon must be 5, 15, or 30.")
    .optional(),
  allowStale: z.enum(["true", "false"]).optional(),
});

const historyQuerySchema = z.object({
  horizon: z.coerce
    .number()
    .int()
    .refine((n) => [5, 15, 30].includes(n), "Horizon must be 5, 15, or 30.")
    .optional(),
  days: z.coerce.number().int().min(1).max(7).default(2),
});

const modelActionSchema = z
  .object({
    modelVersion: z.string().trim().min(3).max(120),
    targetMode: z.enum(["SIMULATED", "REAL"]),
    reason: z.string().trim().min(5).max(300).transform(sanitizePlainText),
  })
  .strict();

export async function requireVerifiedDriverOrOperatorOrAdmin(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.authUser) {
      throw new AppError("Authentication required.", 401, "AUTH_REQUIRED");
    }
    const role = req.authUser.role;
    if (role === "admin") {
      next();
      return;
    }
    if (role === "driver") {
      const dp = await DriverProfileModel.findOne({ userId: req.authUser._id });
      if (!dp || dp.verificationStatus !== "approved") {
        throw new AppError(
          "Driver verification approval is required to access historical forecast analytics.",
          403,
          "DRIVER_NOT_VERIFIED"
        );
      }
      next();
      return;
    }
    if (role === "operator") {
      const ownedApproved = await MobilityOperatorModel.findOne({
        ownerUserId: req.authUser._id,
        verificationStatus: "approved",
        operationalStatus: "active",
      });
      if (ownedApproved) {
        next();
        return;
      }
      const memberships = await OperatorMembershipModel.find({
        userId: req.authUser._id,
        status: "active",
      }).lean();
      if (memberships.length > 0) {
        const activeOp = await MobilityOperatorModel.findOne({
          _id: { $in: memberships.map((m) => m.operatorId) },
          verificationStatus: "approved",
          operationalStatus: "active",
        });
        if (activeOp) {
          next();
          return;
        }
      }
      throw new AppError(
        "Active approved mobility operator organization membership is required.",
        403,
        "OPERATOR_NOT_VERIFIED"
      );
    }
    throw new AppError("Insufficient role permissions.", 403, "INSUFFICIENT_ROLE");
  } catch (err) {
    next(err);
  }
}

export async function getForecastStatus(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const status = await getForecastSystemStatus();
    res.status(200).json({
      success: true,
      data: status,
    });
  } catch (err) {
    next(err);
  }
}

export async function getStationForecast(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const station = await resolveStationOrThrow(String(req.params.stationId ?? ""));
    const parsed = stationForecastQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        "Invalid forecast query parameters.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const horizons: Array<5 | 15 | 30> = parsed.data.horizon
      ? [parsed.data.horizon as 5 | 15 | 30]
      : [5, 15, 30];

    const batch = await getOrComputeCorridorForecasts({
      corridorId: station.corridorId,
      horizons,
      allowStale: parsed.data.allowStale !== "false",
    });

    const stationForecasts = batch.forecasts.filter(
      (f) => f.stationCode === station.stationCode
    );

    res.status(200).json({
      success: true,
      data: {
        status: batch.status,
        stationCode: station.stationCode,
        stationName: station.canonicalName,
        corridorOrder: station.corridorOrder,
        dataMode: batch.dataMode,
        originUtc: batch.originUtc,
        asOfUtc: batch.asOfUtc,
        cached: batch.cached,
        staleFallback: batch.staleFallback,
        unavailableReason: batch.unavailableReason,
        forecasts: stationForecasts,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getCorridorForecast(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const corridorId = String(req.params.corridorId ?? "").trim();
    const parsed = stationForecastQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        "Invalid corridor forecast query parameters.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const horizons: Array<5 | 15 | 30> = parsed.data.horizon
      ? [parsed.data.horizon as 5 | 15 | 30]
      : [15];

    const batch = await getOrComputeCorridorForecasts({
      corridorId,
      horizons,
      allowStale: parsed.data.allowStale !== "false",
    });

    res.status(200).json({
      success: true,
      data: batch,
    });
  } catch (err) {
    next(err);
  }
}

export async function getStationForecastHistory(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const station = await resolveStationOrThrow(String(req.params.stationId ?? ""));
    const parsed = historyQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        "Invalid forecast history query parameters.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>,
      100
    );

    const since = new Date(Date.now() - parsed.data.days * 86_400_000);
    const filter: Record<string, unknown> = {
      stationCode: station.stationCode,
      originUtc: { $gte: since },
      dataMode: getAllowedMlMode() === "REAL" ? "HISTORICAL" : "SIMULATED",
    };
    if (parsed.data.horizon) {
      filter.horizonMinutes = parsed.data.horizon;
    }

    const [history, total] = await Promise.all([
      DemandForecastModel.find(filter)
        .sort({ originUtc: -1, horizonMinutes: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      DemandForecastModel.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: {
        stationCode: station.stationCode,
        stationName: station.canonicalName,
        disclaimer:
          "Historical stored predictions only — strictly separate from actual observed StationDemandObservations.",
        history,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getPhase6Handoff(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const batch = await getOrComputeCorridorForecasts({
      corridorId: "purple-indiranagar-whitefield",
      horizons: [5, 15, 30],
      allowStale: true,
    });
    const zones = await PickupZoneModel.find({
      reviewStatus: { $nin: ["rejected", "deactivated"] },
    })
      .select("stationCode zoneCode name reviewStatus operationalStatus")
      .lean();

    const zonesByStation = new Map<string, typeof zones>();
    for (const z of zones) {
      const arr = zonesByStation.get(z.stationCode) ?? [];
      arr.push(z);
      zonesByStation.set(z.stationCode, arr);
    }

    const stationSnapshots = Array.from(
      new Set(batch.forecasts.map((f) => f.stationCode))
    ).map((code) => {
      const items = batch.forecasts.filter((f) => f.stationCode === code);
      const first = items[0];
      return {
        stationCode: code,
        stationName: first.stationName,
        originUtc: first.originUtc,
        horizons: items.map((h) => ({
          horizonMinutes: h.horizonMinutes,
          expectedNewRideRequests: h.expectedRequests,
          lowerBound: h.lowerBound,
          upperBound: h.upperBound,
          demandCategory: h.demandCategory,
        })),
        modelVersion: first.modelVersion,
        dataMode: first.dataMode,
        dataQualityStatus: first.dataQualityStatus,
        pickupZoneReferences: (zonesByStation.get(code) ?? []).map((z) => ({
          zoneCode: z.zoneCode,
          name: z.name,
          reviewStatus: z.reviewStatus,
        })),
        // Live supply engine belongs to Phase 6; explicitly null until Phase 6
        availableDriversCount: null,
        availablePassengerSeats: null,
        demandSupplyGap: null,
        waitingTimeEstimateMinutes: null,
      };
    });

    res.status(200).json({
      success: true,
      data: {
        contractVersion: "phase6-handoff-v1",
        status: batch.status,
        corridorId: batch.corridorId,
        dataMode: batch.dataMode,
        supplyStatus: "unavailable_planned_phase6",
        supplyNote:
          "Live driver availability and vehicle seat supply belong to Phase 6; null supply is never treated as zero drivers.",
        stations: stationSnapshots,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getAdminForecastModels(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await syncLocalMlRegistryToMongo();
    const models = await ForecastModelRecordModel.find()
      .sort({ registeredAtUtc: -1 })
      .lean();
    const status = await getForecastSystemStatus();
    const regInfo = readLocalRegistryIndexSafe();

    res.status(200).json({
      success: true,
      data: {
        systemStatus: status,
        registryPointers: regInfo
          ? {
              activeRealVersion: regInfo.index.activeRealVersion,
              activeSimulatedVersion: regInfo.index.activeSimulatedVersion,
            }
          : { activeRealVersion: null, activeSimulatedVersion: null },
        models,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function postAdminSyncForecastModels(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await syncLocalMlRegistryToMongo(
      req.authUser ? String(req.authUser._id) : undefined
    );
    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

export async function postAdminActivateForecastModel(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = modelActionSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        "Invalid model activation payload.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const { modelVersion, targetMode, reason } = parsed.data;
    const model = await ForecastModelRecordModel.findOne({ modelVersion });
    if (!model) {
      throw new AppError("Forecast model version not found.", 404, "MODEL_NOT_FOUND");
    }

    if (targetMode === "REAL") {
      if (model.dataMode !== "REAL" || !model.realOperationalEligible) {
        throw new AppError(
          "Forbidden: A SIMULATED or real-ineligible model cannot be activated for REAL operation.",
          403,
          "SIMULATED_MODEL_REAL_ACTIVATION_FORBIDDEN"
        );
      }
    }

    await ForecastModelRecordModel.updateMany(
      { dataMode: model.dataMode, status: "active" },
      { $set: { status: "validated" } }
    );
    model.status = "active";
    model.activatedAtUtc = new Date();
    model.activatedByAdminId = req.authUser?._id ?? null;
    model.activationReason = reason;
    await model.save();

    await recordAuditLog({
      actorUserId: req.authUser ? String(req.authUser._id) : undefined,
      actorRole: req.authUser?.role,
      actionType: "ADMIN_FORECAST_MODEL_ACTIVATED",
      targetResource: "ForecastModels",
      targetId: modelVersion,
      safeMetadata: { targetMode, dataMode: model.dataMode, reason },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({
      success: true,
      data: { model },
    });
  } catch (err) {
    next(err);
  }
}

export async function getAdminForecastDataQuality(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const [modeAgg, recentForecastStats, recentAudits] = await Promise.all([
      StationDemandObservationModel.aggregate([
        {
          $group: {
            _id: { dataMode: "$dataMode", coverageState: "$coverageState" },
            count: { $sum: 1 },
            earliestUtc: { $min: "$windowStartUtc" },
            latestUtc: { $max: "$windowStartUtc" },
          },
        },
      ]),
      DemandForecastModel.aggregate([
        {
          $group: {
            _id: { dataMode: "$dataMode", freshnessStatus: "$freshnessStatus" },
            count: { $sum: 1 },
            latestComputedUtc: { $max: "$computedAtUtc" },
          },
        },
      ]),
      AuditLogModel.find({
        actionType: { $regex: /FORECAST|DEMAND_OBSERVATIONS/ },
      })
        .sort({ timestampUtc: -1 })
        .limit(15)
        .lean(),
    ]);

    res.status(200).json({
      success: true,
      data: {
        observationBreakdown: modeAgg.map((r) => ({
          dataMode: r._id.dataMode,
          coverageState: r._id.coverageState,
          count: r.count,
          earliestUtc: r.earliestUtc,
          latestUtc: r.latestUtc,
        })),
        cachedForecastBreakdown: recentForecastStats.map((r) => ({
          dataMode: r._id.dataMode,
          freshnessStatus: r._id.freshnessStatus,
          count: r.count,
          latestComputedUtc: r.latestComputedUtc,
        })),
        recentForecastAudits: recentAudits,
      },
    });
  } catch (err) {
    next(err);
  }
}
