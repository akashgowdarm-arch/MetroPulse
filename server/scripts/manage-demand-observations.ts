import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  connectDatabase,
  disconnectDatabase,
  getDatabaseName,
} from "../src/config/db.js";
import { env } from "../src/config/env.js";
import { MetroStationModel } from "../src/models/MetroStation.model.js";
import { StationDemandObservationModel } from "../src/models/StationDemandObservation.model.js";
import { recordAuditLog } from "../src/services/audit.service.js";
import { getIstDateContext } from "../src/services/metroProviders.js";

const observationRowSchema = z
  .object({
    stationCode: z.string().trim().toUpperCase().min(2).max(24),
    corridorId: z.string().trim().default("purple-indiranagar-whitefield"),
    direction: z
      .enum(["all", "eastbound_whitefield", "westbound_challaghatta"])
      .default("all"),
    windowStartUtc: z.string().datetime({ offset: true }),
    windowEndUtc: z.string().datetime({ offset: true }),
    bucketMinutes: z.union([z.literal(5), z.literal(15), z.literal(30)]).default(5),
    dataMode: z.enum(["LIVE", "SCHEDULED", "ESTIMATED", "HISTORICAL", "SIMULATED"]),
    coverageState: z
      .enum(["complete", "missing", "delayed", "incomplete", "unmonitored"])
      .default("complete"),
    observationStatus: z
      .enum(["finalized", "provisional", "revised"])
      .default("finalized"),
    actualRideRequestsCount: z.number().int().min(0).nullable(),
    availableDriversCount: z.number().int().min(0).nullable().optional(),
    availableSeatsCount: z.number().int().min(0).nullable().optional(),
    headwaySeconds: z.number().min(60).nullable().optional(),
    scheduledArrivalsCount: z.number().min(0).nullable().optional(),
    disruptionFlag: z.boolean().default(false),
    weatherCondition: z.string().trim().max(64).nullable().optional(),
    qualityFlags: z.array(z.string()).default([]),
    sourceId: z.string().trim().min(2),
    sourceRecordId: z.string().trim().nullable().optional(),
    sourceDatasetVersion: z.string().trim().min(1),
    observedAtUtc: z.string().datetime({ offset: true }).nullable().optional(),
    availableAtUtc: z.string().datetime({ offset: true }).optional(),
    revision: z.number().int().min(1).default(1),
  })
  .strict();

export interface ImportObservationOptions {
  rows: Array<Record<string, unknown>>;
  apply: boolean;
  targetMode: "SIMULATED" | "REAL";
  executedBy?: string;
}

export async function runObservationImport(options: ImportObservationOptions) {
  const importRunId = crypto.randomUUID();
  const stations = await MetroStationModel.find({ reviewState: { $ne: "archived" } }).lean();
  const stationByCode = new Map(stations.map((s) => [s.stationCode, s]));

  const quarantined: Array<{ index: number; reason: string }> = [];
  const validOps: Array<{
    filter: { dedupKey: string };
    doc: Record<string, unknown>;
  }> = [];

  for (let idx = 0; idx < options.rows.length; idx++) {
    const raw = options.rows[idx];
    const parsed = observationRowSchema.safeParse(raw);
    if (!parsed.success) {
      quarantined.push({
        index: idx,
        reason: parsed.error.issues.map((i) => i.message).join("; "),
      });
      continue;
    }
    const row = parsed.data;
    const station = stationByCode.get(row.stationCode);
    if (!station) {
      quarantined.push({
        index: idx,
        reason: `Unknown stationCode '${row.stationCode}'.`,
      });
      continue;
    }

    // Enforce strict real vs simulated partition isolation
    const isRealRow = row.dataMode === "LIVE" || row.dataMode === "HISTORICAL";
    if (options.targetMode === "REAL" && !isRealRow) {
      quarantined.push({
        index: idx,
        reason: `Refusing non-real dataMode '${row.dataMode}' in REAL observation partition.`,
      });
      continue;
    }
    if (options.targetMode === "SIMULATED" && row.dataMode !== "SIMULATED") {
      quarantined.push({
        index: idx,
        reason: `Refusing '${row.dataMode}' row in SIMULATED observation partition.`,
      });
      continue;
    }

    const startDt = new Date(row.windowStartUtc);
    const endDt = new Date(row.windowEndUtc);
    if (endDt.getTime() <= startDt.getTime()) {
      quarantined.push({
        index: idx,
        reason: "windowEndUtc must be strictly after windowStartUtc.",
      });
      continue;
    }
    if (row.coverageState === "missing" && row.actualRideRequestsCount !== null) {
      quarantined.push({
        index: idx,
        reason: "Missing coverageState cannot carry non-null count.",
      });
      continue;
    }

    const ist = getIstDateContext(startDt);
    const istMin = Math.floor(((startDt.getTime() + 330 * 60_000) / 60_000) % 60);
    const istHour = Math.floor(ist.secondsSinceMidnightIst / 3600);
    const istDateObj = new Date(startDt.getTime() + 330 * 60_000);
    const dayOfWeekIst = istDateObj.getUTCDay();

    const dedupKey = `${row.dataMode}|${row.sourceId}|${row.stationCode}|${row.direction}|${startDt.toISOString()}`;
    validOps.push({
      filter: { dedupKey },
      doc: {
        stationId: station._id,
        stationCode: row.stationCode,
        corridorId: row.corridorId,
        direction: row.direction,
        windowStartUtc: startDt,
        windowEndUtc: endDt,
        bucketMinutes: row.bucketMinutes,
        serviceDateIst: ist.serviceDateIst,
        serviceDayType: ist.serviceDayType,
        localHourIst: istHour,
        localMinuteIst: istMin,
        dayOfWeekIst,
        dataMode: row.dataMode,
        targetUnit: "distinct_new_ride_requests",
        coverageState: row.coverageState,
        observationStatus: row.observationStatus,
        actualRideRequestsCount: row.actualRideRequestsCount,
        availableDriversCount: row.availableDriversCount ?? null,
        availableSeatsCount: row.availableSeatsCount ?? null,
        headwaySeconds: row.headwaySeconds ?? null,
        scheduledArrivalsCount: row.scheduledArrivalsCount ?? null,
        disruptionFlag: row.disruptionFlag,
        weatherCondition: row.weatherCondition ?? null,
        qualityFlags: row.qualityFlags,
        sourceId: row.sourceId,
        sourceRecordId: row.sourceRecordId ?? null,
        sourceDatasetVersion: row.sourceDatasetVersion,
        observedAtUtc: row.observedAtUtc ? new Date(row.observedAtUtc) : endDt,
        availableAtUtc: row.availableAtUtc ? new Date(row.availableAtUtc) : endDt,
        revision: row.revision,
        importRunId,
        dedupKey,
      },
    });
  }

  let inserted = 0;
  let updated = 0;
  let unchanged = 0;

  if (options.apply && validOps.length > 0) {
    // Batch upserts in chunks of 500 preserving higher revisions safely
    const chunkSize = 500;
    for (let i = 0; i < validOps.length; i += chunkSize) {
      const chunk = validOps.slice(i, i + chunkSize);
      const existingDocs = await StationDemandObservationModel.find({
        dedupKey: { $in: chunk.map((c) => c.filter.dedupKey) },
      })
        .select("dedupKey revision")
        .lean();
      const revMap = new Map(existingDocs.map((d) => [d.dedupKey, d.revision]));

      const bulkOps = [];
      for (const item of chunk) {
        const prevRev = revMap.get(item.filter.dedupKey);
        const nextRev = Number(item.doc.revision ?? 1);
        if (prevRev === undefined) {
          inserted++;
          bulkOps.push({
            insertOne: { document: item.doc },
          });
        } else if (nextRev > prevRev) {
          updated++;
          bulkOps.push({
            updateOne: {
              filter: item.filter,
              update: { $set: item.doc },
            },
          });
        } else {
          unchanged++;
        }
      }
      if (bulkOps.length > 0) {
        await StationDemandObservationModel.bulkWrite(bulkOps, { ordered: false });
      }
    }

    await recordAuditLog({
      actorRole: "system",
      actionType: "DEMAND_OBSERVATIONS_IMPORTED",
      targetResource: "StationDemandObservations",
      targetId: importRunId,
      safeMetadata: {
        targetMode: options.targetMode,
        inserted,
        updated,
        unchanged,
        quarantined: quarantined.length,
        executedBy: options.executedBy ?? "cli:manage-demand-observations",
      },
      result: "success",
    });
  }

  return {
    importRunId,
    dryRun: !options.apply,
    targetMode: options.targetMode,
    counts: {
      totalInput: options.rows.length,
      valid: validOps.length,
      inserted: options.apply ? inserted : validOps.length,
      updated,
      unchanged,
      quarantined: quarantined.length,
    },
    quarantinedSample: quarantined.slice(0, 20),
  };
}

export async function rollbackObservationImport(importRunId: string) {
  const res = await StationDemandObservationModel.deleteMany({ importRunId });
  await recordAuditLog({
    actorRole: "system",
    actionType: "DEMAND_OBSERVATIONS_ROLLED_BACK",
    targetResource: "StationDemandObservations",
    targetId: importRunId,
    safeMetadata: { deletedCount: res.deletedCount ?? 0 },
    result: "success",
  });
  return { importRunId, deletedCount: res.deletedCount ?? 0 };
}

function parseCsvRows(rawCsv: string): Array<Record<string, unknown>> {
  const lines = rawCsv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((h) => h.trim());
  const rows: Array<Record<string, unknown>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(",");
    const rec: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      const k = headers[c];
      const v = cols[c]?.trim() ?? "";
      if (k === "bucketMinutes" || k === "headwaySeconds" || k === "scheduledArrivalsCount" || k === "revision") {
        rec[k] = v === "" ? null : Number(v);
      } else if (k === "actualRideRequestsCount" || k === "availableDriversCount" || k === "availableSeatsCount") {
        rec[k] = v === "" ? null : Math.round(Number(v));
      } else if (k === "disruptionFlag") {
        rec[k] = v.toLowerCase() === "true";
      } else if (k === "qualityFlags") {
        rec[k] = [];
      } else if (k === "weatherCondition" || k === "sourceRecordId") {
        rec[k] = v === "" ? null : v;
      } else if (
        [
          "stationCode",
          "corridorId",
          "direction",
          "windowStartUtc",
          "windowEndUtc",
          "dataMode",
          "coverageState",
          "observationStatus",
          "sourceId",
          "sourceDatasetVersion",
          "observedAtUtc",
          "availableAtUtc",
        ].includes(k)
      ) {
        rec[k] = v;
      }
    }
    rows.push(rec);
  }
  return rows;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const modeArgIdx = args.indexOf("--mode");
  const targetMode =
    modeArgIdx >= 0 && args[modeArgIdx + 1]?.toUpperCase() === "REAL"
      ? ("REAL" as const)
      : ("SIMULATED" as const);
  const fileIdx = args.indexOf("--file");
  const inputFile = fileIdx >= 0 ? args[fileIdx + 1] : undefined;
  const exportIdx = args.indexOf("--export");
  const exportFile = exportIdx >= 0 ? args[exportIdx + 1] : undefined;
  const rollbackIdx = args.indexOf("--rollback");
  const rollbackId = rollbackIdx >= 0 ? args[rollbackIdx + 1] : undefined;

  if (env.NODE_ENV === "production" && !args.includes("--confirm-production")) {
    throw new Error("Refusing production observation command without --confirm-production.");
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
    if (rollbackId) {
      const rb = await rollbackObservationImport(rollbackId);
      console.log(JSON.stringify({ dbName, ...rb }, null, 2));
      return;
    }

    if (exportFile) {
      const safeOut = path.resolve(process.cwd(), exportFile);
      const cursor = StationDemandObservationModel.find({
        dataMode: targetMode === "REAL" ? { $in: ["LIVE", "HISTORICAL"] } : "SIMULATED",
      })
        .sort({ windowStartUtc: 1, stationCode: 1 })
        .lean()
        .cursor();
      const lines: string[] = [];
      for await (const doc of cursor) {
        lines.push(JSON.stringify(doc));
      }
      fs.writeFileSync(safeOut, lines.join("\n"), "utf-8");
      console.log(JSON.stringify({ dbName, exportedRows: lines.length, path: safeOut }, null, 2));
      return;
    }

    if (!inputFile) {
      throw new Error("Provide --file <json|csv>, --export <ndjson>, or --rollback <importRunId>.");
    }
    const resolved = path.resolve(process.cwd(), inputFile);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Input file not found: ${resolved}`);
    }
    const raw = fs.readFileSync(resolved, "utf-8");
    const rows = resolved.endsWith(".csv")
      ? parseCsvRows(raw)
      : (JSON.parse(raw) as Array<Record<string, unknown>>);

    const summary = await runObservationImport({
      rows,
      apply,
      targetMode,
    });
    console.log(JSON.stringify({ dbName, ...summary }, null, 2));
  } finally {
    await disconnectDatabase();
  }
}

const isDirectCli =
  process.argv[1] &&
  process.argv[1].toLowerCase().includes("manage-demand-observations");
if (isDirectCli) {
  void main().catch((err) => {
    console.error("Demand observation CLI failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
