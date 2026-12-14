import mongoose from "mongoose";
import { AppError } from "../middleware/errorHandler.js";
import { MetroStationModel } from "../models/MetroStation.model.js";
import { PickupZoneModel } from "../models/PickupZone.model.js";

// Bengaluru Urban Metro Region bounding box [lng, lat]
export const BENGALURU_BOUNDS = {
  minLng: 77.35,
  maxLng: 77.9,
  minLat: 12.75,
  maxLat: 13.2,
};

export function validateCoordinates(lat: number, lng: number): void {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    throw new AppError(
      "Coordinates must be finite WGS84 latitude [-90..90] and longitude [-180..180].",
      400,
      "INVALID_COORDINATES"
    );
  }
}

export function isWithinBengaluruBounds(lat: number, lng: number): boolean {
  return (
    lng >= BENGALURU_BOUNDS.minLng &&
    lng <= BENGALURU_BOUNDS.maxLng &&
    lat >= BENGALURU_BOUNDS.minLat &&
    lat <= BENGALURU_BOUNDS.maxLat
  );
}

/**
 * Straight-line geodesic Haversine distance in meters.
 * Explicitly NOT road distance or travel time.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusM = 6_371_000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * earthRadiusM * Math.asin(Math.sqrt(a)));
}

export async function findNearbyStations(params: {
  lat: number;
  lng: number;
  radiusMeters?: number;
  limit?: number;
  includeUnreviewed?: boolean;
}) {
  validateCoordinates(params.lat, params.lng);
  const radiusMeters = Math.min(Math.max(params.radiusMeters ?? 3000, 50), 15_000);
  const limit = Math.min(Math.max(params.limit ?? 5, 1), 20);

  if (!isWithinBengaluruBounds(params.lat, params.lng)) {
    return {
      outOfCorridor: true,
      radiusMeters,
      distanceType: "straight_line_geodesic" as const,
      stations: [],
    };
  }

  const queryMatch: Record<string, unknown> = {
    operationalStatus: { $in: ["operational", "partial"] },
  };
  if (!params.includeUnreviewed) {
    queryMatch.reviewState = { $in: ["reviewed", "approved"] };
  }

  const nearby = await MetroStationModel.aggregate([
    {
      $geoNear: {
        near: { type: "Point", coordinates: [params.lng, params.lat] },
        distanceField: "distanceMeters",
        maxDistance: radiusMeters,
        spherical: true,
        query: queryMatch,
      },
    },
    { $sort: { distanceMeters: 1, corridorOrder: 1, stationCode: 1 } },
    { $limit: limit },
  ]);

  const stationIds = nearby.map((s) => s._id as mongoose.Types.ObjectId);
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

  const countMap = new Map<
    string,
    { totalEligibleZones: number; fieldVerifiedZones: number }
  >();
  for (const z of zoneCounts) {
    countMap.set(String(z._id), {
      totalEligibleZones: z.totalEligibleZones as number,
      fieldVerifiedZones: z.fieldVerifiedZones as number,
    });
  }

  return {
    outOfCorridor: false,
    radiusMeters,
    distanceType: "straight_line_geodesic" as const,
    stations: nearby.map((s) => ({
      id: String(s._id),
      stationCode: s.stationCode as string,
      canonicalName: s.canonicalName as string,
      kannadaName: (s.kannadaName as string | null) ?? null,
      aliases: (s.aliases as string[]) ?? [],
      line: s.line as string,
      corridorOrder: s.corridorOrder as number,
      location: s.location,
      operationalStatus: s.operationalStatus as string,
      reviewState: s.reviewState as string,
      distanceMeters: Math.round(s.distanceMeters as number),
      pickupZoneSummary: countMap.get(String(s._id)) ?? {
        totalEligibleZones: 0,
        fieldVerifiedZones: 0,
      },
    })),
  };
}

export async function findNearbyPickupZones(params: {
  lat: number;
  lng: number;
  radiusMeters?: number;
  limit?: number;
  includeCandidates?: boolean;
}) {
  validateCoordinates(params.lat, params.lng);
  const radiusMeters = Math.min(Math.max(params.radiusMeters ?? 1500, 50), 10_000);
  const limit = Math.min(Math.max(params.limit ?? 8, 1), 20);

  if (!isWithinBengaluruBounds(params.lat, params.lng)) {
    return {
      outOfCorridor: true,
      radiusMeters,
      distanceType: "straight_line_geodesic" as const,
      pickupZones: [],
    };
  }

  const allowedReview = params.includeCandidates
    ? ["candidate", "reviewed", "field_verified"]
    : ["reviewed", "field_verified"];

  const zones = await PickupZoneModel.aggregate([
    {
      $geoNear: {
        near: { type: "Point", coordinates: [params.lng, params.lat] },
        distanceField: "distanceMeters",
        maxDistance: radiusMeters,
        spherical: true,
        query: {
          reviewStatus: { $in: allowedReview },
        },
      },
    },
    { $sort: { distanceMeters: 1, zoneCode: 1 } },
    { $limit: limit },
  ]);

  return {
    outOfCorridor: false,
    radiusMeters,
    distanceType: "straight_line_geodesic" as const,
    pickupZones: zones.map((z) => ({
      id: String(z._id),
      zoneCode: z.zoneCode as string,
      stationId: String(z.stationId),
      stationCode: z.stationCode as string,
      name: z.name as string,
      location: z.location,
      reviewStatus: z.reviewStatus as string,
      operationalStatus: z.operationalStatus as string,
      distanceMeters: Math.round(z.distanceMeters as number),
    })),
  };
}

export async function findStationsInBoundingBox(params: {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
  limit?: number;
}) {
  validateCoordinates(params.minLat, params.minLng);
  validateCoordinates(params.maxLat, params.maxLng);
  if (params.minLng >= params.maxLng || params.minLat >= params.maxLat) {
    throw new AppError(
      "Bounding box min coordinates must be strictly smaller than max coordinates.",
      400,
      "INVALID_BOUNDING_BOX"
    );
  }
  const limit = Math.min(Math.max(params.limit ?? 30, 1), 50);

  return MetroStationModel.find({
    reviewState: { $in: ["reviewed", "approved"] },
    location: {
      $geoWithin: {
        $box: [
          [params.minLng, params.minLat],
          [params.maxLng, params.maxLat],
        ],
      },
    },
  })
    .sort({ corridorOrder: 1 })
    .limit(limit);
}
