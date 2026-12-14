import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../middleware/errorHandler.js";
import {
  DemandForecastModel,
  type DemandCategory,
  type ForecastDataQualityStatus,
  type IDemandForecast,
} from "../../models/DemandForecast.model.js";
import { ForecastModelRecordModel } from "../../models/ForecastModelRecord.model.js";
import { MetroStationModel, type IMetroStation } from "../../models/MetroStation.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { StationDemandObservationModel } from "../../models/StationDemandObservation.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import {
  PublishedScheduleProvider,
  getIstDateContext,
} from "../../services/metroProviders.js";
import { getActiveDisruptionBlockingSets } from "../disruptions/disruptionPropagation.service.js";
import type { DataMode } from "../../types/provenance.js";

export interface MlReadinessPayload {
  ready: boolean;
  active_mode: "REAL" | "SIMULATED";
  real_model_loaded: boolean;
  simulated_model_loaded: boolean;
  active_model_version: string | null;
  active_algorithm: string | null;
  feature_schema_version: string;
  unavailable_reason: string | null;
}

interface MlHorizonForecast {
  station_code: string;
  horizon_minutes: 5 | 15 | 30;
  target_window_end_utc: string;
  expected_requests: number;
  lower_bound: number;
  upper_bound: number;
  unit: "expected_new_ride_requests";
  demand_category: DemandCategory;
  explanation_drivers: string[];
  interval_available: boolean;
}

interface MlBatchForecastResponse {
  origin_utc: string;
  valid_until_utc: string;
  data_mode: "REAL" | "SIMULATED";
  model_version: string;
  algorithm: string;
  feature_schema_version: string;
  data_quality_status: "complete" | "partial_lags" | "cold_start";
  forecasts: MlHorizonForecast[];
}

export interface SerializedForecastDTO {
  stationCode: string;
  stationName: string;
  corridorOrder: number;
  location: { type: "Point"; coordinates: [number, number] };
  horizonMinutes: 5 | 15 | 30;
  originUtc: string;
  targetWindowEndUtc: string;
  expectedRequests: number | null;
  lowerBound: number | null;
  upperBound: number | null;
  unit: "expected_new_ride_requests";
  demandCategory: DemandCategory;
  dataMode: DataMode;
  dataQualityStatus: ForecastDataQualityStatus;
  freshnessStatus: "fresh" | "stale" | "expired" | "unknown";
  modelVersion: string | null;
  algorithm: string | null;
  datasetId: string | null;
  featureSchemaVersion: string | null;
  sourceRefs: string[];
  explanationDrivers: string[];
  disruptionContext?: {
    disruptionFlagApplied: boolean;
    activeDisruptionCodes: string[];
    limitationNote?: string | null;
  } | null;
  intervalAvailable: boolean;
  computedAtUtc: string | null;
  validUntilUtc: string | null;
  cached: boolean;
}

/** Floor timestamp deterministically to aligned 5-minute UTC boundary. */
export function alignTo5MinuteUtc(date: Date): Date {
  const bucketMs = 5 * 60 * 1000;
  return new Date(Math.floor(date.getTime() / bucketMs) * bucketMs);
}

export function getAllowedMlMode(): "SIMULATED" | "REAL" {
  return env.ML_ALLOWED_DATA_MODE === "real" ? "REAL" : "SIMULATED";
}

export async function pingMlReadiness(): Promise<{
  reachable: boolean;
  readiness: MlReadinessPayload | null;
  error?: string;
}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.FORECAST_REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${env.ML_SERVICE_URL}/ready`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        reachable: false,
        readiness: null,
        error: `ML service readiness returned HTTP ${res.status}`,
      };
    }
    const payload = (await res.json()) as MlReadinessPayload;
    return { reachable: true, readiness: payload };
  } catch (err) {
    return {
      reachable: false,
      readiness: null,
      error: err instanceof Error ? err.message : "ML service unreachable",
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function resolveStationOrThrow(
  stationIdOrCode: string
): Promise<IMetroStation> {
  const trimmed = stationIdOrCode.trim();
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

async function computeStationLags(
  stationCodes: string[],
  originUtc: Date,
  requestedMode: "REAL" | "SIMULATED"
) {
  const sevenDaysMs = 7 * 86_400_000;
  const minWindow = new Date(originUtc.getTime() - sevenDaysMs - 10 * 60_000);
  const allowedModes: DataMode[] =
    requestedMode === "REAL" ? ["LIVE", "HISTORICAL"] : ["SIMULATED"];

  const rows = await StationDemandObservationModel.find({
    stationCode: { $in: stationCodes },
    dataMode: { $in: allowedModes },
    coverageState: "complete",
    observationStatus: { $in: ["finalized", "revised"] },
    windowStartUtc: { $gte: minWindow, $lt: originUtc },
    availableAtUtc: { $lte: originUtc },
    actualRideRequestsCount: { $ne: null },
  })
    .select(
      "stationCode windowStartUtc actualRideRequestsCount revision"
    )
    .sort({ windowStartUtc: 1, revision: 1 })
    .lean();

  const byStation = new Map<string, Map<number, number>>();
  for (const r of rows) {
    let m = byStation.get(r.stationCode);
    if (!m) {
      m = new Map<number, number>();
      byStation.set(r.stationCode, m);
    }
    if (typeof r.actualRideRequestsCount === "number") {
      m.set(new Date(r.windowStartUtc).getTime(), r.actualRideRequestsCount);
    }
  }

  const originMs = originUtc.getTime();
  const fiveMin = 5 * 60_000;

  const lagMap = new Map<
    string,
    {
      lag_req_5m: number | null;
      lag_req_15m: number | null;
      lag_req_30m: number | null;
      lag_req_60m: number | null;
      lag_req_7d: number | null;
      rolling_mean_60m: number | null;
      rolling_max_60m: number | null;
      lag_missing_count: number;
    }
  >();

  for (const code of stationCodes) {
    const slotMap = byStation.get(code) ?? new Map<number, number>();
    const pastVals: number[] = [];
    let missing = 0;
    for (let k = 1; k <= 12; k++) {
      const val = slotMap.get(originMs - k * fiveMin);
      if (val === undefined) missing++;
      else pastVals.push(val);
    }
    lagMap.set(code, {
      lag_req_5m: slotMap.get(originMs - fiveMin) ?? null,
      lag_req_15m: slotMap.get(originMs - 3 * fiveMin) ?? null,
      lag_req_30m: slotMap.get(originMs - 6 * fiveMin) ?? null,
      lag_req_60m: slotMap.get(originMs - 12 * fiveMin) ?? null,
      lag_req_7d: slotMap.get(originMs - sevenDaysMs) ?? null,
      rolling_mean_60m:
        pastVals.length > 0
          ? Number((pastVals.reduce((a, b) => a + b, 0) / pastVals.length).toFixed(3))
          : null,
      rolling_max_60m: pastVals.length > 0 ? Math.max(...pastVals) : null,
      lag_missing_count: missing,
    });
  }

  return lagMap;
}

function serializeForecastDoc(
  doc: Omit<IDemandForecast, keyof mongoose.Document>,
  station: IMetroStation,
  cached: boolean,
  nowUtc: Date,
  forceStale = false
): SerializedForecastDTO {
  const isExpired = forceStale || doc.validUntilUtc.getTime() < nowUtc.getTime();
  return {
    stationCode: station.stationCode,
    stationName: station.canonicalName,
    corridorOrder: station.corridorOrder,
    location: station.location,
    horizonMinutes: doc.horizonMinutes,
    originUtc: doc.originUtc.toISOString(),
    targetWindowEndUtc: doc.targetWindowEndUtc.toISOString(),
    expectedRequests: doc.expectedRequests,
    lowerBound: doc.lowerBound,
    upperBound: doc.upperBound,
    unit: doc.unit,
    demandCategory: doc.demandCategory,
    dataMode: doc.dataMode,
    dataQualityStatus: doc.dataQualityStatus,
    freshnessStatus: isExpired ? "stale" : doc.freshnessStatus,
    modelVersion: doc.modelVersion,
    algorithm: doc.algorithm,
    datasetId: doc.datasetId,
    featureSchemaVersion: doc.featureSchemaVersion,
    sourceRefs: doc.sourceRefs,
    explanationDrivers: doc.explanationDrivers,
    disruptionContext: doc.disruptionContext ?? null,
    intervalAvailable: doc.intervalAvailable,
    computedAtUtc: doc.computedAtUtc.toISOString(),
    validUntilUtc: doc.validUntilUtc.toISOString(),
    cached,
  };
}

function buildUnavailableDTO(
  station: IMetroStation,
  horizon: 5 | 15 | 30,
  originUtc: Date,
  reason: string
): SerializedForecastDTO {
  return {
    stationCode: station.stationCode,
    stationName: station.canonicalName,
    corridorOrder: station.corridorOrder,
    location: station.location,
    horizonMinutes: horizon,
    originUtc: originUtc.toISOString(),
    targetWindowEndUtc: new Date(originUtc.getTime() + horizon * 60_000).toISOString(),
    expectedRequests: null,
    lowerBound: null,
    upperBound: null,
    unit: "expected_new_ride_requests",
    demandCategory: "unknown",
    dataMode: getAllowedMlMode() === "REAL" ? "HISTORICAL" : "SIMULATED",
    dataQualityStatus: "unavailable",
    freshnessStatus: "unknown",
    modelVersion: null,
    algorithm: null,
    datasetId: null,
    featureSchemaVersion: null,
    sourceRefs: [],
    explanationDrivers: [reason],
    disruptionContext: null,
    intervalAvailable: false,
    computedAtUtc: null,
    validUntilUtc: null,
    cached: false,
  };
}

export async function getOrComputeCorridorForecasts(params: {
  corridorId: string;
  horizons: Array<5 | 15 | 30>;
  nowUtc?: Date;
  allowStale?: boolean;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const originUtc = alignTo5MinuteUtc(nowUtc);
  const requestedMode = getAllowedMlMode();
  const storedDataMode: DataMode =
    requestedMode === "REAL" ? "HISTORICAL" : "SIMULATED";

  const stations = await MetroStationModel.find({
    corridorId: params.corridorId,
    reviewState: { $ne: "archived" },
  })
    .sort({ corridorOrder: 1 })
    .exec();

  if (stations.length === 0) {
    throw new AppError("Corridor stations not found.", 404, "CORRIDOR_NOT_FOUND");
  }

  const stationByCode = new Map(stations.map((s) => [s.stationCode, s]));

  // 1. Check fresh cached forecasts in MongoDB
  const freshDocs = await DemandForecastModel.find({
    corridorId: params.corridorId,
    dataMode: storedDataMode,
    horizonMinutes: { $in: params.horizons },
    originUtc,
    validUntilUtc: { $gt: nowUtc },
  })
    .sort({ computedAtUtc: -1 })
    .exec();

  const expectedPairs = stations.length * params.horizons.length;
  const seenPairs = new Set(
    freshDocs.map((d) => `${d.stationCode}:${d.horizonMinutes}`)
  );

  if (seenPairs.size === expectedPairs) {
    const deduped: SerializedForecastDTO[] = [];
    const added = new Set<string>();
    for (const d of freshDocs) {
      const key = `${d.stationCode}:${d.horizonMinutes}`;
      if (added.has(key)) continue;
      added.add(key);
      const st = stationByCode.get(d.stationCode);
      if (st) deduped.push(serializeForecastDoc(d, st, true, nowUtc));
    }
    return {
      status: "available" as const,
      corridorId: params.corridorId,
      dataMode: storedDataMode,
      originUtc: originUtc.toISOString(),
      asOfUtc: nowUtc.toISOString(),
      cached: true,
      staleFallback: false,
      unavailableReason: null,
      forecasts: deduped.sort(
        (a, b) => a.corridorOrder - b.corridorOrder || a.horizonMinutes - b.horizonMinutes
      ),
    };
  }

  // 2. Assemble point-in-time feature vector for all corridor stations and call FastAPI
  const ist = getIstDateContext(originUtc);
  const istMs = originUtc.getTime() + 330 * 60_000;
  const istDate = new Date(istMs);
  const localHourIst = istDate.getUTCHours();
  const localMinuteIst = istDate.getUTCMinutes();
  const dayOfWeekIst = istDate.getUTCDay();

  const zoneCounts = await PickupZoneModel.aggregate([
    {
      $match: {
        stationCode: { $in: stations.map((s) => s.stationCode) },
        reviewStatus: { $nin: ["rejected", "deactivated"] },
      },
    },
    { $group: { _id: "$stationCode", count: { $sum: 1 } } },
  ]);
  const zoneMap = new Map<string, number>(
    zoneCounts.map((z) => [String(z._id), Number(z.count)])
  );

  const schedProvider = new PublishedScheduleProvider();
  const disruptionSets = await getActiveDisruptionBlockingSets({
    dataMode: storedDataMode === "SIMULATED" ? "SIMULATED" : "REAL",
    corridorId: params.corridorId,
    atUtc: originUtc,
  });
  const lagMap = await computeStationLags(
    stations.map((s) => s.stationCode),
    originUtc,
    requestedMode
  );

  const stationInputs = await Promise.all(
    stations.map(async (st) => {
      const [east, west] = await Promise.all([
        schedProvider.getStationArrivals({
          station: st,
          direction: "eastbound_whitefield",
          nowUtc: originUtc,
          horizonMinutes: 15,
        }),
        schedProvider.getStationArrivals({
          station: st,
          direction: "westbound_challaghatta",
          nowUtc: originUtc,
          horizonMinutes: 15,
        }),
      ]);
      const headways = [
        east.publishedHeadwaySeconds,
        west.publishedHeadwaySeconds,
      ].filter((x): x is number => typeof x === "number");
      const avgHeadway =
        headways.length > 0
          ? Math.round(headways.reduce((a, b) => a + b, 0) / headways.length)
          : null;
      const arrivalsCount = east.arrivals.length + west.arrivals.length;
      const lags = lagMap.get(st.stationCode)!;

      return {
        station_code: st.stationCode,
        station_order: st.corridorOrder,
        pickup_zone_count: zoneMap.get(st.stationCode) ?? 0,
        service_day_type: ist.serviceDayType,
        local_hour_ist: localHourIst,
        local_minute_ist: localMinuteIst,
        day_of_week_ist: dayOfWeekIst,
        headway_seconds: avgHeadway,
        scheduled_arrivals_count: arrivalsCount,
        disruption_flag: disruptionSets.disruptionStationCodes.has(st.stationCode),
        ...lags,
      };
    })
  );

  let mlPayload: MlBatchForecastResponse | null = null;
  let failureReason: string | null = null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.FORECAST_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${env.ML_SERVICE_URL}/api/v1/forecast`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Service-Token": env.ML_SERVICE_AUTH_TOKEN,
      },
      body: JSON.stringify({
        requested_mode: requestedMode,
        origin_utc: originUtc.toISOString(),
        horizons_minutes: [5, 15, 30],
        stations: stationInputs,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      failureReason = `ML service returned HTTP ${response.status}: ${errBody.slice(0, 160)}`;
    } else {
      mlPayload = (await response.json()) as MlBatchForecastResponse;
    }
  } catch (err) {
    failureReason =
      err instanceof Error ? `ML inference unavailable: ${err.message}` : "ML service unreachable";
  } finally {
    clearTimeout(timer);
  }

  if (!mlPayload) {
    logger.warn({ reason: failureReason, requestedMode }, "Forecast computation failed safely");

    if (params.allowStale) {
      const staleDocs = await DemandForecastModel.find({
        corridorId: params.corridorId,
        dataMode: storedDataMode,
        horizonMinutes: { $in: params.horizons },
      })
        .sort({ originUtc: -1, computedAtUtc: -1 })
        .limit(expectedPairs)
        .exec();

      if (staleDocs.length > 0) {
        return {
          status: "stale" as const,
          corridorId: params.corridorId,
          dataMode: storedDataMode,
          originUtc: staleDocs[0].originUtc.toISOString(),
          asOfUtc: nowUtc.toISOString(),
          cached: true,
          staleFallback: true,
          unavailableReason: failureReason,
          forecasts: staleDocs
            .map((d) => {
              const st = stationByCode.get(d.stationCode);
              return st ? serializeForecastDoc(d, st, true, nowUtc, true) : null;
            })
            .filter((x): x is SerializedForecastDTO => x !== null),
        };
      }
    }

    const unavailableList: SerializedForecastDTO[] = [];
    for (const st of stations) {
      for (const h of params.horizons) {
        unavailableList.push(
          buildUnavailableDTO(
            st,
            h,
            originUtc,
            failureReason ?? "Demand forecasting model is unavailable."
          )
        );
      }
    }

    return {
      status: "unavailable" as const,
      corridorId: params.corridorId,
      dataMode: storedDataMode,
      originUtc: originUtc.toISOString(),
      asOfUtc: nowUtc.toISOString(),
      cached: false,
      staleFallback: false,
      unavailableReason: failureReason ?? "Demand forecasting model unavailable.",
      forecasts: unavailableList,
    };
  }

  // Persist idempotently in MongoDB (never overwriting distinct model/mode snapshots)
  const validUntil = new Date(
    Math.max(
      new Date(mlPayload.valid_until_utc).getTime(),
      nowUtc.getTime() + env.FORECAST_CACHE_TTL_SECONDS * 1000
    )
  );
  const computedAt = new Date();
  const sourceRefs = [
    mlPayload.data_mode === "SIMULATED" ? "metropulse-sim-v1" : "metropulse-real-obs",
    "vonter-bmrcl-gtfs-odbl",
  ];

  const bulkOps = mlPayload.forecasts
    .map((item) => {
      const st = stationByCode.get(item.station_code);
      if (!st) return null;
      return {
        updateOne: {
          filter: {
            stationId: st._id,
            originUtc,
            horizonMinutes: item.horizon_minutes,
            modelVersion: mlPayload!.model_version,
            dataMode: storedDataMode,
          },
          update: {
            $set: {
              stationCode: st.stationCode,
              corridorId: params.corridorId,
              targetWindowEndUtc: new Date(item.target_window_end_utc),
              expectedRequests: item.expected_requests,
              lowerBound: item.lower_bound,
              upperBound: item.upper_bound,
              unit: item.unit,
              demandCategory: item.demand_category,
              dataQualityStatus: mlPayload!.data_quality_status,
              freshnessStatus: "fresh" as const,
              algorithm: mlPayload!.algorithm,
              datasetId: "bmrcl-corridor-20261205",
              featureSchemaVersion: mlPayload!.feature_schema_version,
              sourceRefs,
              explanationDrivers: item.explanation_drivers,
              disruptionContext: disruptionSets.disruptionStationCodes.has(st.stationCode)
                ? {
                    disruptionFlagApplied: true,
                    activeDisruptionCodes: disruptionSets.codesByStation.get(st.stationCode) ?? [],
                    limitationNote:
                      "Active disruption indicator applied at inference origin; trained artifact uncertainty not recalibrated for real disruption regimes.",
                  }
                : null,
              intervalAvailable: item.interval_available,
              computedAtUtc: computedAt,
              validUntilUtc: validUntil,
              expiresAtUtc: new Date(computedAt.getTime() + 30 * 86_400_000),
            },
          },
          upsert: true,
        },
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  if (bulkOps.length > 0) {
    await DemandForecastModel.bulkWrite(bulkOps, { ordered: false });
  }

  const filtered = mlPayload.forecasts
    .filter((item) => params.horizons.includes(item.horizon_minutes))
    .map((item): SerializedForecastDTO => {
      const st = stationByCode.get(item.station_code)!;
      return {
        stationCode: st.stationCode,
        stationName: st.canonicalName,
        corridorOrder: st.corridorOrder,
        location: st.location,
        horizonMinutes: item.horizon_minutes,
        originUtc: originUtc.toISOString(),
        targetWindowEndUtc: item.target_window_end_utc,
        expectedRequests: item.expected_requests,
        lowerBound: item.lower_bound,
        upperBound: item.upper_bound,
        unit: item.unit,
        demandCategory: item.demand_category,
        dataMode: storedDataMode,
        dataQualityStatus: mlPayload!.data_quality_status,
        freshnessStatus: "fresh",
        modelVersion: mlPayload!.model_version,
        algorithm: mlPayload!.algorithm,
        datasetId: "bmrcl-corridor-20261205",
        featureSchemaVersion: mlPayload!.feature_schema_version,
        sourceRefs,
        explanationDrivers: item.explanation_drivers,
        disruptionContext: disruptionSets.disruptionStationCodes.has(st.stationCode)
          ? {
              disruptionFlagApplied: true,
              activeDisruptionCodes: disruptionSets.codesByStation.get(st.stationCode) ?? [],
              limitationNote:
                "Active disruption indicator applied at inference origin; trained artifact uncertainty not recalibrated for real disruption regimes.",
            }
          : null,
        intervalAvailable: item.interval_available,
        computedAtUtc: computedAt.toISOString(),
        validUntilUtc: validUntil.toISOString(),
        cached: false,
      };
    });

  return {
    status: "available" as const,
    corridorId: params.corridorId,
    dataMode: storedDataMode,
    originUtc: originUtc.toISOString(),
    asOfUtc: nowUtc.toISOString(),
    cached: false,
    staleFallback: false,
    unavailableReason: null,
    forecasts: filtered,
  };
}

export async function getForecastSystemStatus() {
  const allowedMode = getAllowedMlMode();
  const [{ reachable, readiness, error }, realObs, simObs, forecastCount, models] =
    await Promise.all([
      pingMlReadiness(),
      StationDemandObservationModel.countDocuments({
        dataMode: { $in: ["LIVE", "HISTORICAL"] },
      }),
      StationDemandObservationModel.countDocuments({ dataMode: "SIMULATED" }),
      DemandForecastModel.countDocuments(),
      ForecastModelRecordModel.find().sort({ registeredAtUtc: -1 }).limit(10).lean(),
    ]);

  return {
    allowedDataMode: allowedMode,
    realOperationalActive: Boolean(readiness?.real_model_loaded),
    simulatedDemoActive: Boolean(
      allowedMode === "SIMULATED" && readiness?.simulated_model_loaded
    ),
    mlServiceReachable: reachable,
    mlReadiness: readiness,
    mlError: error ?? null,
    observations: {
      realCount: realObs,
      simulatedCount: simObs,
    },
    cachedForecastRecords: forecastCount,
    registeredModelsCount: models.length,
    latestModel: models[0] ?? null,
    phase6ReadinessNote:
      "Phase 6 driver positioning requires verified real observations and live driver availability; supply capacity remains null/unimplemented in Phase 5.",
  };
}

export function readLocalRegistryIndexSafe() {
  const candidate = path.resolve(process.cwd(), "../ml-service/artifacts/registry/index.json");
  const candidateSame = path.resolve(process.cwd(), "ml-service/artifacts/registry/index.json");
  const target = fs.existsSync(candidate)
    ? candidate
    : fs.existsSync(candidateSame)
      ? candidateSame
      : null;
  if (!target) return null;
  try {
    return {
      index: JSON.parse(fs.readFileSync(target, "utf-8")) as {
        activeRealVersion: string | null;
        activeSimulatedVersion: string | null;
        versions: Record<string, Record<string, unknown>>;
      },
      registryDir: path.dirname(target),
    };
  } catch {
    return null;
  }
}

export async function syncLocalMlRegistryToMongo(adminUserId?: string) {
  const found = readLocalRegistryIndexSafe();
  if (!found) {
    return { synced: 0, versions: [] };
  }
  const versions = Object.values(found.index.versions ?? {});
  for (const entry of versions) {
    const versionId = String(entry.modelVersion);
    const manifestFile = path.join(found.registryDir, "versions", versionId, "manifest.json");
    let metricsSummary = (entry.metricsSummary as Record<string, unknown>) ?? {};
    let realEligible = false;
    if (fs.existsSync(manifestFile)) {
      const mJson = JSON.parse(fs.readFileSync(manifestFile, "utf-8")) as Record<string, unknown>;
      metricsSummary = (mJson.metricsSummary as Record<string, unknown>) ?? metricsSummary;
      realEligible = Boolean(mJson.realOperationalEligible);
    }

    await ForecastModelRecordModel.updateOne(
      { modelVersion: versionId },
      {
        $set: {
          algorithm: String(entry.algorithm),
          dataMode: entry.dataMode === "REAL" ? "REAL" : "SIMULATED",
          datasetId: String(entry.datasetId ?? "unknown"),
          featureSchemaVersion: String(entry.featureSchemaVersion ?? "1.0.0"),
          artifactSha256: String(entry.artifactSha256 ?? ""),
          status:
            found.index.activeSimulatedVersion === versionId ||
            found.index.activeRealVersion === versionId
              ? "active"
              : "validated",
          realOperationalEligible: realEligible,
          metricsSummary,
          registeredAtUtc: entry.registeredAtUtc
            ? new Date(String(entry.registeredAtUtc))
            : new Date(),
        },
      },
      { upsert: true }
    );
  }

  if (adminUserId) {
    await recordAuditLog({
      actorUserId: adminUserId,
      actorRole: "admin",
      actionType: "ADMIN_FORECAST_MODELS_SYNCED",
      targetResource: "ForecastModels",
      safeMetadata: { count: versions.length },
      result: "success",
    });
  }

  return {
    synced: versions.length,
    versions: versions.map((v) => String(v.modelVersion)),
  };
}
