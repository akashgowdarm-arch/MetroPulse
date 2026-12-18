import mongoose from "mongoose";
import { env } from "../config/env.js";
import { MetroStationModel } from "../models/MetroStation.model.js";
import { PickupZoneModel } from "../models/PickupZone.model.js";
import { MetroSourceImportModel } from "../models/MetroSourceImport.model.js";
import { candidateZoneInputZod, loadBmrclCorridorDataset, stationInputZod } from "./metroDataset.js";

export async function initializePilot() {
  if (process.env.INIT_EMPTY_PILOT !== "true" || !env.DEMO_MODE ||
      env.METRO_DATA_MODE !== "simulation" || mongoose.connection.name !== "metropulse") return;
  const { stations, candidatePickupZones, sourceMetadata: meta, corridor } = loadBmrclCorridorDataset();
  const rows = stations.map(s => stationInputZod.parse(s));
  const zones = candidatePickupZones.map(z => candidateZoneInputZod.parse(z));
  const codes = new Set(rows.map(s => s.stationCode));
  if (rows.length !== 16 || codes.size !== 16 || zones.length !== 16 ||
      new Set(zones.map(z => z.stationCode)).size !== 16 ||
      rows.some(s => s.corridorId !== corridor.corridorId) ||
      zones.some(z => !codes.has(z.stationCode) || z.reviewStatus !== "candidate" ||
        z.operationalStatus !== "candidate")) throw new Error("Invalid pilot corridor");
  const datasetVersion = meta.feedVersion;
  const importRunId = "simulation-bootstrap-" + datasetVersion;
  await mongoose.connection.transaction(async session => {
    if (await MetroSourceImportModel.exists({}).session(session) ||
        await MetroStationModel.exists({}).session(session) ||
        await PickupZoneModel.exists({}).session(session)) return;
    const saved = await MetroStationModel.insertMany(rows.map(s => ({
      ...s, datasetVersion, reviewState: "candidate", version: 1
    })), { session, ordered: true });
    const ids = new Map(saved.map(s => [s.stationCode, s._id]));
    await PickupZoneModel.insertMany(zones.map(z => ({
      ...z, stationId: ids.get(z.stationCode), datasetVersion
    })), { session, ordered: true });
    await MetroSourceImportModel.create([{
      importRunId, sourceId: meta.sourceId, publisher: meta.publisher, authority: meta.authority,
      license: meta.license, archiveSha256: meta.archiveSha256, datasetVersion,
      dryRun: false, status: "applied", counts: { inserted: 32, total: 32 },
      previousSnapshot: { stations: [], pickupZones: [] },
      executedBy: "simulation-bootstrap", executedAtUtc: new Date()
    }], { session });
  });
}
