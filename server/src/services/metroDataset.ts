import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_OR_SRC_DATA = path.resolve(__dirname, "../data/bmrclPurpleCorridor.json");
const FALLBACK_SRC_DATA = path.resolve(__dirname, "../../src/data/bmrclPurpleCorridor.json");
const DATASET_PATH = fs.existsSync(DIST_OR_SRC_DATA) ? DIST_OR_SRC_DATA : FALLBACK_SRC_DATA;

export const geoPointZod = z.object({
  type: z.literal("Point"),
  coordinates: z.tuple([
    z.number().finite().min(-180).max(180),
    z.number().finite().min(-90).max(90),
  ]),
});

export const stationInputZod = z.object({
  stationCode: z.string().trim().min(2).max(24),
  canonicalName: z.string().trim().min(2).max(120),
  kannadaName: z.string().trim().nullable().optional(),
  aliases: z.array(z.string().trim().min(1)).default([]),
  line: z.literal("purple"),
  corridorId: z.string().trim().min(2),
  corridorOrder: z.number().int().min(1),
  isCorridorEndpoint: z.boolean(),
  isLineTerminus: z.boolean(),
  location: geoPointZod,
  coordinatePrecision: z.string().trim().min(2),
  operationalStatus: z.enum(["operational", "partial", "closed", "planned"]),
  eastboundOffsetSecondsFromIdn: z.number().int().min(0),
  westboundOffsetSecondsFromWhtm: z.number().int().min(0),
  entrances: z
    .array(
      z.object({
        entranceId: z.string().trim().min(1),
        name: z.string().trim().min(1),
        location: geoPointZod,
      })
    )
    .default([]),
  sourceRef: z.string().trim().min(4),
});

export const candidateZoneInputZod = z.object({
  zoneCode: z.string().trim().min(3).max(40),
  stationCode: z.string().trim().min(2).max(24),
  name: z.string().trim().min(3).max(160),
  entranceReference: z.string().trim().nullable().optional(),
  location: geoPointZod,
  suggestedPickupType: z.enum(["auto_bay", "shuttle_bay", "mixed_last_mile"]),
  vehicleSuitability: z.array(z.string().trim().min(1)).min(1),
  reviewStatus: z.enum(["candidate", "reviewed", "field_verified", "rejected", "deactivated"]),
  operationalStatus: z.enum(["candidate", "active", "inactive"]),
  provenance: z.string().trim().min(2),
  sourceRef: z.string().trim().min(4),
});

export interface FrequencyBand {
  serviceId: "monday" | "weekday" | "sunday" | "holiday";
  direction: "eastbound_whitefield" | "westbound_challaghatta";
  startTimeLocal: string;
  endTimeLocal: string;
  headwaySeconds: number;
}

export interface BmrclCorridorDataset {
  sourceMetadata: {
    sourceId: string;
    publisher: string;
    authority: string;
    url: string;
    license: string;
    feedVersion: string;
    feedStartDate: string;
    feedEndDate: string;
    archiveSha256: string;
    limitations: string[];
  };
  corridor: {
    corridorId: string;
    name: string;
    line: "purple";
    stationCount: number;
    note: string;
  };
  stations: Array<z.infer<typeof stationInputZod>>;
  candidatePickupZones: Array<z.infer<typeof candidateZoneInputZod>>;
  scheduleFrequencyBands: Record<string, FrequencyBand[]>;
}

let cachedDataset: BmrclCorridorDataset | null = null;

export function loadBmrclCorridorDataset(): BmrclCorridorDataset {
  if (cachedDataset) return cachedDataset;
  const raw = fs.readFileSync(DATASET_PATH, "utf-8");
  cachedDataset = JSON.parse(raw) as BmrclCorridorDataset;
  return cachedDataset;
}
