import type { NextFunction, Request, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { MetroArrivalRecordModel } from "../../models/MetroArrivalRecord.model.js";
import { MetroSourceImportModel } from "../../models/MetroSourceImport.model.js";
import { MetroStationModel, type IMetroStation } from "../../models/MetroStation.model.js";
import { PickupZoneModel, type PickupZoneReviewStatus } from "../../models/PickupZone.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import {
  findNearbyPickupZones,
  findNearbyStations,
  findStationsInBoundingBox,
} from "../../services/geospatial.service.js";
import { loadBmrclCorridorDataset } from "../../services/metroDataset.js";
import {
  DeterministicSimulationProvider,
  HistoricalObservationProvider,
  LiveBmrclProvider,
  PublishedScheduleProvider,
  getIstDateContext,
  resolveMetroProviderSelection,
} from "../../services/metroProviders.js";
import type { ProvenanceEnvelope } from "../../types/provenance.js";
import { parsePagination } from "../../utils/pagination.js";

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildDatasetProvenance(): ProvenanceEnvelope {
  const dataset = loadBmrclCorridorDataset();
  const ist = getIstDateContext(new Date());
  const yyyymmdd = ist.serviceDateIst.replace(/-/g, "");
  const isValid =
    yyyymmdd >= dataset.sourceMetadata.feedStartDate &&
    yyyymmdd <= dataset.sourceMetadata.feedEndDate;

  return {
    dataMode: "SCHEDULED",
    sourceType: "community_derived_odbl",
    authority: dataset.sourceMetadata.authority,
    providerId: dataset.sourceMetadata.sourceId,
    datasetVersion: dataset.sourceMetadata.feedVersion,
    sourceReference: dataset.sourceMetadata.url,
    observationTimestampUtc: null,
    ingestionTimestampUtc: new Date().toISOString(),
    effectiveServicePeriod: `${dataset.sourceMetadata.feedStartDate}-${dataset.sourceMetadata.feedEndDate}`,
    freshnessStatus: isValid ? "fresh" : "expired",
    expiresAtUtc: null,
    qualityFlags: [
      "odbl_derived_from_bmrcl_and_osm",
      ...(!isValid ? ["outside_feed_validity_window"] : []),
    ],
    availabilityStatus: "available",
  };
}

async function resolveStationByIdOrCode(idOrCode: string): Promise<IMetroStation> {
  const trimmed = idOrCode.trim();
  let station: IMetroStation | null = null;
  if (mongoose.isValidObjectId(trimmed)) {
    station = await MetroStationModel.findById(trimmed);
  }
  if (!station) {
    station = await MetroStationModel.findOne({
      stationCode: trimmed.toUpperCase(),
    });
  }
  if (!station) {
    throw new AppError("Metro station not found.", 404, "STATION_NOT_FOUND");
  }
  return station;
}

function serializeStation(
  station: IMetroStation,
  pickupZoneSummary?: { totalEligibleZones: number; fieldVerifiedZones: number }
) {
  return {
    id: String(station._id),
    stationCode: station.stationCode,
    canonicalName: station.canonicalName,
    kannadaName: station.kannadaName ?? null,
    aliases: station.aliases ?? [],
    line: station.line,
    corridorId: station.corridorId,
    corridorOrder: station.corridorOrder,
    isCorridorEndpoint: station.isCorridorEndpoint,
    isLineTerminus: station.isLineTerminus,
    location: station.location,
    coordinatePrecision: station.coordinatePrecision,
    operationalStatus: station.operationalStatus,
    entrances: station.entrances ?? [],
    eastboundOffsetSecondsFromIdn: station.eastboundOffsetSecondsFromIdn,
    westboundOffsetSecondsFromWhtm: station.westboundOffsetSecondsFromWhtm,
    sourceRef: station.sourceRef,
    datasetVersion: station.datasetVersion,
    reviewState: station.reviewState,
    version: station.version,
    lastVerifiedAtUtc: station.lastVerifiedAtUtc,
    pickupZoneSummary: pickupZoneSummary ?? {
      totalEligibleZones: 0,
      fieldVerifiedZones: 0,
    },
  };
}

const nearbyQuerySchema = z.object({
  lat: z.coerce
    .number()
    .finite()
    .min(-90, "Latitude must be >= -90.")
    .max(90, "Latitude must be <= 90."),
  lng: z.coerce
    .number()
    .finite()
    .min(-180, "Longitude must be >= -180.")
    .max(180, "Longitude must be <= 180."),
  radiusMeters: z.coerce.number().int().min(50).max(15_000).optional(),
  limit: z.coerce.number().int().min(1).max(20).optional(),
  includeUnreviewed: z.enum(["true", "false"]).optional(),
});

const bboxQuerySchema = z.object({
  minLng: z.coerce.number().finite().min(-180).max(180),
  minLat: z.coerce.number().finite().min(-90).max(90),
  maxLng: z.coerce.number().finite().min(-180).max(180),
  maxLat: z.coerce.number().finite().min(-90).max(90),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

const arrivalsQuerySchema = z.object({
  direction: z
    .enum(["eastbound_whitefield", "westbound_challaghatta"])
    .default("eastbound_whitefield"),
  horizonMinutes: z.coerce.number().int().min(5).max(120).default(45),
  mode: z
    .enum(["live", "scheduled", "historical", "simulated", "simulation"])
    .optional(),
  atUtc: z.string().datetime({ offset: true }).optional(),
});

export async function listStations(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { page, limit, skip } = parsePagination(
      req.query as Record<string, unknown>,
      50
    );

    const filter: Record<string, unknown> = {};
    if (req.query.line === "purple") {
      filter.line = "purple";
    }
    if (
      typeof req.query.corridorId === "string" &&
      req.query.corridorId.trim().length > 0
    ) {
      filter.corridorId = req.query.corridorId.trim();
    }
    if (
      typeof req.query.reviewState === "string" &&
      ["candidate", "reviewed", "approved", "archived"].includes(
        req.query.reviewState
      )
    ) {
      filter.reviewState = req.query.reviewState;
    } else if (req.query.includeArchived !== "true") {
      filter.reviewState = { $ne: "archived" };
    }

    if (
      typeof req.query.operationalStatus === "string" &&
      ["operational", "partial", "closed", "planned"].includes(
        req.query.operationalStatus
      )
    ) {
      filter.operationalStatus = req.query.operationalStatus;
    }

    if (typeof req.query.search === "string" && req.query.search.trim()) {
      const term = sanitizePlainText(req.query.search.trim()).slice(0, 80);
      if (term.length > 0) {
        const regex = new RegExp(escapeRegex(term), "i");
        filter.$or = [
          { stationCode: regex },
          { canonicalName: regex },
          { kannadaName: regex },
          { aliases: regex },
        ];
      }
    }

    const [stations, total] = await Promise.all([
      MetroStationModel.find(filter)
        .sort({ corridorOrder: 1, stationCode: 1 })
        .skip(skip)
        .limit(limit),
      MetroStationModel.countDocuments(filter),
    ]);

    const stationIds = stations.map((s) => s._id);
    const zoneCounts = await PickupZoneModel.aggregate([
      {
        $match: {
          stationId: { $in: stationIds },
          reviewStatus: { $nin: ["rejected", "deactivated"] },
        },
      },
      {
        $group: {
          _id: "$stationId",
          totalEligibleZones: { $sum: 1 },
          fieldVerifiedZones: {
            $sum: { $cond: [{ $eq: ["$reviewStatus", "field_verified"] }, 1, 0] },
          },
        },
      },
    ]);

    const summaryMap = new Map<
      string,
      { totalEligibleZones: number; fieldVerifiedZones: number }
    >();
    for (const row of zoneCounts) {
      summaryMap.set(String(row._id), {
        totalEligibleZones: row.totalEligibleZones as number,
        fieldVerifiedZones: row.fieldVerifiedZones as number,
      });
    }

    res.status(200).json({
      success: true,
      data: {
        stations: stations.map((s) =>
          serializeStation(s, summaryMap.get(String(s._id)))
        ),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
        provenance: buildDatasetProvenance(),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getNearbyStations(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = nearbyQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        "Invalid nearby station query parameters.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const result = await findNearbyStations({
      lat: parsed.data.lat,
      lng: parsed.data.lng,
      radiusMeters: parsed.data.radiusMeters,
      limit: parsed.data.limit,
      includeUnreviewed: parsed.data.includeUnreviewed === "true",
    });

    res.status(200).json({
      success: true,
      data: {
        ...result,
        distanceDisclaimer:
          "Distances are straight-line geodesic calculations from MongoDB $geoNear, not road network routes or travel times.",
        privacyNotice: "Query coordinates were not stored or logged.",
        provenance: buildDatasetProvenance(),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getNearbyPickupZones(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = nearbyQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        "Invalid nearby pickup-zone query parameters.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const result = await findNearbyPickupZones({
      lat: parsed.data.lat,
      lng: parsed.data.lng,
      radiusMeters: parsed.data.radiusMeters,
      limit: parsed.data.limit,
      includeCandidates: parsed.data.includeUnreviewed === "true",
    });

    res.status(200).json({
      success: true,
      data: {
        ...result,
        distanceDisclaimer:
          "Distances are straight-line geodesic calculations, not walking/road paths.",
        privacyNotice: "Query coordinates were not stored or logged.",
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getStationDetail(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const station = await resolveStationByIdOrCode(String(req.params.id ?? ""));
    const zones = await PickupZoneModel.find({
      stationId: station._id,
      reviewStatus: { $nin: ["rejected", "deactivated"] },
    });

    res.status(200).json({
      success: true,
      data: {
        station: serializeStation(station, {
          totalEligibleZones: zones.length,
          fieldVerifiedZones: zones.filter(
            (z) => z.reviewStatus === "field_verified"
          ).length,
        }),
        directions: [
          {
            id: "eastbound_whitefield",
            label: "Towards Whitefield (Kadugodi)",
            terminusStationCode: "WHTM",
            corridorEndStationCode: "WHTM",
          },
          {
            id: "westbound_challaghatta",
            label: "Towards Challaghatta (via Indiranagar)",
            terminusStationCode: "CLGA",
            corridorEndStationCode: "IDN",
            note: "Indiranagar (IDN) is the western pilot corridor endpoint; BMRCL Purple Line continues west to Challaghatta.",
          },
        ],
        provenance: buildDatasetProvenance(),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getStationArrivals(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const station = await resolveStationByIdOrCode(String(req.params.id ?? ""));
    const parsed = arrivalsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        "Invalid station arrivals query parameters.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const nowUtc = parsed.data.atUtc ? new Date(parsed.data.atUtc) : new Date();
    const selection = resolveMetroProviderSelection(
      parsed.data.mode ?? env.METRO_DATA_MODE
    );

    const arrivalsResult = await selection.activeProvider.getStationArrivals({
      station,
      direction: parsed.data.direction,
      nowUtc,
      horizonMinutes: parsed.data.horizonMinutes,
    });

    if (selection.fallbackFromMode) {
      arrivalsResult.provenance.fallbackFromMode = selection.fallbackFromMode;
      arrivalsResult.provenance.fallbackReason = selection.fallbackReason;
      await recordAuditLog({
        actorUserId: req.authUser ? String(req.authUser._id) : undefined,
        actorRole: req.authUser?.role,
        actionType: "METRO_PROVIDER_FALLBACK",
        targetResource: "MetroStation",
        targetId: station.stationCode,
        safeMetadata: {
          requestedMode: selection.requestedMode,
          effectiveMode: arrivalsResult.provenance.dataMode,
          reason: selection.fallbackReason,
        },
        correlationId: req.correlationId,
        result: "success",
      });
    }

    res.status(200).json({
      success: true,
      data: arrivalsResult,
    });
  } catch (err) {
    next(err);
  }
}

export async function getStationPickupZones(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const station = await resolveStationByIdOrCode(String(req.params.id ?? ""));
    const includeCandidates = req.query.includeCandidates === "true";

    const allowedReview: PickupZoneReviewStatus[] = includeCandidates
      ? ["candidate", "reviewed", "field_verified"]
      : ["reviewed", "field_verified"];

    const zones = await PickupZoneModel.find({
      stationId: station._id,
      reviewStatus: { $in: allowedReview },
    }).sort({ reviewStatus: 1, zoneCode: 1 });

    res.status(200).json({
      success: true,
      data: {
        stationCode: station.stationCode,
        canonicalName: station.canonicalName,
        includeCandidates,
        pickupZones: zones.map((z) => ({
          id: String(z._id),
          zoneCode: z.zoneCode,
          stationId: String(z.stationId),
          stationCode: z.stationCode,
          name: z.name,
          entranceReference: z.entranceReference ?? null,
          location: z.location,
          suggestedPickupType: z.suggestedPickupType,
          vehicleSuitability: z.vehicleSuitability,
          accessibilityNotes: z.accessibilityNotes ?? null,
          capacity: z.capacity ?? null,
          parkingPermissions: z.parkingPermissions ?? null,
          accessConstraints: z.accessConstraints ?? null,
          reviewStatus: z.reviewStatus,
          operationalStatus: z.operationalStatus,
          provenance: z.provenance,
          sourceRef: z.sourceRef,
          datasetVersion: z.datasetVersion,
          reviewedAtUtc: z.reviewedAtUtc ?? null,
        })),
        disclaimer:
          "Candidate zones are seeded near station/OSM entrance coordinates for admin review. Capacity, parking permissions, and access constraints remain null until field verification.",
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getCorridorGeo(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const dataset = loadBmrclCorridorDataset();
    const requestedId = String(req.params.id ?? "").trim();
    if (requestedId !== dataset.corridor.corridorId) {
      throw new AppError("Corridor not found.", 404, "CORRIDOR_NOT_FOUND");
    }

    const stations = await MetroStationModel.find({
      corridorId: requestedId,
      reviewState: { $ne: "archived" },
    }).sort({ corridorOrder: 1 });

    const schematicCoordinates = stations.map((s) => s.location.coordinates);

    res.status(200).json({
      success: true,
      data: {
        corridor: dataset.corridor,
        stationCount: stations.length,
        stations: stations.map((s) => serializeStation(s)),
        schematicGeometry: {
          type: "LineString" as const,
          coordinates: schematicCoordinates,
        },
        geometryType: "schematic_station_to_station",
        geometryDisclaimer:
          "Polyline connects verified station centroids in corridor order (schematic_station_to_station) for map orientation only; NOT official BMRCL rail track geometry.",
        provenance: buildDatasetProvenance(),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getStationsBoundingBox(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = bboxQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      throw new AppError(
        "Invalid bounding box query parameters.",
        400,
        "VALIDATION_ERROR",
        parsed.error.flatten().fieldErrors
      );
    }

    const stations = await findStationsInBoundingBox(parsed.data);
    res.status(200).json({
      success: true,
      data: {
        stations: stations.map((s) => serializeStation(s)),
        provenance: buildDatasetProvenance(),
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getMetroDataStatus(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const dataset = loadBmrclCorridorDataset();
    const ist = getIstDateContext(new Date());
    const selection = resolveMetroProviderSelection(env.METRO_DATA_MODE);

    const live = new LiveBmrclProvider();
    const scheduled = new PublishedScheduleProvider();
    const historical = new HistoricalObservationProvider();
    const sim = new DeterministicSimulationProvider();

    const [
      liveHealth,
      scheduledHealth,
      historicalHealth,
      simHealth,
      stationCount,
      approvedStationCount,
      zoneCounts,
      arrivalCounts,
      latestImport,
    ] = await Promise.all([
      live.healthCheck(),
      scheduled.healthCheck(),
      historical.healthCheck(),
      sim.healthCheck(),
      MetroStationModel.countDocuments({ reviewState: { $ne: "archived" } }),
      MetroStationModel.countDocuments({
        reviewState: { $in: ["reviewed", "approved"] },
      }),
      PickupZoneModel.aggregate([
        { $group: { _id: "$reviewStatus", count: { $sum: 1 } } },
      ]),
      MetroArrivalRecordModel.aggregate([
        { $group: { _id: "$dataMode", count: { $sum: 1 } } },
      ]),
      MetroSourceImportModel.findOne()
        .sort({ executedAtUtc: -1 })
        .select("-previousSnapshot"),
    ]);

    const zoneCountByStatus: Record<string, number> = {};
    for (const row of zoneCounts) {
      zoneCountByStatus[String(row._id)] = row.count as number;
    }

    const arrivalCountByMode: Record<string, number> = {};
    for (const row of arrivalCounts) {
      arrivalCountByMode[String(row._id)] = row.count as number;
    }

    res.status(200).json({
      success: true,
      data: {
        configuredMode: selection.requestedMode,
        effectiveMode: selection.activeProvider.getCapabilities().dataMode,
        fallbackActive: Boolean(selection.fallbackFromMode),
        fallbackFromMode: selection.fallbackFromMode,
        fallbackReason: selection.fallbackReason,
        serverTimeUtc: new Date().toISOString(),
        serverTimeIst: ist.istIsoDisplay,
        serviceDayTypeIst: ist.serviceDayType,
        providers: [
          { ...live.getCapabilities(), health: liveHealth },
          { ...scheduled.getCapabilities(), health: scheduledHealth },
          { ...historical.getCapabilities(), health: historicalHealth },
          { ...sim.getCapabilities(), health: simHealth },
        ],
        datasetMetadata: {
          sourceId: dataset.sourceMetadata.sourceId,
          publisher: dataset.sourceMetadata.publisher,
          authority: dataset.sourceMetadata.authority,
          license: dataset.sourceMetadata.license,
          feedVersion: dataset.sourceMetadata.feedVersion,
          feedStartDate: dataset.sourceMetadata.feedStartDate,
          feedEndDate: dataset.sourceMetadata.feedEndDate,
          limitations: dataset.sourceMetadata.limitations,
        },
        databaseCounts: {
          stations: stationCount,
          reviewedOrApprovedStations: approvedStationCount,
          pickupZonesByReviewStatus: zoneCountByStatus,
          arrivalRecordsByMode: arrivalCountByMode,
        },
        latestImport,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function getPhase5Contract(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    res.status(200).json({
      success: true,
      data: {
        phaseTarget: "Phase 5 (ML Demand Forecasting)",
        status: "contract_aligned_phase5",
        collectionName: "StationDemandObservations",
        timezoneStandard:
          "UTC storage + Asia/Kolkata (UTC+05:30) 04:00 service-day rollover",
        bucketMinutes: 5,
        targetDefinition: "distinct_new_ride_requests",
        prohibitedFields: [
          "rawUserLocation",
          "exactPassengerCoordinates",
          "pii",
          "fabricatedRealLabels",
        ],
        schemaFields: [
          { field: "stationId", type: "ObjectId", required: true },
          { field: "stationCode", type: "string", required: true },
          { field: "corridorId", type: "string", required: true },
          { field: "direction", type: "all|eastbound_whitefield|westbound_challaghatta", required: true },
          { field: "windowStartUtc", type: "Date", required: true },
          { field: "windowEndUtc", type: "Date", required: true },
          { field: "bucketMinutes", type: "5|15|30", required: true },
          { field: "serviceDateIst", type: "YYYY-MM-DD", required: true },
          { field: "serviceDayType", type: "monday|weekday|sunday|holiday", required: true },
          { field: "localHourIst", type: "integer (0..23)", required: true },
          { field: "localMinuteIst", type: "integer (0..59)", required: true },
          { field: "dayOfWeekIst", type: "integer (0..6)", required: true },
          { field: "dataMode", type: "LIVE|SCHEDULED|ESTIMATED|HISTORICAL|SIMULATED", required: true },
          { field: "targetUnit", type: "distinct_new_ride_requests", required: true },
          { field: "coverageState", type: "complete|missing|delayed|incomplete|unmonitored", required: true },
          { field: "observationStatus", type: "finalized|provisional|revised", required: true },
          { field: "actualRideRequestsCount", type: "integer|null", required: false },
          { field: "availableDriversCount", type: "integer|null", required: false },
          { field: "availableSeatsCount", type: "integer|null", required: false },
          { field: "headwaySeconds", type: "number|null", required: false },
          { field: "scheduledArrivalsCount", type: "integer|null", required: false },
          { field: "disruptionFlag", type: "boolean", required: true },
          { field: "weatherCondition", type: "string|null", required: false },
          { field: "sourceId", type: "string", required: true },
          { field: "sourceDatasetVersion", type: "string", required: true },
          { field: "availableAtUtc", type: "Date", required: true },
          { field: "revision", type: "integer (>=1)", required: true },
          { field: "dedupKey", type: "string (unique)", required: true },
        ],
        syntheticExampleRecord: {
          isSyntheticExample: true,
          note: "Illustrative Phase 5 schema sample only; not real demand telemetry.",
          stationCode: "IDN",
          corridorId: "purple-indiranagar-whitefield",
          direction: "all",
          windowStartUtc: "2026-12-08T03:30:00.000Z",
          windowEndUtc: "2026-12-08T03:35:00.000Z",
          bucketMinutes: 5,
          serviceDateIst: "2026-12-08",
          serviceDayType: "weekday",
          localHourIst: 9,
          localMinuteIst: 0,
          dayOfWeekIst: 2,
          dataMode: "SIMULATED",
          targetUnit: "distinct_new_ride_requests",
          coverageState: "complete",
          observationStatus: "finalized",
          actualRideRequestsCount: null,
          availableDriversCount: null,
          availableSeatsCount: null,
          headwaySeconds: 240,
          scheduledArrivalsCount: 2,
          disruptionFlag: false,
          weatherCondition: null,
          sourceId: "phase5-contract-example",
          sourceDatasetVersion: "20261205",
          availableAtUtc: "2026-12-08T03:35:00.000Z",
          revision: 1,
          dedupKey: "SIMULATED|metropulse-sim|IDN|all|2026-12-08T03:30:00.000Z",
        },
      },
    });
  } catch (err) {
    next(err);
  }
}
