import mongoose from "mongoose";
import { DriverAvailabilityModel } from "../../models/DriverAvailability.model.js";
import { DriverCurrentLocationModel } from "../../models/DriverCurrentLocation.model.js";
import { DriverOfferModel } from "../../models/DriverOffer.model.js";
import { MetroStationModel } from "../../models/MetroStation.model.js";
import { PositioningCommitmentModel } from "../../models/PositioningCommitment.model.js";
import { RideModel } from "../../models/Ride.model.js";
import type { IRideRequest } from "../../models/RideRequest.model.js";
import { haversineDistanceMeters } from "../../services/geospatial.service.js";
import { evaluateDriverEligibility } from "../positioning/eligibility.service.js";

export interface CandidateDriverOption {
  driverProfileId: mongoose.Types.ObjectId;
  driverUserId: mongoose.Types.ObjectId;
  vehicleId: mongoose.Types.ObjectId;
  driverDisplayName: string;
  vehicleCategory: string;
  vehicleRegistrationDisplay: string;
  vehicleSeatingCapacity: number;
  operatorId: mongoose.Types.ObjectId | null;
  straightLineDistanceMeters: number;
  score: number;
  scoreBreakdown: {
    proximityComponent: number;
    seatFitComponent: number;
    commitmentAlignmentComponent: number;
  };
  reasonCodes: string[];
}

export interface DriverSelectionResult {
  selected: CandidateDriverOption | null;
  evaluatedCount: number;
  rejectionSummary: string[];
}

export async function selectBestEligibleDriver(params: {
  request: Pick<
    IRideRequest,
    | "dataMode"
    | "pickupStationCode"
    | "pickupZoneCode"
    | "pickupZoneId"
    | "requiredSeats"
    | "vehicleCategory"
    | "rejectedDriverProfileIds"
  >;
  zoneCoordinates: [number, number];
  maxDeadheadMeters?: number;
  autoOnly?: boolean;
  nowUtc?: Date;
}): Promise<DriverSelectionResult> {
  const nowUtc = params.nowUtc ?? new Date();
  const maxDeadhead = params.maxDeadheadMeters ?? 6000;
  const rejectionReasons = new Set<string>();

  const [activeRides, activeOffers] = await Promise.all([
    RideModel.find({ active: true }).select("driverProfileId vehicleId").lean(),
    DriverOfferModel.find({
      active: true,
      expiresAtUtc: { $gt: nowUtc },
    })
      .select("driverProfileId")
      .lean(),
  ]);

  const excludedDriverIds = new Set<string>([
    ...params.request.rejectedDriverProfileIds.map(String),
    ...activeRides.map((r) => String(r.driverProfileId)),
    ...activeOffers.map((o) => String(o.driverProfileId)),
  ]);
  const busyVehicleIds = new Set<string>(activeRides.map((r) => String(r.vehicleId)));

  const availabilities = await DriverAvailabilityModel.find({
    dataMode: params.request.dataMode,
    status: { $in: ["available", "repositioning"] },
    expiresAtUtc: { $gt: nowUtc },
    declaredAvailableSeats: { $gte: params.request.requiredSeats },
    activeVehicleId: { $type: "objectId" },
  })
    .limit(30)
    .lean();

  if (availabilities.length === 0) {
    return {
      selected: null,
      evaluatedCount: 0,
      rejectionSummary: ["no_online_eligible_drivers"],
    };
  }

  const ranked: CandidateDriverOption[] = [];
  let evaluatedCount = 0;

  for (const avail of availabilities) {
    if (excludedDriverIds.has(String(avail.driverProfileId))) {
      rejectionReasons.add("driver_busy_or_prior_decline");
      continue;
    }
    if (avail.activeVehicleId && busyVehicleIds.has(String(avail.activeVehicleId))) {
      rejectionReasons.add("vehicle_busy_on_active_ride");
      continue;
    }

    evaluatedCount += 1;
    const elig = await evaluateDriverEligibility(avail.userId, params.request.dataMode);
    if (!elig.eligible || !elig.user || !elig.driverProfile || !elig.activeVehicle) {
      rejectionReasons.add("driver_or_vehicle_ineligible");
      continue;
    }

    const vehicle = elig.activeVehicle;
    if (params.autoOnly && !["auto_rickshaw", "electric_auto"].includes(vehicle.vehicleCategory)) {
      rejectionReasons.add("not_an_auto_rickshaw");
      continue;
    }
    if (
      Math.min(avail.declaredAvailableSeats, vehicle.seatingCapacity) <
      params.request.requiredSeats
    ) {
      rejectionReasons.add("insufficient_seat_capacity");
      continue;
    }

    if (
      params.request.dataMode === "REAL" &&
      !vehicle.permitInfo?.commercialPermitDeclared
    ) {
      rejectionReasons.add("commercial_permit_unverified");
      continue;
    }

    if (!avail.locationConsentGranted) {
      rejectionReasons.add("missing_location_consent");
      continue;
    }

    const loc = await DriverCurrentLocationModel.findOne({
      driverProfileId: avail.driverProfileId,
      expiresAtUtc: { $gt: nowUtc },
    }).lean();

    if (!loc || loc.isUncertain) {
      rejectionReasons.add("stale_or_uncertain_location");
      continue;
    }

    let originCoords = loc.location.coordinates as [number, number];
    if (loc.source === "manual_fallback" && loc.manualStationCode) {
      const station = await MetroStationModel.findOne({
        stationCode: loc.manualStationCode,
      })
        .select("location")
        .lean();
      if (station) {
        originCoords = station.location.coordinates as [number, number];
      }
    }

    const straightLineDistanceMeters = Math.round(
      haversineDistanceMeters(
        originCoords[1],
        originCoords[0],
        params.zoneCoordinates[1],
        params.zoneCoordinates[0]
      )
    );
    const effectiveMaxDeadhead = Math.min(avail.maxDeadheadMeters || maxDeadhead, maxDeadhead);
    if (straightLineDistanceMeters > effectiveMaxDeadhead) {
      rejectionReasons.add("deadhead_distance_exceeded");
      continue;
    }

    const activeCommitment = await PositioningCommitmentModel.findOne({
      driverProfileId: avail.driverProfileId,
      active: true,
      expiresAtUtc: { $gt: nowUtc },
    }).lean();

    const sameTargetZone =
      activeCommitment?.zoneCode === params.request.pickupZoneCode ||
      avail.preferredStationCodes.includes(params.request.pickupStationCode);

    const proximityComponent = Number(
      (Math.max(0, 1 - straightLineDistanceMeters / Math.max(1, maxDeadhead)) * 0.6).toFixed(4)
    );
    const excessSeats = Math.max(0, vehicle.seatingCapacity - params.request.requiredSeats);
    const seatFitComponent = Number(
      (Math.max(0, 1 - excessSeats / 6) * 0.25).toFixed(4)
    );
    const commitmentAlignmentComponent = sameTargetZone ? 0.15 : activeCommitment ? 0.04 : 0.1;

    const score = Number(
      (proximityComponent + seatFitComponent + commitmentAlignmentComponent).toFixed(4)
    );

    const reasonCodes: string[] = [
      `MODE_${params.request.dataMode}`,
      vehicle.vehicleCategory === params.request.vehicleCategory
        ? "CATEGORY_EXACT_MATCH"
        : "ELIGIBLE_CORRIDOR_VEHICLE",
    ];
    if (straightLineDistanceMeters <= 1200) reasonCodes.push("CLOSE_STATION_PROXIMITY");
    if (sameTargetZone) reasonCodes.push("ALIGNED_STATION_COMMITMENT");

    ranked.push({
      driverProfileId: elig.driverProfile._id as mongoose.Types.ObjectId,
      driverUserId: elig.user._id as mongoose.Types.ObjectId,
      vehicleId: vehicle._id as mongoose.Types.ObjectId,
      driverDisplayName: elig.user.fullName,
      vehicleCategory: vehicle.vehicleCategory,
      vehicleRegistrationDisplay: vehicle.registrationNumber,
      vehicleSeatingCapacity: vehicle.seatingCapacity,
      operatorId: vehicle.operatorId ?? elig.driverProfile.operatorId ?? null,
      straightLineDistanceMeters,
      score,
      scoreBreakdown: {
        proximityComponent,
        seatFitComponent,
        commitmentAlignmentComponent,
      },
      reasonCodes,
    });
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.straightLineDistanceMeters !== b.straightLineDistanceMeters) {
      return a.straightLineDistanceMeters - b.straightLineDistanceMeters;
    }
    return String(a.driverProfileId).localeCompare(String(b.driverProfileId));
  });

  return {
    selected: ranked[0] ?? null,
    evaluatedCount,
    rejectionSummary: Array.from(rejectionReasons),
  };
}
