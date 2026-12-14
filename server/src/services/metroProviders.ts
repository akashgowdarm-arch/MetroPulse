import crypto from "node:crypto";
import { env } from "../config/env.js";
import { MetroArrivalRecordModel, type CorridorDirection } from "../models/MetroArrivalRecord.model.js";
import type { IMetroStation } from "../models/MetroStation.model.js";
import type { DataMode, ProvenanceEnvelope } from "../types/provenance.js";
import { loadBmrclCorridorDataset, type FrequencyBand } from "./metroDataset.js";

export interface ProviderCapabilities {
  providerId: string;
  dataMode: DataMode;
  configured: boolean;
  supportsExactScheduledTimes: boolean;
  supportsHeadwayBands: boolean;
  supportsEstimatedArrivals: boolean;
  supportsLiveArrivals: boolean;
  supportsServiceNotices: boolean;
}

export interface ArrivalItemDTO {
  arrivalTimeUtc: string | null;
  arrivalTimeIst: string | null;
  minutesUntil: number | null;
  dataMode: DataMode;
  isEstimated: boolean;
  method: string;
  uncertaintyMinutes: number | null;
}

export interface StationArrivalsResult {
  stationCode: string;
  stationName: string;
  direction: CorridorDirection;
  serviceDateIst: string;
  serviceDayType: "monday" | "weekday" | "sunday" | "holiday";
  inServiceHours: boolean;
  serviceStatusNote: string;
  publishedHeadwaySeconds: number | null;
  publishedWindowIst: string | null;
  arrivals: ArrivalItemDTO[];
  provenance: ProvenanceEnvelope;
}

export interface MetroDataProvider {
  getCapabilities(): ProviderCapabilities;
  healthCheck(): Promise<{ ok: boolean; reason?: string }>;
  getStationArrivals(params: {
    station: IMetroStation;
    direction: CorridorDirection;
    nowUtc: Date;
    horizonMinutes: number;
  }): Promise<StationArrivalsResult>;
}

/**
 * Formats UTC Date into Asia/Kolkata components (date YYYY-MM-DD, weekday, seconds since midnight).
 */
export function getIstDateContext(nowUtc: Date): {
  calendarDateIst: string;
  serviceDateIst: string;
  serviceDayType: "monday" | "weekday" | "sunday";
  secondsSinceMidnightIst: number;
  istIsoDisplay: string;
} {
  // Asia/Kolkata is fixed UTC+05:30 with no DST
  const istMs = nowUtc.getTime() + 330 * 60 * 1000;
  const istDate = new Date(istMs);

  const year = istDate.getUTCFullYear();
  const month = String(istDate.getUTCMonth() + 1).padStart(2, "0");
  const day = String(istDate.getUTCDate()).padStart(2, "0");
  const hour = istDate.getUTCHours();
  const minute = istDate.getUTCMinutes();
  const second = istDate.getUTCSeconds();

  const secondsSinceMidnightIst = hour * 3600 + minute * 60 + second;

  // Service-day rollover: 00:00-03:59 IST belongs to previous transit service day
  let serviceRefDate = istDate;
  if (hour < 4) {
    serviceRefDate = new Date(istMs - 86_400_000);
  }
  const sy = serviceRefDate.getUTCFullYear();
  const sm = String(serviceRefDate.getUTCMonth() + 1).padStart(2, "0");
  const sd = String(serviceRefDate.getUTCDate()).padStart(2, "0");
  const serviceDow = serviceRefDate.getUTCDay(); // 0=Sun, 1=Mon, 2..6=Tue..Sat

  const serviceDayType: "monday" | "weekday" | "sunday" =
    serviceDow === 0 ? "sunday" : serviceDow === 1 ? "monday" : "weekday";

  return {
    calendarDateIst: `${year}-${month}-${day}`,
    serviceDateIst: `${sy}-${sm}-${sd}`,
    serviceDayType,
    secondsSinceMidnightIst,
    istIsoDisplay: `${year}-${month}-${day} ${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")} IST`,
  };
}

function parseHmsToSec(hms: string): number {
  const [h, m, s] = hms.split(":").map(Number);
  return h * 3600 + m * 60 + s;
}

function formatSecAsIstTime(sec: number): string {
  const norm = ((sec % 86400) + 86400) % 86400;
  const h = String(Math.floor(norm / 3600)).padStart(2, "0");
  const m = String(Math.floor((norm % 3600) / 60)).padStart(2, "0");
  return `${h}:${m} IST`;
}

function istServiceSecondsToUtcDate(serviceDateIst: string, secFromServiceDayStart: number): Date {
  const [y, m, d] = serviceDateIst.split("-").map(Number);
  const midnightIstUtcMs = Date.UTC(y, m - 1, d, 0, 0, 0) - 330 * 60 * 1000;
  return new Date(midnightIstUtcMs + secFromServiceDayStart * 1000);
}

/**
 * 1. Authorized Live Provider (Disabled unless official BMRCL GTFS-RT API credentials exist)
 */
export class LiveBmrclProvider implements MetroDataProvider {
  getCapabilities(): ProviderCapabilities {
    return {
      providerId: "bmrcl-live-unconfigured",
      dataMode: "LIVE",
      configured: false,
      supportsExactScheduledTimes: false,
      supportsHeadwayBands: false,
      supportsEstimatedArrivals: false,
      supportsLiveArrivals: false,
      supportsServiceNotices: false,
    };
  }

  async healthCheck() {
    return {
      ok: false,
      reason: "No authorized public BMRCL GTFS-RT live arrival API is configured.",
    };
  }

  async getStationArrivals(): Promise<StationArrivalsResult> {
    throw new Error(
      "Live BMRCL provider is not configured; caller must use fallback provider."
    );
  }
}

/**
 * 2. Published Timetable / Headway Provider (ODbL-1.0 bmrcl-gtfs derived from BMRCL timetables)
 */
export class PublishedScheduleProvider implements MetroDataProvider {
  getCapabilities(): ProviderCapabilities {
    return {
      providerId: "vonter-bmrcl-gtfs-odbl",
      dataMode: "SCHEDULED",
      configured: true,
      supportsExactScheduledTimes: false, // BMRCL publishes frequency bands + terminal starts
      supportsHeadwayBands: true,
      supportsEstimatedArrivals: true, // Derived headway estimates marked ESTIMATED
      supportsLiveArrivals: false,
      supportsServiceNotices: false,
    };
  }

  async healthCheck() {
    const dataset = loadBmrclCorridorDataset();
    return {
      ok: dataset.stations.length === 16,
    };
  }

  async getStationArrivals(params: {
    station: IMetroStation;
    direction: CorridorDirection;
    nowUtc: Date;
    horizonMinutes: number;
  }): Promise<StationArrivalsResult> {
    const dataset = loadBmrclCorridorDataset();
    const ist = getIstDateContext(params.nowUtc);
    const bands =
      dataset.scheduleFrequencyBands[`${ist.serviceDayType}:${params.direction}`] ??
      [];

    // Shift origin-departure frequency band by station travel offset along Purple Line
    const offsetSec =
      params.direction === "eastbound_whitefield"
        ? params.station.eastboundOffsetSecondsFromIdn
        : params.station.westboundOffsetSecondsFromWhtm;

    const nowServiceSec =
      ist.secondsSinceMidnightIst < 4 * 3600
        ? ist.secondsSinceMidnightIst + 86400
        : ist.secondsSinceMidnightIst;

    const matchingBand: FrequencyBand | undefined = bands.find((b) => {
      const start = parseHmsToSec(b.startTimeLocal) + offsetSec;
      const end = parseHmsToSec(b.endTimeLocal) + offsetSec;
      return nowServiceSec >= start && nowServiceSec <= end;
    });

    const isFeedValid =
      ist.serviceDateIst.replace(/-/g, "") >= dataset.sourceMetadata.feedStartDate &&
      ist.serviceDateIst.replace(/-/g, "") <= dataset.sourceMetadata.feedEndDate;

    const arrivals: ArrivalItemDTO[] = [];
    if (matchingBand) {
      const bandStart = parseHmsToSec(matchingBand.startTimeLocal) + offsetSec;
      const bandEnd = parseHmsToSec(matchingBand.endTimeLocal) + offsetSec;
      const headway = matchingBand.headwaySeconds;
      const horizonEnd = nowServiceSec + params.horizonMinutes * 60;

      // Step deterministically from bandStart in headway increments (estimated from headway band)
      const kFirst = Math.max(0, Math.ceil((nowServiceSec - bandStart) / headway));
      for (let k = kFirst; k < kFirst + 6; k++) {
        const estSec = bandStart + k * headway;
        if (estSec > bandEnd || estSec > horizonEnd) break;
        const estUtc = istServiceSecondsToUtcDate(ist.serviceDateIst, estSec);
        arrivals.push({
          arrivalTimeUtc: estUtc.toISOString(),
          arrivalTimeIst: formatSecAsIstTime(estSec),
          minutesUntil: Math.max(0, Math.round((estSec - nowServiceSec) / 60)),
          // Derived arrival timestamps from frequency bands are ESTIMATED, not live or exact published station stops
          dataMode: "ESTIMATED",
          isEstimated: true,
          method: "headway_band_interpolation",
          uncertaintyMinutes: 2,
        });
      }
    }

    const inServiceHours = Boolean(matchingBand);
    const serviceStatusNote = inServiceHours
      ? `Published ${ist.serviceDayType} headway ~${Math.round(
          matchingBand!.headwaySeconds / 60
        )} min. Intermediate arrival times are headway-derived estimates (~±2 min), not live train telemetry.`
      : `Outside published Purple Line service hours for ${ist.serviceDayType} (${ist.istIsoDisplay}).`;

    const provenance: ProvenanceEnvelope = {
      dataMode: "SCHEDULED",
      sourceType: "community_derived_odbl",
      authority: dataset.sourceMetadata.authority,
      providerId: "vonter-bmrcl-gtfs-odbl",
      datasetVersion: dataset.sourceMetadata.feedVersion,
      sourceReference: dataset.sourceMetadata.url,
      observationTimestampUtc: null,
      ingestionTimestampUtc: params.nowUtc.toISOString(),
      effectiveServicePeriod: `${dataset.sourceMetadata.feedStartDate}-${dataset.sourceMetadata.feedEndDate}`,
      freshnessStatus: isFeedValid ? "fresh" : "expired",
      expiresAtUtc: new Date(params.nowUtc.getTime() + 86_400_000).toISOString(),
      qualityFlags: [
        "published_frequency_bands",
        ...(arrivals.length > 0 ? ["intermediate_arrivals_estimated"] : []),
        ...(!isFeedValid ? ["schedule_outside_feed_validity"] : []),
      ],
      availabilityStatus: "available",
    };

    return {
      stationCode: params.station.stationCode,
      stationName: params.station.canonicalName,
      direction: params.direction,
      serviceDateIst: ist.serviceDateIst,
      serviceDayType: ist.serviceDayType,
      inServiceHours,
      serviceStatusNote,
      publishedHeadwaySeconds: matchingBand?.headwaySeconds ?? null,
      publishedWindowIst: matchingBand
        ? `${matchingBand.startTimeLocal.slice(0, 5)}–${matchingBand.endTimeLocal.slice(0, 5)} IST`
        : null,
      arrivals,
      provenance,
    };
  }
}

/**
 * 3. Historical Observation Provider (reads persisted historical MetroArrivalRecords only)
 */
export class HistoricalObservationProvider implements MetroDataProvider {
  getCapabilities(): ProviderCapabilities {
    return {
      providerId: "metropulse-historical-store",
      dataMode: "HISTORICAL",
      configured: true,
      supportsExactScheduledTimes: false,
      supportsHeadwayBands: false,
      supportsEstimatedArrivals: false,
      supportsLiveArrivals: false,
      supportsServiceNotices: false,
    };
  }

  async healthCheck() {
    const count = await MetroArrivalRecordModel.countDocuments({
      dataMode: "HISTORICAL",
    });
    return {
      ok: count > 0,
      reason:
        count > 0
          ? undefined
          : "No historical arrival observations ingested yet.",
    };
  }

  async getStationArrivals(params: {
    station: IMetroStation;
    direction: CorridorDirection;
    nowUtc: Date;
  }): Promise<StationArrivalsResult> {
    const ist = getIstDateContext(params.nowUtc);
    const records = await MetroArrivalRecordModel.find({
      stationCode: params.station.stationCode,
      direction: params.direction,
      dataMode: "HISTORICAL",
    })
      .sort({ observedTimeUtc: -1 })
      .limit(5);

    const hasData = records.length > 0;
    return {
      stationCode: params.station.stationCode,
      stationName: params.station.canonicalName,
      direction: params.direction,
      serviceDateIst: ist.serviceDateIst,
      serviceDayType: ist.serviceDayType,
      inServiceHours: hasData,
      serviceStatusNote: hasData
        ? "Historical arrival observations only; not current train positions."
        : "No historical arrival observations exist for this station.",
      publishedHeadwaySeconds: hasData ? records[0].headwaySeconds : null,
      publishedWindowIst: null,
      arrivals: records.map((r) => ({
        arrivalTimeUtc: r.observedTimeUtc?.toISOString() ?? null,
        arrivalTimeIst: r.observedTimeUtc
          ? getIstDateContext(r.observedTimeUtc).istIsoDisplay
          : null,
        minutesUntil: null,
        dataMode: "HISTORICAL",
        isEstimated: false,
        method: "historical_observation_record",
        uncertaintyMinutes: null,
      })),
      provenance: {
        dataMode: "HISTORICAL",
        sourceType: "internal_derived",
        authority: "MetroPulse Historical Archive",
        providerId: "metropulse-historical-store",
        datasetVersion: "historical-v1",
        sourceReference: "MongoDB MetroArrivalRecords (HISTORICAL)",
        observationTimestampUtc:
          records[0]?.observedTimeUtc?.toISOString() ?? null,
        ingestionTimestampUtc: params.nowUtc.toISOString(),
        effectiveServicePeriod: null,
        freshnessStatus: hasData ? "stale" : "unknown",
        expiresAtUtc: null,
        qualityFlags: ["historical_not_current"],
        availabilityStatus: hasData ? "available" : "unavailable",
      },
    };
  }
}

/**
 * 4. Deterministic Simulation Provider (Clearly labelled SIMULATED for dev/test/demo)
 */
export class DeterministicSimulationProvider implements MetroDataProvider {
  getCapabilities(): ProviderCapabilities {
    return {
      providerId: "metropulse-deterministic-sim",
      dataMode: "SIMULATED",
      configured: true,
      supportsExactScheduledTimes: false,
      supportsHeadwayBands: true,
      supportsEstimatedArrivals: true,
      supportsLiveArrivals: false,
      supportsServiceNotices: false,
    };
  }

  async healthCheck() {
    return { ok: true };
  }

  async getStationArrivals(params: {
    station: IMetroStation;
    direction: CorridorDirection;
    nowUtc: Date;
    horizonMinutes: number;
  }): Promise<StationArrivalsResult> {
    const ist = getIstDateContext(params.nowUtc);
    const hourIst = Math.floor(ist.secondsSinceMidnightIst / 3600);
    const inHours = hourIst >= 5 && hourIst < 23;
    // Deterministic seeded headway: 360s peak (8-11, 17-20 IST), 600s off-peak
    const isPeak = (hourIst >= 8 && hourIst <= 11) || (hourIst >= 17 && hourIst <= 20);
    const simHeadway = isPeak ? 360 : 600;

    // Deterministic station phase offset via SHA-256 of stationCode+direction
    const hashByte = crypto
      .createHash("sha256")
      .update(`${params.station.stationCode}:${params.direction}`)
      .digest()[0];
    const phaseOffset = (hashByte % 5) * 60;

    const arrivals: ArrivalItemDTO[] = [];
    if (inHours) {
      const nowSec = ist.secondsSinceMidnightIst;
      const firstAfter =
        Math.ceil((nowSec - phaseOffset) / simHeadway) * simHeadway + phaseOffset;
      for (let i = 0; i < 4; i++) {
        const arrSec = firstAfter + i * simHeadway;
        const mins = Math.round((arrSec - nowSec) / 60);
        if (mins > params.horizonMinutes) break;
        const utcDate = istServiceSecondsToUtcDate(ist.serviceDateIst, arrSec);
        arrivals.push({
          arrivalTimeUtc: utcDate.toISOString(),
          arrivalTimeIst: formatSecAsIstTime(arrSec),
          minutesUntil: Math.max(0, mins),
          dataMode: "SIMULATED",
          isEstimated: true,
          method: "deterministic_clock_simulation",
          uncertaintyMinutes: null,
        });
      }
    }

    return {
      stationCode: params.station.stationCode,
      stationName: params.station.canonicalName,
      direction: params.direction,
      serviceDateIst: ist.serviceDateIst,
      serviceDayType: ist.serviceDayType,
      inServiceHours: inHours,
      serviceStatusNote: inHours
        ? "SIMULATED deterministic train intervals for development/testing — NOT real BMRCL train telemetry."
        : "Outside simulated service window (05:00–23:00 IST).",
      publishedHeadwaySeconds: inHours ? simHeadway : null,
      publishedWindowIst: inHours ? "05:00–23:00 IST (Simulated)" : null,
      arrivals,
      provenance: {
        dataMode: "SIMULATED",
        sourceType: "synthetic_simulation",
        authority: "MetroPulse Deterministic Simulator",
        providerId: "metropulse-deterministic-sim",
        datasetVersion: "sim-v1",
        sourceReference: "Deterministic clock-controlled simulator",
        observationTimestampUtc: params.nowUtc.toISOString(),
        ingestionTimestampUtc: params.nowUtc.toISOString(),
        effectiveServicePeriod: "simulation",
        freshnessStatus: "fresh",
        expiresAtUtc: new Date(params.nowUtc.getTime() + 300_000).toISOString(),
        qualityFlags: ["synthetic_simulation", "not_real_bmrcl_telemetry"],
        availabilityStatus: "available",
      },
    };
  }
}

export function resolveMetroProviderSelection(
  requestedMode: string = env.METRO_DATA_MODE
): {
  requestedMode: DataMode;
  activeProvider: MetroDataProvider;
  fallbackFromMode: DataMode | null;
  fallbackReason: string | null;
} {
  const normalized = requestedMode.toUpperCase() as DataMode;
  const scheduled = new PublishedScheduleProvider();
  const historical = new HistoricalObservationProvider();
  const simulation = new DeterministicSimulationProvider();

  if (normalized === "LIVE") {
    // Live provider is unconfigured -> transparent fallback to SCHEDULED (never silent simulation)
    return {
      requestedMode: "LIVE",
      activeProvider: scheduled,
      fallbackFromMode: "LIVE",
      fallbackReason:
        "No authorized public BMRCL GTFS-RT live arrival API is configured; fell back to published schedule provider.",
    };
  }
  if (normalized === "SCHEDULED") {
    return {
      requestedMode: "SCHEDULED",
      activeProvider: scheduled,
      fallbackFromMode: null,
      fallbackReason: null,
    };
  }
  if (normalized === "HISTORICAL") {
    return {
      requestedMode: "HISTORICAL",
      activeProvider: historical,
      fallbackFromMode: null,
      fallbackReason: null,
    };
  }
  return {
    requestedMode: "SIMULATED",
    activeProvider: simulation,
    fallbackFromMode: null,
    fallbackReason: null,
  };
}
