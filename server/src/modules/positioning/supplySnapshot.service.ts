import { DriverAvailabilityModel, type PositioningDataMode } from "../../models/DriverAvailability.model.js";
import { DriverCurrentLocationModel } from "../../models/DriverCurrentLocation.model.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { PickupZoneModel } from "../../models/PickupZone.model.js";
import { RideModel } from "../../models/Ride.model.js";
import { PositioningCommitmentModel } from "../../models/PositioningCommitment.model.js";
import type { IPositioningPolicyVersion } from "../../models/PositioningPolicyVersion.model.js";
import {
  StationSupplySnapshotModel,
  type SupplyCoverageStatus,
} from "../../models/StationSupplySnapshot.model.js";
import { UserModel } from "../../models/User.model.js";
import { VehicleModel } from "../../models/Vehicle.model.js";
import { haversineDistanceMeters } from "../../services/geospatial.service.js";
import {
  alignTo5MinuteUtc,
  getOrComputeCorridorForecasts,
  type SerializedForecastDTO,
} from "../forecast/forecast.service.js";
import { expireStaleDriverStates } from "./availability.service.js";
import {
  evaluateRealOperationalGate,
  getOrCreateActivePositioningPolicy,
} from "./policy.service.js";

export type PositioningHorizon = 5 | 15 | 30;

export interface StationSupplyDTO {
  stationId: string;
  stationCode: string;
  stationName: string;
  corridorOrder: number;
  location: {
    type: "Point";
    coordinates: [number, number];
  };
  horizonMinutes: PositioningHorizon;
  windowStartUtc: string;
  asOfUtc: string;
  dataMode: PositioningDataMode;
  presentVehicles: number;
  presentSeats: number;
  incomingCommittedVehicles: number;
  incomingCommittedSeats: number;
  excludedStaleCount: number;
  excludedUnverifiedCount: number;
  excludedUncertainLocationCount: number;
  coverageStatus: SupplyCoverageStatus;
  coverageNote: string;
  comparableDemandRequests: number | null;
  demandPredictionInterval: { low80: number | null; high80: number | null } | null;
  demandCategory: string;
  demandProvenance: string;
  assumedRequestsServedPerVehicle: number | null;
  estimatedRequestServingCapacity: number | null;
  demandGapRequests: number | null;
  unit: string;
  zoneSummary: {
    totalZones: number;
    fieldVerifiedActiveZones: number;
    activeCommitmentsByZone: Record<string, number>;
  };
}

export interface CorridorSupplyResponse {
  corridorId: string;
  horizonMinutes: PositioningHorizon;
  dataMode: PositioningDataMode;
  realOperationalEnabled: boolean;
  windowStartUtc: string;
  asOfUtc: string;
  forecastStatus: "ok" | "unavailable";
  forecastUnavailableReason: string | null;
  stations: StationSupplyDTO[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function scaleServiceRateToHorizon(
  ratePer15m: number | null,
  horizonMinutes: PositioningHorizon
): number | null {
  if (ratePer15m === null || !Number.isFinite(ratePer15m)) return null;
  return round2(ratePer15m * (horizonMinutes / 15));
}

export async function computeCorridorSupplySnapshots(params: {
  corridorId?: string;
  horizonMinutes?: PositioningHorizon;
  nowUtc?: Date;
  persistSnapshots?: boolean;
}): Promise<CorridorSupplyResponse> {
  const corridorId = params.corridorId || "purple-indiranagar-whitefield";
  const horizonMinutes: PositioningHorizon = params.horizonMinutes ?? 15;
  const nowUtc = params.nowUtc ?? new Date();
  const windowStartUtc = alignTo5MinuteUtc(nowUtc);

  await expireStaleDriverStates(nowUtc);
  const policy: IPositioningPolicyVersion = await getOrCreateActivePositioningPolicy();
  const gate = await evaluateRealOperationalGate(policy);
  const dataMode = gate.effectiveMode;

  const [stations, zones, availDocs, locDocs, activeCommitments, activeRides, forecastBundle] =
    await Promise.all([
      MetroStationModel.find({
        corridorId,
        operationalStatus: { $in: ["operational", "partial"] },
      })
        .sort({ corridorOrder: 1 })
        .lean(),
      PickupZoneModel.find({
        reviewStatus: { $ne: "rejected" },
      }).lean(),
      DriverAvailabilityModel.find({ dataMode }).lean(),
      DriverCurrentLocationModel.find({ dataMode }).lean(),
      PositioningCommitmentModel.find({
        dataMode,
        active: true,
        status: "active",
        expiresAtUtc: { $gt: nowUtc },
      }).lean(),
      RideModel.find({ dataMode, active: true }).select("driverProfileId vehicleId").lean(),
      getOrComputeCorridorForecasts({
        corridorId,
        horizons: [horizonMinutes],
        nowUtc,
        allowStale: true,
      }),
    ]);

  // Verify user/profile/vehicle eligibility in bulk so revoked records never enter supply.
  const driverProfileIds = availDocs.map((a) => a.driverProfileId);
  const userIds = availDocs.map((a) => a.userId);
  const vehicleIds = availDocs
    .map((a) => a.activeVehicleId)
    .filter((id): id is NonNullable<typeof id> => Boolean(id));

  const [profiles, users, vehicles] = await Promise.all([
    driverProfileIds.length > 0
      ? DriverProfileModel.find({ _id: { $in: driverProfileIds } })
          .select("_id verificationStatus restrictions")
          .lean()
      : [],
    userIds.length > 0
      ? UserModel.find({ _id: { $in: userIds } }).select("_id status role").lean()
      : [],
    vehicleIds.length > 0
      ? VehicleModel.find({ _id: { $in: vehicleIds } })
          .select("_id verificationStatus operationalStatus seatingCapacity")
          .lean()
      : [],
  ]);

  const profileMap = new Map(profiles.map((p) => [String(p._id), p]));
  const userMap = new Map(users.map((u) => [String(u._id), u]));
  const vehicleMap = new Map(vehicles.map((v) => [String(v._id), v]));
  const locMap = new Map(locDocs.map((l) => [String(l.driverProfileId), l]));
  const busyRideDriverIds = new Set(activeRides.map((r) => String(r.driverProfileId)));
  const busyRideVehicleIds = new Set(activeRides.map((r) => String(r.vehicleId)));

  let excludedStaleCount = 0;
  let excludedUnverifiedCount = 0;
  let excludedUncertainLocationCount = 0;

  const presentVehiclesByStation = new Map<string, number>();
  const presentSeatsByStation = new Map<string, number>();

  for (const av of availDocs) {
    if (av.status !== "available") continue;
    if (
      busyRideDriverIds.has(String(av.driverProfileId)) ||
      (av.activeVehicleId && busyRideVehicleIds.has(String(av.activeVehicleId)))
    ) {
      continue;
    }
    if (!av.expiresAtUtc || av.expiresAtUtc.getTime() <= nowUtc.getTime()) {
      excludedStaleCount += 1;
      continue;
    }

    const profile = profileMap.get(String(av.driverProfileId));
    const user = userMap.get(String(av.userId));
    const vehicle = av.activeVehicleId ? vehicleMap.get(String(av.activeVehicleId)) : undefined;

    if (
      !profile ||
      profile.verificationStatus !== "approved" ||
      (profile.restrictions?.length ?? 0) > 0 ||
      !user ||
      user.role !== "driver" ||
      user.status !== "active" ||
      !vehicle ||
      vehicle.verificationStatus !== "approved" ||
      vehicle.operationalStatus !== "active"
    ) {
      excludedUnverifiedCount += 1;
      continue;
    }

    const loc = locMap.get(String(av.driverProfileId));
    if (!loc || loc.expiresAtUtc.getTime() <= nowUtc.getTime()) {
      excludedStaleCount += 1;
      continue;
    }
    if (loc.isUncertain) {
      excludedUncertainLocationCount += 1;
      continue;
    }

    // Assign each present vehicle to AT MOST ONE nearest corridor station within capture radius.
    let bestStationCode: string | null = null;
    let bestDist = Infinity;
    const [dLng, dLat] = loc.location.coordinates;
    for (const st of stations) {
      const [sLng, sLat] = st.location.coordinates;
      const dist = haversineDistanceMeters(dLat, dLng, sLat, sLng);
      if (dist <= policy.stationCaptureRadiusMeters && dist < bestDist) {
        bestDist = dist;
        bestStationCode = st.stationCode;
      }
    }

    if (bestStationCode) {
      const seats = Math.max(0, Math.min(av.declaredAvailableSeats, vehicle.seatingCapacity));
      presentVehiclesByStation.set(
        bestStationCode,
        (presentVehiclesByStation.get(bestStationCode) ?? 0) + 1
      );
      presentSeatsByStation.set(
        bestStationCode,
        (presentSeatsByStation.get(bestStationCode) ?? 0) + seats
      );
    }
  }

  // Incoming commitments map (by station and by zone)
  const incomingVehiclesByStation = new Map<string, number>();
  const incomingSeatsByStation = new Map<string, number>();
  const activeCommitmentsByZoneByStation = new Map<string, Record<string, number>>();

  for (const comm of activeCommitments) {
    incomingVehiclesByStation.set(
      comm.stationCode,
      (incomingVehiclesByStation.get(comm.stationCode) ?? 0) + 1
    );
    incomingSeatsByStation.set(
      comm.stationCode,
      (incomingSeatsByStation.get(comm.stationCode) ?? 0) + comm.allocatedSeats
    );
    const zoneRec = activeCommitmentsByZoneByStation.get(comm.stationCode) ?? {};
    zoneRec[comm.zoneCode] = (zoneRec[comm.zoneCode] ?? 0) + 1;
    activeCommitmentsByZoneByStation.set(comm.stationCode, zoneRec);
  }

  // Match forecasts cleanly per station, enforcing dataMode separation.
  const forecastMap = new Map<string, SerializedForecastDTO>();
  const forecastsUsable =
    (forecastBundle.status === "available" || forecastBundle.status === "stale") &&
    forecastBundle.dataMode === dataMode;
  if (forecastsUsable) {
    for (const fc of forecastBundle.forecasts) {
      if (fc.horizonMinutes === horizonMinutes) {
        forecastMap.set(fc.stationCode, fc);
      }
    }
  }

  const zonesByStation = new Map<string, typeof zones>();
  for (const z of zones) {
    const list = zonesByStation.get(z.stationCode) ?? [];
    list.push(z);
    zonesByStation.set(z.stationCode, list);
  }

  const canConvertServiceRate =
    dataMode === "SIMULATED"
      ? policy.assumedRequestsServedPerVehicle15m !== null
      : policy.validatedForRealOperations &&
        policy.assumedRequestsServedPerVehicle15m !== null;
  const scaledRate = canConvertServiceRate
    ? scaleServiceRateToHorizon(
        policy.assumedRequestsServedPerVehicle15m,
        horizonMinutes
      )
    : null;

  const bulkOps: Array<Record<string, unknown>> = [];
  const stationDTOs: StationSupplyDTO[] = [];

  for (const st of stations) {
    const presentVehicles = presentVehiclesByStation.get(st.stationCode) ?? 0;
    const presentSeats = presentSeatsByStation.get(st.stationCode) ?? 0;
    const incomingCommittedVehicles = incomingVehiclesByStation.get(st.stationCode) ?? 0;
    const incomingCommittedSeats = incomingSeatsByStation.get(st.stationCode) ?? 0;

    const stZones = zonesByStation.get(st.stationCode) ?? [];
    const fieldVerifiedActiveZones = stZones.filter(
      (z) =>
        z.reviewStatus === "field_verified" &&
        z.operationalStatus === "active" &&
        typeof z.capacity === "number" &&
        z.capacity >= 1 &&
        Boolean(z.parkingPermissions)
    ).length;

    const fc = forecastMap.get(st.stationCode);
    const comparableDemandRequests =
      fc && fc.expectedRequests !== null ? round2(fc.expectedRequests) : null;
    const estimatedRequestServingCapacity =
      scaledRate !== null
        ? round2((presentVehicles + incomingCommittedVehicles) * scaledRate)
        : null;
    const demandGapRequests =
      comparableDemandRequests !== null && estimatedRequestServingCapacity !== null
        ? round2(comparableDemandRequests - estimatedRequestServingCapacity)
        : null;

    let coverageStatus: SupplyCoverageStatus = "observed_population";
    let coverageNote =
      "Simulated corridor driver pool snapshot within active simulation partition (not real-world street supply).";
    if (dataMode === "REAL") {
      if (!gate.realOperationalEnabled) {
        coverageStatus = "unknown";
        coverageNote =
          "Real operational positioning is disabled; absent telemetry cannot be treated as zero city-wide vehicles.";
      } else if (presentVehicles + incomingCommittedVehicles === 0) {
        coverageStatus = "unknown";
        coverageNote =
          "No verified telemetry observed at this station window; external unmonitored street supply is unknown.";
      } else {
        coverageStatus = "partial";
        coverageNote =
          "Counts only verified MetroPulse-active drivers with fresh consent-backed telemetry.";
      }
    }

    const dto: StationSupplyDTO = {
      stationId: String(st._id),
      stationCode: st.stationCode,
      stationName: st.canonicalName,
      corridorOrder: st.corridorOrder,
      location: {
        type: "Point",
        coordinates: [st.location.coordinates[0], st.location.coordinates[1]],
      },
      horizonMinutes,
      windowStartUtc: windowStartUtc.toISOString(),
      asOfUtc: nowUtc.toISOString(),
      dataMode,
      presentVehicles,
      presentSeats,
      incomingCommittedVehicles,
      incomingCommittedSeats,
      excludedStaleCount,
      excludedUnverifiedCount,
      excludedUncertainLocationCount,
      coverageStatus,
      coverageNote,
      comparableDemandRequests,
      demandPredictionInterval:
        fc && fc.intervalAvailable
          ? { low80: fc.lowerBound ?? null, high80: fc.upperBound ?? null }
          : null,
      demandCategory: fc?.demandCategory ?? "unavailable",
      demandProvenance: forecastsUsable ? fc?.dataMode ?? dataMode : "UNAVAILABLE",
      assumedRequestsServedPerVehicle: scaledRate,
      estimatedRequestServingCapacity,
      demandGapRequests,
      unit: "requests_vs_estimated_service_capacity",
      zoneSummary: {
        totalZones: stZones.length,
        fieldVerifiedActiveZones,
        activeCommitmentsByZone: activeCommitmentsByZoneByStation.get(st.stationCode) ?? {},
      },
    };
    stationDTOs.push(dto);

    if (params.persistSnapshots !== false) {
      bulkOps.push({
        updateOne: {
          filter: {
            stationCode: st.stationCode,
            horizonMinutes,
            windowStartUtc,
            dataMode,
          },
          update: {
            $set: {
              stationId: st._id,
              stationCode: st.stationCode,
              horizonMinutes,
              windowStartUtc,
              asOfUtc: nowUtc,
              dataMode,
              presentVehicles,
              presentSeats,
              incomingCommittedVehicles,
              incomingCommittedSeats,
              excludedStaleCount,
              excludedUnverifiedCount,
              excludedUncertainLocationCount,
              coverageStatus,
              coverageNote,
              comparableDemandRequests,
              demandPredictionInterval:
                fc && fc.intervalAvailable
                  ? { low80: fc.lowerBound ?? null, high80: fc.upperBound ?? null }
                  : null,
              demandProvenance: dto.demandProvenance,
              estimatedRequestServingCapacity,
              demandGapRequests,
              unit: "requests_vs_estimated_service_capacity",
              computedAtUtc: nowUtc,
            },
          },
          upsert: true,
        },
      });
    }
  }

  if (bulkOps.length > 0) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await StationSupplySnapshotModel.bulkWrite(bulkOps as any[], { ordered: false });
  }

  return {
    corridorId,
    horizonMinutes,
    dataMode,
    realOperationalEnabled: gate.realOperationalEnabled,
    windowStartUtc: windowStartUtc.toISOString(),
    asOfUtc: nowUtc.toISOString(),
    forecastStatus: forecastsUsable ? "ok" : "unavailable",
    forecastUnavailableReason: forecastsUsable
      ? null
      : forecastBundle.unavailableReason ??
        (forecastBundle.dataMode !== dataMode
          ? `Forecast partition '${forecastBundle.dataMode}' cannot mix with '${dataMode}' mode.`
          : "Demand forecasts temporarily unavailable."),
    stations: stationDTOs,
  };
}
