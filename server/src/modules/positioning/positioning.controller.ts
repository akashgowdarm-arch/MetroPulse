import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { PositioningPolicyVersionModel } from "../../models/PositioningPolicyVersion.model.js";
import * as availabilityService from "./availability.service.js";
import * as coordinationService from "./coordination.service.js";
import * as locationService from "./location.service.js";
import {
  evaluateRealOperationalGate,
  getOrCreateActivePositioningPolicy,
} from "./policy.service.js";
import {
  computeCorridorSupplySnapshots,
  type PositioningHorizon,
} from "./supplySnapshot.service.js";

const updateAvailabilitySchema = z
  .object({
    status: z
      .enum(["offline", "available", "repositioning", "temporarily_unavailable"])
      .optional(),
    declaredAvailableSeats: z.number().int().min(0).max(30).optional(),
    selectedVehicleId: z.string().trim().nullable().optional(),
    preferredStationCodes: z
      .array(z.string().trim().min(2).max(24).transform(sanitizePlainText))
      .max(16)
      .optional(),
    preferredZoneCodes: z
      .array(z.string().trim().min(2).max(40).transform(sanitizePlainText))
      .max(24)
      .optional(),
    maxDeadheadMeters: z.number().int().min(500).max(15000).optional(),
    locationConsentGranted: z.boolean().optional(),
    expectedVersion: z.number().int().min(1).optional(),
  })
  .strict();

const upsertLocationSchema = z
  .object({
    source: z.enum(["gps", "manual_fallback", "simulated"]).default("gps"),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    accuracyMeters: z.number().min(0).max(50000).nullable().optional(),
    manualStationCode: z.string().trim().min(2).max(24).nullable().optional(),
    capturedAtUtc: z.string().datetime().optional(),
    clientSequence: z.number().int().min(0).optional(),
  })
  .strict();

const horizonQuerySchema = z.object({
  horizon: z.coerce
    .number()
    .int()
    .refine((n) => [5, 15, 30].includes(n), "Horizon must be 5, 15, or 30.")
    .optional(),
});

const acceptRecommendationSchema = z
  .object({
    stationCode: z.string().trim().min(2).max(24).optional(),
    zoneCode: z.string().trim().min(2).max(40).optional(),
    idempotencyKey: z.string().trim().min(4).max(96).optional(),
  })
  .strict();

const reasonBodySchema = z
  .object({
    reason: z.string().trim().min(3).max(200).transform(sanitizePlainText).optional(),
  })
  .strict();

const policyUpdateSchema = z
  .object({
    allowRealOperationalPositioning: z.boolean().optional(),
    validatedForRealOperations: z.boolean().optional(),
    assumedRequestsServedPerVehicle15m: z.number().min(0.25).max(20).nullable().optional(),
    cooldownSeconds: z.number().int().min(60).max(1800).optional(),
    maxDeadheadMeters: z.number().int().min(500).max(15000).optional(),
    heartbeatTtlSeconds: z.number().int().min(30).max(600).optional(),
    locationTtlSeconds: z.number().int().min(30).max(600).optional(),
    recommendationTtlSeconds: z.number().int().min(60).max(900).optional(),
    commitmentTtlSeconds: z.number().int().min(120).max(1800).optional(),
    simulatedZoneDefaultCapacity: z.number().int().min(1).max(50).optional(),
    maxZoneShareRatio: z.number().min(0.1).max(1).optional(),
    weights: z
      .object({
        demandGap: z.number().min(0).max(1).optional(),
        zoneQuality: z.number().min(0).max(1).optional(),
        capacityHeadroom: z.number().min(0).max(1).optional(),
        travelPenalty: z.number().min(0).max(1).optional(),
        stayPutBias: z.number().min(0).max(1).optional(),
      })
      .optional(),
    reason: z.string().trim().min(5).max(300).transform(sanitizePlainText),
  })
  .strict();

export async function getMyAvailability(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await availabilityService.getOrInitDriverAvailability(
      req.authUser!._id
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function updateMyAvailability(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = updateAvailabilitySchema.parse(req.body);
    const result = await availabilityService.updateDriverAvailability(
      req.authUser!._id,
      input,
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function postAvailabilityHeartbeat(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await availabilityService.recordAvailabilityHeartbeat(
      req.authUser!._id,
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function upsertMyLocation(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = upsertLocationSchema.parse(req.body);
    const result = await locationService.upsertDriverLocation(
      req.authUser!._id,
      input,
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function deleteMyLocation(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const revokeConsent = req.query.revokeConsent === "true";
    const result = await locationService.deleteDriverLocation(
      req.authUser!._id,
      revokeConsent,
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function getMyPositioningStatus(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const status = await coordinationService.getDriverPositioningStatus(
      req.authUser!._id
    );
    res.status(200).json(status);
  } catch (error) {
    next(error);
  }
}

export async function getOrRefreshMyRecommendations(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { horizon } = horizonQuerySchema.parse(req.query);
    const forceRefresh = req.method === "POST" || req.query.refresh === "true";

    if (!forceRefresh) {
      const status = await coordinationService.getDriverPositioningStatus(
        req.authUser!._id
      );
      if (status.latestRecommendation) {
        res.status(200).json({
          recommendation: status.latestRecommendation,
          activeCommitment: status.activeCommitment,
          gate: status.gate,
        });
        return;
      }
    }

    const generated = await coordinationService.generateDriverRecommendations(
      req.authUser!._id,
      { horizonMinutes: (horizon as PositioningHorizon | undefined) ?? 15 },
      req.correlationId
    );
    res.status(200).json(generated);
  } catch (error) {
    next(error);
  }
}

export async function acceptMyRecommendation(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = acceptRecommendationSchema.parse(req.body ?? {});
    const result = await coordinationService.acceptRecommendation(
      req.authUser!._id,
      String(req.params.id),
      input,
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function declineMyRecommendation(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { reason } = reasonBodySchema.parse(req.body ?? {});
    const rec = await coordinationService.declineRecommendation(
      req.authUser!._id,
      String(req.params.id),
      reason,
      req.correlationId
    );
    res.status(200).json({ recommendation: rec });
  } catch (error) {
    next(error);
  }
}

export async function cancelMyPositioning(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { reason } = reasonBodySchema.parse(req.body ?? {});
    const result = await coordinationService.cancelRecommendationOrCommitment(
      req.authUser!._id,
      String(req.params.id),
      reason,
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function reportMyArrival(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const commitment = await coordinationService.reportCommitmentArrival(
      req.authUser!._id,
      String(req.params.id),
      req.correlationId
    );
    res.status(200).json({ commitment });
  } catch (error) {
    next(error);
  }
}

export async function getMyPositioningHistory(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const limit = Number(req.query.limit ?? 20);
    const history = await coordinationService.getDriverPositioningHistory(
      req.authUser!._id,
      Number.isFinite(limit) ? limit : 20
    );
    res.status(200).json(history);
  } catch (error) {
    next(error);
  }
}

export async function getCorridorSupply(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { horizon } = horizonQuerySchema.parse(req.query);
    const corridorId = String(req.params.corridorId || "purple-indiranagar-whitefield");
    const supply = await computeCorridorSupplySnapshots({
      corridorId,
      horizonMinutes: (horizon as PositioningHorizon | undefined) ?? 15,
      persistSnapshots: true,
    });
    res.status(200).json(supply);
  } catch (error) {
    next(error);
  }
}

export async function getStationSupply(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { horizon } = horizonQuerySchema.parse(req.query);
    const stationParam = String(req.params.stationId || "").trim();
    const station = mongoose.Types.ObjectId.isValid(stationParam)
      ? await MetroStationModel.findById(stationParam).lean()
      : await MetroStationModel.findOne({
          stationCode: stationParam.toUpperCase(),
        }).lean();

    if (!station) {
      throw new AppError("Station not found.", 404, "STATION_NOT_FOUND");
    }

    const supply = await computeCorridorSupplySnapshots({
      corridorId: station.corridorId,
      horizonMinutes: (horizon as PositioningHorizon | undefined) ?? 15,
      persistSnapshots: true,
    });
    const matched = supply.stations.find((s) => s.stationCode === station.stationCode);
    if (!matched) {
      throw new AppError(
        "Station supply snapshot unavailable.",
        404,
        "STATION_SUPPLY_NOT_FOUND"
      );
    }

    res.status(200).json({
      horizonMinutes: supply.horizonMinutes,
      dataMode: supply.dataMode,
      realOperationalEnabled: supply.realOperationalEnabled,
      windowStartUtc: supply.windowStartUtc,
      asOfUtc: supply.asOfUtc,
      station: matched,
    });
  } catch (error) {
    next(error);
  }
}

export async function getOperatorPositioningOverview(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { horizon } = horizonQuerySchema.parse(req.query);
    const overview = await coordinationService.getOperatorPositioningOverview(
      String(req.params.id),
      (horizon as PositioningHorizon | undefined) ?? 15
    );
    res.status(200).json(overview);
  } catch (error) {
    next(error);
  }
}

export async function getAdminPositioningStatus(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const policy = await getOrCreateActivePositioningPolicy();
    const gate = await evaluateRealOperationalGate(policy);
    res.status(200).json({ gate, policy });
  } catch (error) {
    next(error);
  }
}

export async function getAdminPositioningPolicies(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const active = await getOrCreateActivePositioningPolicy();
    const policies = await PositioningPolicyVersionModel.find({})
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    res.status(200).json({ activePolicy: active, policies });
  } catch (error) {
    next(error);
  }
}

export async function updateAdminPositioningPolicy(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = policyUpdateSchema.parse(req.body);
    const result = await coordinationService.updateAdminPositioningPolicy(
      req.authUser!._id,
      input,
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function getAdminPositioningDiagnostics(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const diagnostics = await coordinationService.getAdminPositioningDiagnostics();
    res.status(200).json(diagnostics);
  } catch (error) {
    next(error);
  }
}

export async function getPhase7Contract(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const contract = await coordinationService.getPhase7PositioningContract();
    res.status(200).json(contract);
  } catch (error) {
    next(error);
  }
}
