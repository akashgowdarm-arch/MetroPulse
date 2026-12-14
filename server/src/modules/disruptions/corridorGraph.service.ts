import { MetroStationModel } from "../../models/MetroStation.model.js";
import type { IAffectedSegment } from "../../models/ServiceDisruption.model.js";
import { haversineDistanceMeters } from "../../services/geospatial.service.js";
import { loadBmrclCorridorDataset } from "../../services/metroDataset.js";

export interface CorridorNode {
  stationId: string | null;
  stationCode: string;
  canonicalName: string;
  corridorOrder: number;
  isCorridorEndpoint: boolean;
  isLineTerminus: boolean;
  coordinates: [number, number]; // [lng, lat]
  eastboundOffsetSecondsFromIdn: number;
  westboundOffsetSecondsFromWhtm: number;
}

export interface ReachabilitySummary {
  reachableStationCodes: string[];
  adjacentUnaffectedCodes: string[];
  disconnectedStationCodes: string[];
  westwardContinuationUncertain: boolean;
}

export async function loadOrderedCorridorNodes(
  corridorId = "purple-indiranagar-whitefield"
): Promise<CorridorNode[]> {
  const docs = await MetroStationModel.find({
    corridorId,
    reviewState: { $ne: "archived" },
  })
    .sort({ corridorOrder: 1 })
    .lean();

  if (docs.length > 0) {
    return docs.map((s) => ({
      stationId: String(s._id),
      stationCode: s.stationCode,
      canonicalName: s.canonicalName,
      corridorOrder: s.corridorOrder,
      isCorridorEndpoint: Boolean(s.isCorridorEndpoint),
      isLineTerminus: Boolean(s.isLineTerminus),
      coordinates: s.location.coordinates,
      eastboundOffsetSecondsFromIdn: s.eastboundOffsetSecondsFromIdn ?? 0,
      westboundOffsetSecondsFromWhtm: s.westboundOffsetSecondsFromWhtm ?? 0,
    }));
  }

  const dataset = loadBmrclCorridorDataset();
  return [...dataset.stations]
    .sort((a, b) => a.corridorOrder - b.corridorOrder)
    .map((s) => ({
      stationId: null,
      stationCode: s.stationCode,
      canonicalName: s.canonicalName,
      corridorOrder: s.corridorOrder,
      isCorridorEndpoint: s.isCorridorEndpoint,
      isLineTerminus: s.isLineTerminus,
      coordinates: s.location.coordinates,
      eastboundOffsetSecondsFromIdn: s.eastboundOffsetSecondsFromIdn,
      westboundOffsetSecondsFromWhtm: s.westboundOffsetSecondsFromWhtm,
    }));
}

export function buildSegmentKey(
  fromCode: string,
  toCode: string,
  direction: "eastbound_whitefield" | "westbound_challaghatta"
): string {
  return `${fromCode.toUpperCase()}->${toCode.toUpperCase()}:${direction}`;
}

/**
 * Evaluates adjacent station connectivity and reachability across the canonical
 * Purple Line pilot corridor graph while explicitly tracking western non-terminus boundary uncertainty.
 */
export function evaluateCorridorReachability(params: {
  nodes: CorridorNode[];
  originStationCode: string;
  closedStationCodes: Set<string>;
  closedSegments: IAffectedSegment[];
}): ReachabilitySummary {
  const ordered = [...params.nodes].sort((a, b) => a.corridorOrder - b.corridorOrder);
  const indexByCode = new Map(ordered.map((n, idx) => [n.stationCode, idx]));
  const originIdx = indexByCode.get(params.originStationCode.toUpperCase());

  if (originIdx === undefined) {
    return {
      reachableStationCodes: [],
      adjacentUnaffectedCodes: [],
      disconnectedStationCodes: ordered.map((n) => n.stationCode),
      westwardContinuationUncertain: true,
    };
  }

  // Build blocked undirected/directed adjacent edge indices
  const blockedEdgePairs = new Set<string>();
  for (const seg of params.closedSegments) {
    const aIdx = indexByCode.get(seg.fromStationCode.toUpperCase());
    const bIdx = indexByCode.get(seg.toStationCode.toUpperCase());
    if (aIdx === undefined || bIdx === undefined || aIdx === bIdx) continue;
    const minIdx = Math.min(aIdx, bIdx);
    const maxIdx = Math.max(aIdx, bIdx);
    for (let i = minIdx; i < maxIdx; i++) {
      const left = ordered[i].stationCode;
      const right = ordered[i + 1].stationCode;
      if (seg.direction === "both" || seg.direction === "eastbound_whitefield") {
        blockedEdgePairs.add(`${left}->${right}`);
      }
      if (seg.direction === "both" || seg.direction === "westbound_challaghatta") {
        blockedEdgePairs.add(`${right}->${left}`);
      }
    }
  }

  const reachableSet = new Set<string>();
  if (!params.closedStationCodes.has(ordered[originIdx].stationCode)) {
    reachableSet.add(ordered[originIdx].stationCode);
  }

  // BFS along operational adjacent edges
  const queue: number[] = [originIdx];
  const visited = new Set<number>([originIdx]);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curCode = ordered[cur].stationCode;
    for (const next of [cur - 1, cur + 1]) {
      if (next < 0 || next >= ordered.length || visited.has(next)) continue;
      const nextCode = ordered[next].stationCode;
      if (params.closedStationCodes.has(nextCode)) continue;
      if (blockedEdgePairs.has(`${curCode}->${nextCode}`)) continue;
      visited.add(next);
      reachableSet.add(nextCode);
      queue.push(next);
    }
  }

  const adjacentUnaffectedCodes: string[] = [];
  for (const offset of [-1, 1, -2, 2]) {
    const idx = originIdx + offset;
    if (idx >= 0 && idx < ordered.length) {
      const code = ordered[idx].stationCode;
      if (!params.closedStationCodes.has(code)) {
        adjacentUnaffectedCodes.push(code);
      }
    }
  }

  const originNode = ordered[originIdx];
  const westwardContinuationUncertain =
    originNode.stationCode === "IDN" || !originNode.isLineTerminus;

  return {
    reachableStationCodes: ordered
      .map((n) => n.stationCode)
      .filter((c) => reachableSet.has(c)),
    adjacentUnaffectedCodes,
    disconnectedStationCodes: ordered
      .map((n) => n.stationCode)
      .filter((c) => !reachableSet.has(c)),
    westwardContinuationUncertain,
  };
}

export function findNearestUnaffectedStations(params: {
  nodes: CorridorNode[];
  originCoordinates: [number, number]; // [lng, lat]
  excludedStationCodes: Set<string>;
  limit?: number;
}): Array<{ node: CorridorNode; straightLineMeters: number }> {
  const limit = params.limit ?? 6;
  return params.nodes
    .filter((n) => !params.excludedStationCodes.has(n.stationCode))
    .map((node) => ({
      node,
      straightLineMeters: Math.round(
        haversineDistanceMeters(
          params.originCoordinates[1],
          params.originCoordinates[0],
          node.coordinates[1],
          node.coordinates[0]
        )
      ),
    }))
    .sort((a, b) => a.straightLineMeters - b.straightLineMeters)
    .slice(0, limit);
}
