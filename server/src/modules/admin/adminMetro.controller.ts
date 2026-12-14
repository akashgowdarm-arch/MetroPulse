import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { MetroArrivalRecordModel } from "../../models/MetroArrivalRecord.model.js";
import { MetroSourceImportModel } from "../../models/MetroSourceImport.model.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { validateCoordinates } from "../../services/geospatial.service.js";
import { loadBmrclCorridorDataset } from "../../services/metroDataset.js";
import {
  DeterministicSimulationProvider,
  HistoricalObservationProvider,
  LiveBmrclProvider,
  PublishedScheduleProvider,
  resolveMetroProviderSelection,
} from "../../services/metroProviders.js";
import { parsePagination } from "../../utils/pagination.js";

const createStationSchema = z
  .object({
    stationCode: z.string().trim().toUpperCase().min(2).max(24),
    canonicalName: z.string().trim().min(2).max(120).transform(sanitizePlainText),
    kannadaName: z
      .string()
      .trim()
      .max(160)
      .transform(sanitizePlainText)
      .nullable()
      .optional(),
    aliases: z.array(z.string().trim().min(1).transform(sanitizePlainText)).default([]),
    corridorId: z.string().trim().min(2).default("purple-indiranagar-whitefield"),
    corridorOrder: z.number().int().min(1).max(100),
    isCorridorEndpoint: z.boolean().default(false),
    isLineTerminus: z.boolean().default(false),
    coordinates: z.tuple([
      z.number().finite().min(-180).max(180),
      z.number().finite().min(-90).max(90),
    ]),
    operationalStatus: z
      .enum(["operational", "partial", "closed", "planned"])
      .default("operational"),
    reviewState: z
      .enum(["candidate", "reviewed", "approved", "archived"])
      .default("reviewed"),
    eastboundOffsetSecondsFromIdn: z.number().int().min(0).default(0),
    westboundOffsetSecondsFromWhtm: z.number().int().min(0).default(0),
    sourceRef: z.string().trim().min(3).max(240).default("admin-manual-entry"),
    reviewReason: z.string().trim().min(3).max(400).transform(sanitizePlainText),
  })
  .strict();

const updateStationSchema = z
  .object({
    canonicalName: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .transform(sanitizePlainText)
      .optional(),
    kannadaName: z
      .string()
      .trim()
      .max(160)
      .transform(sanitizePlainText)
      .nullable()
      .optional(),
    aliases: z
      .array(z.string().trim().min(1).transform(sanitizePlainText))
      .optional(),
    coordinates: z
      .tuple([
        z.number().finite().min(-180).max(180),
        z.number().finite().min(-90).max(90),
      ])
      .optional(),
    operationalStatus: z
      .enum(["operational", "partial", "closed", "planned"])
      .optional(),
    reviewState: z
      .enum(["candidate", "reviewed", "approved", "archived"])
      .optional(),
    reviewReason: z
      .string()
      .trim()
      .min(3)
      .max(400)
      .transform(sanitizePlainText)
      .optional(),
  })
  .strict()
  .refine(
    (data) => {
      const sensitive =
        data.reviewState === "archived" ||
        data.operationalStatus === "closed" ||
        Boolean(data.coordinates);
      return !sensitive || Boolean(data.reviewReason);
    },
    {
      message:
        "A reviewReason is required when changing coordinates, closing a station, or archiving it.",
      path: ["reviewReason"],
    }
  );

const createPickupZoneSchema = z
  .object({
    zoneCode: z.string().trim().toUpperCase().min(3).max(40),
    stationCode: z.string().trim().toUpperCase().min(2).max(24),
    name: z.string().trim().min(3).max(160).transform(sanitizePlainText),
    entranceReference: z
      .string()
      .trim()
      .max(160)
      .transform(sanitizePlainText)
      .nullable()
      .optional(),
    coordinates: z.tuple([
      z.number().finite().min(-180).max(180),
      z.number().finite().min(-90).max(90),
    ]),
    suggestedPickupType: z
      .enum(["auto_bay", "shuttle_bay", "mixed_last_mile"])
      .default("mixed_last_mile"),
    vehicleSuitability: z
      .array(z.enum(["auto_rickshaw", "shared_shuttle", "cab"]))
      .min(1)
      .default(["auto_rickshaw", "shared_shuttle"]),
    accessibilityNotes: z
      .string()
      .trim()
      .max(300)
      .transform(sanitizePlainText)
      .nullable()
      .optional(),
    capacity: z.number().int().min(1).max(200).nullable().optional(),
    parkingPermissions: z
      .string()
      .trim()
      .max(240)
      .transform(sanitizePlainText)
      .nullable()
      .optional(),
    accessConstraints: z
      .string()
      .trim()
      .max(240)
      .transform(sanitizePlainText)
      .nullable()
      .optional(),
    reviewStatus: z
      .enum(["candidate", "reviewed", "field_verified"])
      .default("reviewed"),
    reviewReason: z
      .string()
      .trim()
      .min(3)
      .max(400)
      .transform(sanitizePlainText)
      .optional(),
  })
  .strict();

const updatePickupZoneSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(3)
      .max(160)
      .transform(sanitizePlainText)
      .optional(),
    entranceReference: z
      .string()
      .trim()
      .max(160)
      .transform(sanitizePlainText)
      .nullable()
      .optional(),
    coordinates: z
      .tuple([
        z.number().finite().min(-180).max(180),
        z.number().finite().min(-90).max(90),
      ])
      .optional(),
    suggestedPickupType: z
      .enum(["auto_bay", "shuttle_bay", "mixed_last_mile"])
      .optional(),
    vehicleSuitability: z
      .array(z.enum(["auto_rickshaw", "shared_shuttle", "cab"]))
      .min(1)
      .optional(),
    accessibilityNotes: z
      .string()
      .trim()
      .max(300)
      .transform(sanitizePlainText)
      .nullable()
      .optional(),
    capacity: z.number().int().min(1).max(200).nullable().optional(),
    parkingPermissions: z
      .string()
      .trim()
      .max(240)
      .transform(sanitizePlainText)
      .nullable()
      .optional(),
    accessConstraints: z
      .string()
      .trim()
      .max(240)
      .transform(sanitizePlainText)
      .nullable()
      .optional(),
    reviewStatus: z
      .enum([
        "candidate",
        "reviewed",
        "field_verified",
        "rejected",
        "deactivated",
      ])
      .optional(),
    operationalStatus: z.enum(["candidate", "active", "inactive"]).optional(),
    reviewReason: z
      .string()
      .trim()
      .min(3)
      .max(400)
      .transform(sanitizePlainText)
      .optional(),
  })
  .strict()
  .refine(
    (data) => {
      const needsReason =
        data.reviewStatus === "rejected" || data.reviewStatus === "deactivated";
      return !needsReason || Boolean(data.reviewReason);
    },
    {
      message:
        "A reviewReason is required when rejecting or deactivating a pickup zone.",
      path: ["reviewReason"],
    }
  );

export async function getAdminMetroSources(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const dataset = loadBmrclCorridorDataset();
    const selection = resolveMetroProviderSelection(env.METRO_DATA_MODE);

    const [
      liveHealth,
      scheduledHealth,
      historicalHealth,
      simHealth,
      stationCount,
      zoneCounts,
      arrivalCounts,
      recentImports,
    ] = await Promise.all([
      new LiveBmrclProvider().healthCheck(),
      new PublishedScheduleProvider().healthCheck(),
      new HistoricalObservationProvider().healthCheck(),
      new DeterministicSimulationProvider().healthCheck(),
      MetroStationModel.countDocuments(),
      PickupZoneModel.aggregate([
        { $group: { _id: "$reviewStatus", count: { $sum: 1 } } },
      ]),
      MetroArrivalRecordModel.aggregate([
        { $group: { _id: "$dataMode", count: { $sum: 1 } } },
      ]),
      MetroSourceImportModel.find()
        .sort({ executedAtUtc: -1 })
        .limit(10)
        .select("-previousSnapshot"),
    ]);

    res.status(200).json({
      success: true,
      data: {
        sourceMetadata: dataset.sourceMetadata,
        activeProviderSelection: {
          configuredMode: selection.requestedMode,
          effectiveMode: selection.activeProvider.getCapabilities().dataMode,
          fallbackFromMode: selection.fallbackFromMode,
          fallbackReason: selection.fallbackReason,
        },
        providerHealth: {
          live: liveHealth,
          scheduled: scheduledHealth,
          historical: historicalHealth,
          simulation: simHealth,
        },
        databaseSummary: {
          totalStations: stationCount,
          pickupZonesByStatus: zoneCounts.reduce<Record<string, number>>(
            (acc, row) => {
              acc[String(row._id)] = row.count as number;
              return acc;
            },
            {}
          ),
          arrivalRecordsByMode: arrivalCounts.reduce<Record<string, number>>(
            (acc, row) => {
              acc[String(row._id)] = row.count as number;
              return acc;
            },
            {}
          ),
        },
        recentImports,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function listMetroImports(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>,
      50
    );
    const [imports, total] = await Promise.all([
      MetroSourceImportModel.find()
        .sort({ executedAtUtc: -1 })
        .skip(skip)
        .limit(limit)
        .select("-previousSnapshot"),
      MetroSourceImportModel.countDocuments(),
    ]);

    res.status(200).json({
      success: true,
      data: {
        imports,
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

export async function createAdminStation(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = createStationSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        "Invalid station creation payload.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const [lng, lat] = parsed.data.coordinates;
    validateCoordinates(lat, lng);

    const existing = await MetroStationModel.findOne({
      stationCode: parsed.data.stationCode,
    });
    if (existing) {
      throw new AppError(
        `Station code ${parsed.data.stationCode} already exists.`,
        409,
        "STATION_CODE_CONFLICT"
      );
    }

    const created = await MetroStationModel.create({
      stationCode: parsed.data.stationCode,
      canonicalName: parsed.data.canonicalName,
      kannadaName: parsed.data.kannadaName ?? null,
      aliases: parsed.data.aliases,
      line: "purple",
      corridorId: parsed.data.corridorId,
      corridorOrder: parsed.data.corridorOrder,
      isCorridorEndpoint: parsed.data.isCorridorEndpoint,
      isLineTerminus: parsed.data.isLineTerminus,
      location: { type: "Point", coordinates: [lng, lat] },
      coordinatePrecision: "admin_manual_verified",
      operationalStatus: parsed.data.operationalStatus,
      entrances: [],
      eastboundOffsetSecondsFromIdn: parsed.data.eastboundOffsetSecondsFromIdn,
      westboundOffsetSecondsFromWhtm: parsed.data.westboundOffsetSecondsFromWhtm,
      sourceRef: parsed.data.sourceRef,
      datasetVersion: "admin-manual",
      reviewState: parsed.data.reviewState,
      version: 1,
      lastVerifiedAtUtc: new Date(),
      reviewedByAdminId: req.authUser?._id ?? null,
      reviewedAtUtc: new Date(),
      reviewReason: parsed.data.reviewReason,
    });

    await recordAuditLog({
      actorUserId: req.authUser ? String(req.authUser._id) : undefined,
      actorRole: req.authUser?.role,
      actionType: "ADMIN_METRO_STATION_CREATED",
      targetResource: "MetroStation",
      targetId: created.stationCode,
      safeMetadata: {
        corridorOrder: created.corridorOrder,
        reviewState: created.reviewState,
        reason: parsed.data.reviewReason,
      },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(201).json({
      success: true,
      data: { station: created },
    });
  } catch (err) {
    next(err);
  }
}

export async function updateAdminStation(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = updateStationSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        "Invalid station update payload.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const idOrCode = String(req.params.id ?? "").trim();
    const station = mongoose.isValidObjectId(idOrCode)
      ? await MetroStationModel.findById(idOrCode)
      : await MetroStationModel.findOne({ stationCode: idOrCode.toUpperCase() });

    if (!station) {
      throw new AppError("Metro station not found.", 404, "STATION_NOT_FOUND");
    }

    if (parsed.data.canonicalName !== undefined) {
      station.canonicalName = parsed.data.canonicalName;
    }
    if (parsed.data.kannadaName !== undefined) {
      station.kannadaName = parsed.data.kannadaName;
    }
    if (parsed.data.aliases !== undefined) {
      station.aliases = parsed.data.aliases;
    }
    if (parsed.data.coordinates !== undefined) {
      const [lng, lat] = parsed.data.coordinates;
      validateCoordinates(lat, lng);
      station.location = { type: "Point", coordinates: [lng, lat] };
      station.coordinatePrecision = "admin_reviewed_point";
    }
    if (parsed.data.operationalStatus !== undefined) {
      station.operationalStatus = parsed.data.operationalStatus;
    }
    if (parsed.data.reviewState !== undefined) {
      station.reviewState = parsed.data.reviewState;
    }
    if (parsed.data.reviewReason !== undefined) {
      station.reviewReason = parsed.data.reviewReason;
    }

    station.version += 1;
    station.lastVerifiedAtUtc = new Date();
    station.reviewedAtUtc = new Date();
    station.reviewedByAdminId = req.authUser?._id ?? null;

    await station.save();

    await recordAuditLog({
      actorUserId: req.authUser ? String(req.authUser._id) : undefined,
      actorRole: req.authUser?.role,
      actionType: "ADMIN_METRO_STATION_UPDATED",
      targetResource: "MetroStation",
      targetId: station.stationCode,
      safeMetadata: {
        reviewState: station.reviewState,
        operationalStatus: station.operationalStatus,
        version: station.version,
        reason: parsed.data.reviewReason ?? null,
      },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({
      success: true,
      data: { station },
    });
  } catch (err) {
    next(err);
  }
}

export async function listAdminPickupZones(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>,
      100
    );

    const filter: Record<string, unknown> = {};
    if (
      typeof req.query.stationCode === "string" &&
      req.query.stationCode.trim()
    ) {
      filter.stationCode = req.query.stationCode.trim().toUpperCase();
    }
    if (
      typeof req.query.reviewStatus === "string" &&
      ["candidate", "reviewed", "field_verified", "rejected", "deactivated"].includes(
        req.query.reviewStatus
      )
    ) {
      filter.reviewStatus = req.query.reviewStatus;
    }

    const [pickupZones, total] = await Promise.all([
      PickupZoneModel.find(filter)
        .sort({ stationCode: 1, zoneCode: 1 })
        .skip(skip)
        .limit(limit),
      PickupZoneModel.countDocuments(filter),
    ]);

    res.status(200).json({
      success: true,
      data: {
        pickupZones,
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

export async function createAdminPickupZone(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = createPickupZoneSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        "Invalid pickup zone creation payload.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const [lng, lat] = parsed.data.coordinates;
    validateCoordinates(lat, lng);

    const station = await MetroStationModel.findOne({
      stationCode: parsed.data.stationCode,
    });
    if (!station) {
      throw new AppError(
        `Station ${parsed.data.stationCode} not found.`,
        404,
        "STATION_NOT_FOUND"
      );
    }

    const existingZone = await PickupZoneModel.findOne({
      zoneCode: parsed.data.zoneCode,
    });
    if (existingZone) {
      throw new AppError(
        `Pickup zone code ${parsed.data.zoneCode} already exists.`,
        409,
        "ZONE_CODE_CONFLICT"
      );
    }

    const zone = await PickupZoneModel.create({
      zoneCode: parsed.data.zoneCode,
      stationId: station._id,
      stationCode: station.stationCode,
      name: parsed.data.name,
      entranceReference: parsed.data.entranceReference ?? null,
      location: { type: "Point", coordinates: [lng, lat] },
      suggestedPickupType: parsed.data.suggestedPickupType,
      vehicleSuitability: parsed.data.vehicleSuitability,
      accessibilityNotes: parsed.data.accessibilityNotes ?? null,
      capacity: parsed.data.capacity ?? null,
      parkingPermissions: parsed.data.parkingPermissions ?? null,
      accessConstraints: parsed.data.accessConstraints ?? null,
      reviewStatus: parsed.data.reviewStatus,
      operationalStatus:
        parsed.data.reviewStatus === "candidate" ? "candidate" : "active",
      provenance:
        parsed.data.reviewStatus === "field_verified"
          ? "admin_field_verified"
          : "admin_created",
      sourceRef: "admin-metro-console",
      datasetVersion: station.datasetVersion,
      reviewedByAdminId: req.authUser?._id ?? null,
      reviewedAtUtc: new Date(),
      reviewReason: parsed.data.reviewReason ?? "Admin created pickup zone",
    });

    await recordAuditLog({
      actorUserId: req.authUser ? String(req.authUser._id) : undefined,
      actorRole: req.authUser?.role,
      actionType: "ADMIN_PICKUP_ZONE_CREATED",
      targetResource: "PickupZone",
      targetId: zone.zoneCode,
      safeMetadata: {
        stationCode: zone.stationCode,
        reviewStatus: zone.reviewStatus,
        reason: parsed.data.reviewReason ?? null,
      },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(201).json({
      success: true,
      data: { pickupZone: zone },
    });
  } catch (err) {
    next(err);
  }
}

export async function updateAdminPickupZone(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = updatePickupZoneSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(
        "Invalid pickup zone update payload.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const idOrCode = String(req.params.id ?? "").trim();
    const zone = mongoose.isValidObjectId(idOrCode)
      ? await PickupZoneModel.findById(idOrCode)
      : await PickupZoneModel.findOne({ zoneCode: idOrCode.toUpperCase() });

    if (!zone) {
      throw new AppError("Pickup zone not found.", 404, "PICKUP_ZONE_NOT_FOUND");
    }

    if (parsed.data.name !== undefined) zone.name = parsed.data.name;
    if (parsed.data.entranceReference !== undefined) {
      zone.entranceReference = parsed.data.entranceReference;
    }
    if (parsed.data.coordinates !== undefined) {
      const [lng, lat] = parsed.data.coordinates;
      validateCoordinates(lat, lng);
      zone.location = { type: "Point", coordinates: [lng, lat] };
    }
    if (parsed.data.suggestedPickupType !== undefined) {
      zone.suggestedPickupType = parsed.data.suggestedPickupType;
    }
    if (parsed.data.vehicleSuitability !== undefined) {
      zone.vehicleSuitability = parsed.data.vehicleSuitability;
    }
    if (parsed.data.accessibilityNotes !== undefined) {
      zone.accessibilityNotes = parsed.data.accessibilityNotes;
    }
    if (parsed.data.capacity !== undefined) zone.capacity = parsed.data.capacity;
    if (parsed.data.parkingPermissions !== undefined) {
      zone.parkingPermissions = parsed.data.parkingPermissions;
    }
    if (parsed.data.accessConstraints !== undefined) {
      zone.accessConstraints = parsed.data.accessConstraints;
    }
    if (parsed.data.reviewReason !== undefined) {
      zone.reviewReason = parsed.data.reviewReason;
    }

    if (parsed.data.reviewStatus !== undefined) {
      zone.reviewStatus = parsed.data.reviewStatus;
      if (
        parsed.data.reviewStatus === "deactivated" ||
        parsed.data.reviewStatus === "rejected"
      ) {
        zone.operationalStatus = "inactive";
        zone.softDeactivatedAtUtc = new Date();
      } else if (
        parsed.data.reviewStatus === "reviewed" ||
        parsed.data.reviewStatus === "field_verified"
      ) {
        zone.operationalStatus =
          parsed.data.operationalStatus ?? "active";
        zone.softDeactivatedAtUtc = null;
        if (parsed.data.reviewStatus === "field_verified") {
          zone.provenance = "admin_field_verified";
        }
      }
    } else if (parsed.data.operationalStatus !== undefined) {
      zone.operationalStatus = parsed.data.operationalStatus;
    }

    zone.reviewedByAdminId = req.authUser?._id ?? null;
    zone.reviewedAtUtc = new Date();

    await zone.save();

    await recordAuditLog({
      actorUserId: req.authUser ? String(req.authUser._id) : undefined,
      actorRole: req.authUser?.role,
      actionType:
        zone.reviewStatus === "deactivated"
          ? "ADMIN_PICKUP_ZONE_DEACTIVATED"
          : "ADMIN_PICKUP_ZONE_UPDATED",
      targetResource: "PickupZone",
      targetId: zone.zoneCode,
      safeMetadata: {
        stationCode: zone.stationCode,
        reviewStatus: zone.reviewStatus,
        operationalStatus: zone.operationalStatus,
        reason: parsed.data.reviewReason ?? null,
      },
      correlationId: req.correlationId,
      result: "success",
    });

    res.status(200).json({
      success: true,
      data: { pickupZone: zone },
    });
  } catch (err) {
    next(err);
  }
}
