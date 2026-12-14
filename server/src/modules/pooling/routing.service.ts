import { env } from "../../config/env.js";
import {
  haversineDistanceMeters,
  validateCoordinates,
} from "../../services/geospatial.service.js";

export interface RouteWaypoint {
  lat: number;
  lng: number;
  label: string;
}

export interface SoloRouteResult {
  available: boolean;
  routingProviderId: string;
  provenance: "SIMULATED" | "ESTIMATED" | "UNAVAILABLE";
  disclaimer: string;
  geodesicMeters: number;
  distanceMeters: number;
  durationMinutes: number;
  unavailableReason: string | null;
}

export interface MultiStopSegment {
  fromIndex: number;
  toIndex: number;
  distanceMeters: number;
  durationMinutes: number;
}

export interface MultiStopRouteResult {
  available: boolean;
  routingProviderId: string;
  provenance: "SIMULATED" | "ESTIMATED" | "UNAVAILABLE";
  disclaimer: string;
  totalDistanceMeters: number;
  totalDurationMinutes: number;
  segments: MultiStopSegment[];
  unavailableReason: string | null;
}

export interface RoutingProvider {
  providerId: string;
  estimateSoloRoute(origin: RouteWaypoint, destination: RouteWaypoint): SoloRouteResult;
  estimateMultiStopRoute(waypoints: RouteWaypoint[]): MultiStopRouteResult;
}

// Synthetic Bengaluru urban feeder approximation: 1.32x geodesic circuity, 18 km/h (5.0 m/s), 45s/stop dwell.
const SYNTHETIC_CIRCUITY_FACTOR = 1.32;
const SYNTHETIC_URBAN_SPEED_MPS = 5.0;
const STOP_DWELL_SECONDS = 45;

export function computeBearingDegrees(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLng = toRad(lng2 - lng1);
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const y = Math.sin(dLng) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function angleDifferenceDegrees(b1: number, b2: number): number {
  const diff = Math.abs(b1 - b2) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function syntheticLeg(a: RouteWaypoint, b: RouteWaypoint) {
  validateCoordinates(a.lat, a.lng);
  validateCoordinates(b.lat, b.lng);
  const geodesic = haversineDistanceMeters(a.lat, a.lng, b.lat, b.lng);
  const distanceMeters =
    geodesic === 0 ? 0 : Math.max(250, Math.round(geodesic * SYNTHETIC_CIRCUITY_FACTOR));
  const durationMinutes =
    distanceMeters === 0
      ? 0
      : Math.max(
          2,
          Math.round((distanceMeters / SYNTHETIC_URBAN_SPEED_MPS + STOP_DWELL_SECONDS) / 60)
        );
  return { geodesic, distanceMeters, durationMinutes };
}

export class SyntheticCorridorRoutingProvider implements RoutingProvider {
  public readonly providerId = "synthetic-corridor-circuity-v1";

  estimateSoloRoute(origin: RouteWaypoint, destination: RouteWaypoint): SoloRouteResult {
    const leg = syntheticLeg(origin, destination);
    return {
      available: true,
      routingProviderId: this.providerId,
      provenance: "SIMULATED",
      disclaimer:
        "Synthetic corridor circuity estimate (1.32x geodesic at 18 km/h); not live road navigation or real-time traffic.",
      geodesicMeters: leg.geodesic,
      distanceMeters: leg.distanceMeters,
      durationMinutes: leg.durationMinutes,
      unavailableReason: null,
    };
  }

  estimateMultiStopRoute(waypoints: RouteWaypoint[]): MultiStopRouteResult {
    if (waypoints.length < 2) {
      return {
        available: false,
        routingProviderId: this.providerId,
        provenance: "UNAVAILABLE",
        disclaimer: "At least two waypoints are required.",
        totalDistanceMeters: 0,
        totalDurationMinutes: 0,
        segments: [],
        unavailableReason: "Insufficient waypoints.",
      };
    }

    const segments: MultiStopSegment[] = [];
    let totalDistanceMeters = 0;
    let totalDurationMinutes = 0;

    for (let i = 0; i < waypoints.length - 1; i += 1) {
      const leg = syntheticLeg(waypoints[i], waypoints[i + 1]);
      segments.push({
        fromIndex: i,
        toIndex: i + 1,
        distanceMeters: leg.distanceMeters,
        durationMinutes: leg.durationMinutes,
      });
      totalDistanceMeters += leg.distanceMeters;
      totalDurationMinutes += leg.durationMinutes;
    }

    return {
      available: true,
      routingProviderId: this.providerId,
      provenance: "SIMULATED",
      disclaimer:
        "Synthetic multi-stop corridor circuity estimate (not authorized turn-by-turn street navigation).",
      totalDistanceMeters,
      totalDurationMinutes,
      segments,
      unavailableReason: null,
    };
  }
}

export class DisabledRoutingProvider implements RoutingProvider {
  public readonly providerId = "routing-disabled";

  estimateSoloRoute(): SoloRouteResult {
    return {
      available: false,
      routingProviderId: this.providerId,
      provenance: "UNAVAILABLE",
      disclaimer: "Routing provider disabled.",
      geodesicMeters: 0,
      distanceMeters: 0,
      durationMinutes: 0,
      unavailableReason: "No authorized or simulation routing provider active.",
    };
  }

  estimateMultiStopRoute(): MultiStopRouteResult {
    return {
      available: false,
      routingProviderId: this.providerId,
      provenance: "UNAVAILABLE",
      disclaimer: "Routing provider disabled.",
      totalDistanceMeters: 0,
      totalDurationMinutes: 0,
      segments: [],
      unavailableReason: "No authorized or simulation routing provider active.",
    };
  }
}

export function getActiveRoutingProvider(
  overrideMode?: "synthetic_corridor" | "disabled"
): RoutingProvider {
  const mode = overrideMode ?? env.ROUTING_PROVIDER_MODE;
  if (mode === "disabled") {
    return new DisabledRoutingProvider();
  }
  return new SyntheticCorridorRoutingProvider();
}
