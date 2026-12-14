import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { AnalyticsJobLeaseModel } from "../../models/AnalyticsJobLease.model.js";
import { AnalyticsReconciliationRunModel } from "../../models/AnalyticsReconciliationRun.model.js";
import { AnalyticsRollupModel } from "../../models/AnalyticsRollup.model.js";
import { DriverProfileModel } from "../../models/DriverProfile.model.js";
import { MobilityOperatorModel } from "../../models/MobilityOperator.model.js";
import { emitToOperator, emitToRole, emitToUser } from "../../sockets/index.js";
import { recordAuditLog } from "../../services/audit.service.js";
import {
  ANALYTICS_DEFINITION_VERSION,
  ensureMetricDefinitionsSynced,
  resolveAnalyticsWindow,
} from "./metricDictionary.service.js";
import {
  reduceDriverAvailabilityAndUtilization,
  reduceEstimatedFareActivity,
  reduceForecastEvaluation,
  reduceReliabilityAndPoolingMetrics,
  splitWindowByIstDay,
} from "./analyticsReducers.service.js";
import {
  type AnalyticsDataMode,
  loadDriverDataset,
  loadOperatorDataset,
  loadSystemDataset,
  recordQualityIssues,
} from "./analyticsIngestion.service.js";

const ANALYTICS_JOB_KEY = "phase11_analytics_rollup_worker";

export function buildRollupCanonicalKey(params: {
  metricVersion: string;
  scopeType: "driver" | "operator" | "system" | "station";
  scopeId: string;
  dataMode: AnalyticsDataMode;
  granularity: "day" | "week";
  serviceDateIst: string;
  stationCode?: string | null;
  horizonMinutes?: number | null;
}): string {
  return [
    params.metricVersion,
    params.scopeType,
    params.scopeId,
    params.dataMode,
    params.granularity,
    params.serviceDateIst,
    params.stationCode ?? "*",
    params.horizonMinutes ? String(params.horizonMinutes) : "*",
  ].join("|");
}

async function acquireAnalyticsLease(
  ownerToken: string,
  nowUtc: Date
): Promise<{ acquired: boolean; leaseExpiresAtUtc: Date }> {
  const leaseExpiresAtUtc = new Date(
    nowUtc.getTime() + env.ANALYTICS_WORKER_LEASE_SECONDS * 1000
  );
  try {
    const res = await AnalyticsJobLeaseModel.findOneAndUpdate(
      {
        jobKey: ANALYTICS_JOB_KEY,
        $or: [
          { leaseExpiresAtUtc: { $lte: nowUtc } },
          { ownerToken },
        ],
      },
      {
        $set: {
          ownerToken,
          leaseExpiresAtUtc,
          lastHeartbeatAtUtc: nowUtc,
        },
        $setOnInsert: {
          jobKey: ANALYTICS_JOB_KEY,
          lastDirtyCount: 0,
          lastDurationMs: 0,
          retryCount: 0,
        },
        $inc: { version: 1 },
      },
      { upsert: true, new: true }
    );
    return { acquired: res.ownerToken === ownerToken, leaseExpiresAtUtc };
  } catch (err) {
    if ((err as { code?: number } | null)?.code === 11000) {
      return { acquired: false, leaseExpiresAtUtc };
    }
    throw err;
  }
}

async function releaseAnalyticsLease(
  ownerToken: string,
  stats: {
    nowUtc: Date;
    dirtyCount: number;
    durationMs: number;
    errorMsg?: string | null;
  }
): Promise<void> {
  await AnalyticsJobLeaseModel.updateOne(
    { jobKey: ANALYTICS_JOB_KEY, ownerToken },
    {
      $set: {
        leaseExpiresAtUtc: stats.nowUtc,
        lastHeartbeatAtUtc: stats.nowUtc,
        lastDirtyCount: stats.dirtyCount,
        lastDurationMs: stats.durationMs,
        ...(stats.errorMsg
          ? { lastError: stats.errorMsg.slice(0, 300) }
          : {
              lastSuccessAtUtc: stats.nowUtc,
              lastWatermarkUtc: stats.nowUtc,
              lastError: null,
              retryCount: 0,
            }),
      },
      ...(stats.errorMsg ? { $inc: { retryCount: 1, version: 1 } } : { $inc: { version: 1 } }),
    }
  );
}

async function upsertRollupIfNotStale(params: {
  canonicalKey: string;
  ownerToken: string;
  payload: {
    metricVersion: string;
    scopeType: "driver" | "operator" | "system" | "station";
    scopeId: string;
    dataMode: AnalyticsDataMode;
    provenance: "SIMULATED" | "ESTIMATED";
    granularity: "day";
    windowStartUtc: Date;
    windowEndUtc: Date;
    serviceDateIst: string;
    distinctSubjectsCount: number;
    suppressed: boolean;
    status: "available" | "partial" | "unavailable" | "suppressed";
    numerators: Record<string, number>;
    denominators: Record<string, number>;
    gauges: Record<string, number | null>;
    qualityWarnings: string[];
    sourceWatermarkUtc: Date;
    computedAtUtc: Date;
  };
}): Promise<"written" | "stale_skipped"> {
  const existing = await AnalyticsRollupModel.findOne({
    canonicalKey: params.canonicalKey,
  }).lean();
  if (
    existing &&
    new Date(existing.computedAtUtc).getTime() > params.payload.computedAtUtc.getTime()
  ) {
    return "stale_skipped";
  }

  // Fencing check: ensure caller still holds active lease when writing as background worker
  const lease = await AnalyticsJobLeaseModel.findOne({
    jobKey: ANALYTICS_JOB_KEY,
    ownerToken: params.ownerToken,
    leaseExpiresAtUtc: { $gt: new Date() },
  }).lean();
  if (!lease) {
    return "stale_skipped";
  }

  await AnalyticsRollupModel.findOneAndUpdate(
    { canonicalKey: params.canonicalKey },
    {
      $set: {
        ...params.payload,
        timezone: "Asia/Kolkata",
        corridorId: "purple-indiranagar-whitefield",
        workerOwnerToken: params.ownerToken,
      },
      $inc: { version: 1 },
    },
    { upsert: true, new: true }
  );
  return "written";
}

export async function reconcileAnalyticsWindow(params: {
  dataMode?: AnalyticsDataMode | "ALL";
  days?: number;
  startDate?: string;
  endDate?: string;
  dryRun?: boolean;
  triggerType?: "worker" | "admin_dry_run" | "admin_execute";
  triggeredByUserId?: string;
  reason?: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const t0 = Date.now();
  const dryRun = params.dryRun !== false;
  const triggerType =
    params.triggerType ?? (dryRun ? "admin_dry_run" : "admin_execute");
  const modeList: AnalyticsDataMode[] =
    params.dataMode === "SIMULATED"
      ? ["SIMULATED"]
      : params.dataMode === "REAL"
        ? ["REAL"]
        : ["SIMULATED", "REAL"];
  const window = resolveAnalyticsWindow(
    { days: params.days ?? 7, startDate: params.startDate, endDate: params.endDate },
    nowUtc
  );
  await ensureMetricDefinitionsSynced();

  const dayBuckets = splitWindowByIstDay(
    window.windowStartUtc,
    window.windowEndUtc
  ).slice(-env.ANALYTICS_WORKER_BATCH_SIZE);

  const ownerToken = `worker-${crypto.randomUUID().slice(0, 12)}`;
  let bucketsScanned = 0;
  let bucketsRecomputed = 0;
  let staleSkipped = 0;
  let qualityIssuesRecorded = 0;

  if (!dryRun) {
    const lease = await acquireAnalyticsLease(ownerToken, nowUtc);
    if (!lease.acquired) {
      const run = await AnalyticsReconciliationRunModel.create({
        runCode: `ANREC-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
        triggerType,
        triggeredByUserId: params.triggeredByUserId ?? null,
        reason: params.reason ?? "Lease held by another reconciliation worker.",
        dataMode: params.dataMode ?? "ALL",
        windowStartUtc: window.windowStartUtc,
        windowEndUtc: window.windowEndUtc,
        bucketsScanned: 0,
        bucketsRecomputed: 0,
        staleSkipped: 0,
        qualityIssuesRecorded: 0,
        durationMs: Date.now() - t0,
        status: "skipped_lease",
        createdAtUtc: nowUtc,
      });
      return { acquiredLease: false, dryRun, run };
    }
  }

  try {
    const [drivers, operators] = await Promise.all([
      DriverProfileModel.find({ verificationStatus: "approved" })
        .select("_id userId")
        .limit(100)
        .lean(),
      MobilityOperatorModel.find({
        verificationStatus: "approved",
        operationalStatus: "active",
      })
        .select("_id")
        .limit(50)
        .lean(),
    ]);

    for (const mode of modeList) {
      const provenance = mode === "SIMULATED" ? "SIMULATED" : "ESTIMATED";

      for (const bucket of dayBuckets) {
        bucketsScanned += 1;
        const sysData = await loadSystemDataset({
          dataMode: mode,
          windowStartUtc: bucket.startUtc,
          windowEndUtc: bucket.endUtc,
        });
        const act = reduceDriverAvailabilityAndUtilization({
          segments: sysData.segments,
          rides: sysData.rides,
          participants: sysData.participants,
          windowStartUtc: bucket.startUtc,
          windowEndUtc: bucket.endUtc,
          cutoffUtc: nowUtc,
        });
        const fare = reduceEstimatedFareActivity({
          rides: sysData.rides,
          coveredOnlineSeconds: act.coveredOnlineSeconds,
          windowStartUtc: bucket.startUtc,
          windowEndUtc: bucket.endUtc,
        });
        const rel = reduceReliabilityAndPoolingMetrics({
          requests: sysData.requests,
          rides: sysData.rides,
          participants: sysData.participants,
          offers: sysData.offers,
          intents: sysData.intents,
          windowStartUtc: bucket.startUtc,
          windowEndUtc: bucket.endUtc,
        });
        const fcst = reduceForecastEvaluation(sysData.forecastPairs);

        const allIssues = [...act.qualityIssues, ...fare.qualityIssues, ...rel.qualityIssues];
        if (!dryRun) {
          qualityIssuesRecorded += await recordQualityIssues(mode, allIssues, nowUtc);
          const sysKey = buildRollupCanonicalKey({
            metricVersion: ANALYTICS_DEFINITION_VERSION,
            scopeType: "system",
            scopeId: "corridor",
            dataMode: mode,
            granularity: "day",
            serviceDateIst: bucket.serviceDateIst,
          });
          const res = await upsertRollupIfNotStale({
            canonicalKey: sysKey,
            ownerToken,
            payload: {
              metricVersion: ANALYTICS_DEFINITION_VERSION,
              scopeType: "system",
              scopeId: "corridor",
              dataMode: mode,
              provenance,
              granularity: "day",
              windowStartUtc: bucket.startUtc,
              windowEndUtc: bucket.endUtc,
              serviceDateIst: bucket.serviceDateIst,
              distinctSubjectsCount: new Set(sysData.rides.map((r) => r.driverProfileId)).size,
              suppressed: false,
              status: act.availabilityCoverage === "unavailable" && rel.uniqueRideRequestsCount === 0 ? "unavailable" : "available",
              numerators: {
                coveredOnlineSeconds: act.coveredOnlineSeconds,
                occupiedSeconds: act.occupiedSeconds,
                idleSeconds: act.idleSeconds,
                completedFarePaise: fare.completedRideEstimatedFareTotalPaise,
                completedRides: rel.completedRidesCount,
                uniqueRequests: rel.uniqueRideRequestsCount,
                poolingConsentedIntents: rel.poolingConsentedIntents,
              },
              denominators: {
                coveredOnlineSeconds: act.coveredOnlineSeconds,
                matureTerminalRides: rel.completedRidesCount + rel.cancelledRidesCount + rel.interruptedRidesCount,
                matureRequests: rel.matureConfirmedRequestsCount,
                poolingEligibleIntents: rel.poolingEligibleIntents,
                forecastEvalRows: fcst.matchedEvaluationRows,
              },
              gauges: {
                utilizationRate: act.utilizationRate,
                pickupWaitMedianSeconds: rel.pickupWaitMedianSeconds,
                pickupWaitP90Seconds: rel.pickupWaitP90Seconds,
                forecastMae: fcst.mae,
              },
              qualityWarnings: allIssues.map((i) => i.summary).slice(0, 8),
              sourceWatermarkUtc: sysData.sourceWatermarkUtc,
              computedAtUtc: nowUtc,
            },
          });
          if (res === "written") bucketsRecomputed += 1;
          else staleSkipped += 1;
        }
      }

      if (!dryRun) {
        // Reconcile per-driver daily buckets across the window
        for (const drv of drivers) {
          const drvData = await loadDriverDataset({
            driverProfileId: drv._id,
            driverUserId: drv.userId,
            dataMode: mode,
            windowStartUtc: window.windowStartUtc,
            windowEndUtc: window.windowEndUtc,
          });
          for (const bucket of dayBuckets) {
            bucketsScanned += 1;
            const act = reduceDriverAvailabilityAndUtilization({
              segments: drvData.segments,
              rides: drvData.rides,
              participants: drvData.participants,
              windowStartUtc: bucket.startUtc,
              windowEndUtc: bucket.endUtc,
              cutoffUtc: nowUtc,
            });
            const fare = reduceEstimatedFareActivity({
              rides: drvData.rides,
              coveredOnlineSeconds: act.coveredOnlineSeconds,
              windowStartUtc: bucket.startUtc,
              windowEndUtc: bucket.endUtc,
            });
            if (act.coveredOnlineSeconds === 0 && fare.completedRidesCount === 0) continue;
            const key = buildRollupCanonicalKey({
              metricVersion: ANALYTICS_DEFINITION_VERSION,
              scopeType: "driver",
              scopeId: String(drv._id),
              dataMode: mode,
              granularity: "day",
              serviceDateIst: bucket.serviceDateIst,
            });
            const res = await upsertRollupIfNotStale({
              canonicalKey: key,
              ownerToken,
              payload: {
                metricVersion: ANALYTICS_DEFINITION_VERSION,
                scopeType: "driver",
                scopeId: String(drv._id),
                dataMode: mode,
                provenance,
                granularity: "day",
                windowStartUtc: bucket.startUtc,
                windowEndUtc: bucket.endUtc,
                serviceDateIst: bucket.serviceDateIst,
                distinctSubjectsCount: 1,
                suppressed: false,
                status: act.availabilityCoverage === "covered" ? "available" : "partial",
                numerators: {
                  coveredOnlineSeconds: act.coveredOnlineSeconds,
                  occupiedSeconds: act.occupiedSeconds,
                  idleSeconds: act.idleSeconds,
                  completedFarePaise: fare.completedRideEstimatedFareTotalPaise,
                  completedRides: fare.completedRidesCount,
                },
                denominators: {
                  coveredOnlineSeconds: act.coveredOnlineSeconds,
                  completedRidesWithFare: fare.completedRidesWithValidFareCount,
                },
                gauges: {
                  utilizationRate: act.utilizationRate,
                },
                qualityWarnings: [],
                sourceWatermarkUtc: drvData.sourceWatermarkUtc,
                computedAtUtc: nowUtc,
              },
            });
            if (res === "written") bucketsRecomputed += 1;
            else staleSkipped += 1;
          }
          emitToUser(String(drv.userId), "analytics.updated", {
            scopeType: "driver",
            dataMode: mode,
            windowStartUtc: window.windowStartUtc.toISOString(),
            computedAtUtc: nowUtc.toISOString(),
          });
        }

        // Reconcile per-operator daily buckets cleanly
        for (const op of operators) {
          const { dataset: opData, attributedDriverProfileIds } =
            await loadOperatorDataset({
              operatorId: op._id,
              dataMode: mode,
              windowStartUtc: window.windowStartUtc,
              windowEndUtc: window.windowEndUtc,
            });
          for (const bucket of dayBuckets) {
            bucketsScanned += 1;
            const act = reduceDriverAvailabilityAndUtilization({
              segments: opData.segments,
              rides: opData.rides,
              participants: opData.participants,
              windowStartUtc: bucket.startUtc,
              windowEndUtc: bucket.endUtc,
              cutoffUtc: nowUtc,
            });
            const fare = reduceEstimatedFareActivity({
              rides: opData.rides,
              coveredOnlineSeconds: act.coveredOnlineSeconds,
              windowStartUtc: bucket.startUtc,
              windowEndUtc: bucket.endUtc,
            });
            if (act.coveredOnlineSeconds === 0 && fare.completedRidesCount === 0) continue;
            const key = buildRollupCanonicalKey({
              metricVersion: ANALYTICS_DEFINITION_VERSION,
              scopeType: "operator",
              scopeId: String(op._id),
              dataMode: mode,
              granularity: "day",
              serviceDateIst: bucket.serviceDateIst,
            });
            const res = await upsertRollupIfNotStale({
              canonicalKey: key,
              ownerToken,
              payload: {
                metricVersion: ANALYTICS_DEFINITION_VERSION,
                scopeType: "operator",
                scopeId: String(op._id),
                dataMode: mode,
                provenance,
                granularity: "day",
                windowStartUtc: bucket.startUtc,
                windowEndUtc: bucket.endUtc,
                serviceDateIst: bucket.serviceDateIst,
                distinctSubjectsCount: attributedDriverProfileIds.length,
                suppressed: false,
                status: act.availabilityCoverage === "covered" ? "available" : "partial",
                numerators: {
                  coveredOnlineSeconds: act.coveredOnlineSeconds,
                  occupiedSeconds: act.occupiedSeconds,
                  idleSeconds: act.idleSeconds,
                  completedFarePaise: fare.completedRideEstimatedFareTotalPaise,
                  completedRides: fare.completedRidesCount,
                },
                denominators: {
                  coveredOnlineSeconds: act.coveredOnlineSeconds,
                  completedRidesWithFare: fare.completedRidesWithValidFareCount,
                },
                gauges: {
                  utilizationRate: act.utilizationRate,
                },
                qualityWarnings: [],
                sourceWatermarkUtc: opData.sourceWatermarkUtc,
                computedAtUtc: nowUtc,
              },
            });
            if (res === "written") bucketsRecomputed += 1;
            else staleSkipped += 1;
          }
          emitToOperator(String(op._id), "analytics.updated", {
            scopeType: "operator",
            operatorId: String(op._id),
            dataMode: mode,
            windowStartUtc: window.windowStartUtc.toISOString(),
            computedAtUtc: nowUtc.toISOString(),
          });
        }
      }
    }

    const durationMs = Date.now() - t0;
    if (!dryRun) {
      await releaseAnalyticsLease(ownerToken, {
        nowUtc,
        dirtyCount: bucketsRecomputed,
        durationMs,
      });
      emitToRole("admin", "analytics.updated", {
        scopeType: "system",
        dataMode: params.dataMode ?? "ALL",
        computedAtUtc: nowUtc.toISOString(),
      });
    }

    const run = await AnalyticsReconciliationRunModel.create({
      runCode: `ANREC-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
      triggerType,
      triggeredByUserId: params.triggeredByUserId ?? null,
      reason: params.reason ?? (dryRun ? "Dry-run preview" : "Executed reconciliation"),
      dataMode: params.dataMode ?? "ALL",
      windowStartUtc: window.windowStartUtc,
      windowEndUtc: window.windowEndUtc,
      bucketsScanned,
      bucketsRecomputed,
      staleSkipped,
      qualityIssuesRecorded,
      durationMs,
      status: dryRun ? "dry_run_preview" : "completed",
      createdAtUtc: nowUtc,
    });

    if (params.triggeredByUserId) {
      await recordAuditLog({
        actorUserId: params.triggeredByUserId,
        actorRole: "admin",
        actionType: dryRun
          ? "ANALYTICS_RECONCILE_DRY_RUN"
          : "ANALYTICS_RECONCILE_EXECUTED",
        targetResource: "AnalyticsRollups",
        targetId: run.runCode,
        safeMetadata: {
          dataMode: params.dataMode ?? "ALL",
          bucketsScanned,
          bucketsRecomputed,
          staleSkipped,
          dryRun,
        },
        result: "success",
      });
    }

    return { acquiredLease: true, dryRun, run };
  } catch (err) {
    if (!dryRun) {
      await releaseAnalyticsLease(ownerToken, {
        nowUtc,
        dirtyCount: bucketsRecomputed,
        durationMs: Date.now() - t0,
        errorMsg: String(err),
      }).catch(() => undefined);
    }
    throw err;
  }
}

export async function runAnalyticsWorkerTick() {
  return reconcileAnalyticsWindow({
    dataMode: "ALL",
    days: 7,
    dryRun: false,
    triggerType: "worker",
    reason: "Scheduled Phase 11 bounded daily rollup tick",
  });
}

export function startAnalyticsWorker(): () => void {
  const intervalMs = env.ANALYTICS_WORKER_INTERVAL_SECONDS * 1000;
  const timer = setInterval(() => {
    void runAnalyticsWorkerTick().catch(() => undefined);
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
