import crypto from "node:crypto";
import { connectDatabase, disconnectDatabase, getDatabaseName } from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { MetroSourceImportModel } from "../src/models/MetroSourceImport.model.js";
import { MetroStationModel } from "../src/models/MetroStation.model.js";
import { PickupZoneModel } from "../src/models/PickupZone.model.js";
import {
  candidateZoneInputZod,
  loadBmrclCorridorDataset,
  stationInputZod,
  type BmrclCorridorDataset,
} from "../src/services/metroDataset.js";

export interface ImportCliOptions {
  apply: boolean;
  approveStations: boolean;
  rollbackImportRunId?: string;
  datasetOverride?: BmrclCorridorDataset;
}

export async function runMetroCorridorImport(options: ImportCliOptions) {
  const dataset = options.datasetOverride ?? loadBmrclCorridorDataset();
  const importRunId = crypto.randomUUID();
  const quarantinedRecords: Array<{ recordKey: string; reason: string }> = [];

  const validStations = [];
  const seenCodes = new Set<string>();
  const seenOrders = new Set<number>();

  for (const rawStation of dataset.stations) {
    const parsed = stationInputZod.safeParse(rawStation);
    if (!parsed.success) {
      quarantinedRecords.push({
        recordKey: String(rawStation.stationCode ?? "unknown"),
        reason: parsed.error.issues.map((i) => i.message).join("; "),
      });
      continue;
    }
    const s = parsed.data;
    if (seenCodes.has(s.stationCode) || seenOrders.has(s.corridorOrder)) {
      quarantinedRecords.push({
        recordKey: s.stationCode,
        reason: "Duplicate stationCode or corridorOrder in source dataset.",
      });
      continue;
    }
    seenCodes.add(s.stationCode);
    seenOrders.add(s.corridorOrder);
    validStations.push(s);
  }

  const validZones = [];
  const seenZoneCodes = new Set<string>();
  for (const rawZone of dataset.candidatePickupZones) {
    const parsed = candidateZoneInputZod.safeParse(rawZone);
    if (!parsed.success) {
      quarantinedRecords.push({
        recordKey: String(rawZone.zoneCode ?? "unknown-zone"),
        reason: parsed.error.issues.map((i) => i.message).join("; "),
      });
      continue;
    }
    const z = parsed.data;
    if (!seenCodes.has(z.stationCode) || seenZoneCodes.has(z.zoneCode)) {
      quarantinedRecords.push({
        recordKey: z.zoneCode,
        reason: "Missing parent station or duplicate zoneCode.",
      });
      continue;
    }
    seenZoneCodes.add(z.zoneCode);
    validZones.push(z);
  }

  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let skippedReviewed = 0;

  const prevStations = await MetroStationModel.find({
    corridorId: dataset.corridor.corridorId,
  }).lean();
  const prevZones = await PickupZoneModel.find({}).lean();

  const existingStationMap = new Map(
    prevStations.map((s) => [s.stationCode, s])
  );
  const existingZoneMap = new Map(prevZones.map((z) => [z.zoneCode, z]));

  for (const st of validStations) {
    const existing = existingStationMap.get(st.stationCode);
    if (!existing) {
      inserted++;
      if (options.apply) {
        await MetroStationModel.create({
          ...st,
          datasetVersion: dataset.sourceMetadata.feedVersion,
          reviewState: options.approveStations ? "reviewed" : "candidate",
          version: 1,
          lastVerifiedAtUtc: new Date(),
        });
      }
      continue;
    }

    // Never overwrite admin-approved or admin-reviewed station coordinates silently
    if (existing.reviewState === "approved" || Boolean(existing.reviewedByAdminId)) {
      skippedReviewed++;
      continue;
    }

    const sameCoords =
      existing.location.coordinates[0] === st.location.coordinates[0] &&
      existing.location.coordinates[1] === st.location.coordinates[1];
    const sameName = existing.canonicalName === st.canonicalName;

    if (
      sameCoords &&
      sameName &&
      existing.datasetVersion === dataset.sourceMetadata.feedVersion
    ) {
      unchanged++;
    } else {
      updated++;
      if (options.apply) {
        await MetroStationModel.updateOne(
          { _id: existing._id },
          {
            $set: {
              ...st,
              datasetVersion: dataset.sourceMetadata.feedVersion,
              lastVerifiedAtUtc: new Date(),
            },
            $inc: { version: 1 },
          }
        );
      }
    }
  }

  // Reload stations so newly created ObjectIds exist for PickupZones
  const currentStations = await MetroStationModel.find({
    corridorId: dataset.corridor.corridorId,
  }).lean();
  const stationIdByCode = new Map(
    currentStations.map((s) => [s.stationCode, s._id])
  );

  for (const pz of validZones) {
    const existing = existingZoneMap.get(pz.zoneCode);
    const parentId = stationIdByCode.get(pz.stationCode);

    if (!existing) {
      inserted++;
      if (options.apply && parentId) {
        await PickupZoneModel.create({
          ...pz,
          stationId: parentId,
          datasetVersion: dataset.sourceMetadata.feedVersion,
        });
      }
      continue;
    }

    // Never overwrite field-verified or admin-deactivated pickup zones
    if (
      existing.reviewStatus === "field_verified" ||
      existing.reviewStatus === "deactivated"
    ) {
      skippedReviewed++;
      continue;
    }

    if (existing.datasetVersion === dataset.sourceMetadata.feedVersion) {
      unchanged++;
    } else {
      updated++;
      if (options.apply && parentId) {
        await PickupZoneModel.updateOne(
          { _id: existing._id },
          {
            $set: {
              name: pz.name,
              location: pz.location,
              sourceRef: pz.sourceRef,
              datasetVersion: dataset.sourceMetadata.feedVersion,
            },
          }
        );
      }
    }
  }

  const counts = {
    inserted,
    updated,
    unchanged,
    skippedReviewed,
    quarantined: quarantinedRecords.length,
    total: validStations.length + validZones.length + quarantinedRecords.length,
  };

  if (options.apply) {
    await MetroSourceImportModel.create({
      importRunId,
      sourceId: dataset.sourceMetadata.sourceId,
      publisher: dataset.sourceMetadata.publisher,
      authority: dataset.sourceMetadata.authority,
      license: dataset.sourceMetadata.license,
      datasetVersion: dataset.sourceMetadata.feedVersion,
      archiveSha256: dataset.sourceMetadata.archiveSha256,
      dryRun: false,
      status: "applied",
      counts,
      quarantinedRecords,
      previousSnapshot: {
        stations: prevStations.map((s) => ({
          stationCode: s.stationCode,
          canonicalName: s.canonicalName,
          location: s.location,
          datasetVersion: s.datasetVersion,
          reviewState: s.reviewState,
        })),
        pickupZones: prevZones.map((z) => ({
          zoneCode: z.zoneCode,
          name: z.name,
          reviewStatus: z.reviewStatus,
          datasetVersion: z.datasetVersion,
        })),
      },
      executedBy: "cli:import-metro-corridor",
      executedAtUtc: new Date(),
    });
  }

  return {
    importRunId,
    dryRun: !options.apply,
    counts,
    quarantinedRecords,
  };
}

export async function rollbackMetroImport(rollbackRunId: string) {
  const imp = await MetroSourceImportModel.findOne({
    importRunId: rollbackRunId,
  });
  if (!imp) {
    throw new Error(`Import run '${rollbackRunId}' not found.`);
  }
  for (const s of imp.previousSnapshot.stations) {
    await MetroStationModel.updateOne(
      { stationCode: s.stationCode },
      {
        $set: {
          canonicalName: s.canonicalName,
          location: s.location,
          datasetVersion: s.datasetVersion,
          reviewState: s.reviewState,
        },
      }
    );
  }
  imp.status = "rolled_back";
  await imp.save();
  return imp;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const approveStations = !args.includes("--candidate-only");
  const rollbackIdx = args.indexOf("--rollback");
  const rollbackRunId =
    rollbackIdx >= 0 ? args[rollbackIdx + 1] : undefined;

  if (env.NODE_ENV === "production" && !args.includes("--confirm-production")) {
    throw new Error(
      "Refusing production metro import without explicit --confirm-production flag."
    );
  }

  const connected = await connectDatabase();
  if (!connected) {
    throw new Error("Could not connect to MongoDB.");
  }

  const dbName = getDatabaseName();
  if (dbName === "metropulse" && !args.includes("--confirm-production")) {
    await disconnectDatabase();
    throw new Error("Refusing to modify production database 'metropulse'.");
  }

  try {
    if (rollbackRunId) {
      await rollbackMetroImport(rollbackRunId);
      console.log(`Rolled back importRunId=${rollbackRunId}`);
      return;
    }

    const report = await runMetroCorridorImport({
      apply,
      approveStations,
    });
    console.log(JSON.stringify({ dbName, ...report }, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

// Execute CLI only when invoked directly
const isDirectCli =
  process.argv[1] &&
  process.argv[1].toLowerCase().includes("import-metro-corridor");
if (isDirectCli) {
  void main().catch((err) => {
    console.error("Metro import failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
