import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { SafetyAssistanceEventModel } from "../../models/SafetyAssistanceEvent.model.js";
import { SafetyDeliveryModel } from "../../models/SafetyDelivery.model.js";
import { SafetyJobLeaseModel } from "../../models/SafetyJobLease.model.js";
import { SafetyReportModel } from "../../models/SafetyReport.model.js";
import { TripShareGrantModel } from "../../models/TripShareGrant.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { emitToUser } from "../../sockets/index.js";
import { evaluateExternalSafetyGate } from "./safetyPolicy.service.js";

const WORKER_JOB_KEY = "safety_lifecycle_worker";

export async function runSafetyReconciliationSweep(params: {
  dryRun?: boolean;
  actorUserId?: string | null;
  correlationId?: string;
  nowUtc?: Date;
} = {}) {
  const nowUtc = params.nowUtc ?? new Date();
  const dryRun = params.dryRun !== false;

  const [expiredGrantsCandidates, graceExpiredCandidates, expiredDeliveryCandidates] =
    await Promise.all([
      TripShareGrantModel.find({
        active: true,
        status: "active",
        expiresAtUtc: { $lte: nowUtc },
      })
        .select("_id ownerUserId rideId")
        .sort({_id:1}).limit(env.SAFETY_WORKER_BATCH_SIZE).lean(),
      TripShareGrantModel.find({
        active: true,
        status: "active",
        terminalGraceEndsAtUtc: { $ne: null, $lte: nowUtc },
      })
        .select("_id ownerUserId rideId")
        .sort({_id:1}).limit(env.SAFETY_WORKER_BATCH_SIZE).lean(),
      SafetyDeliveryModel.find({
        status: { $in: ["queued", "simulated", "local_only"] },
        expiresAtUtc: { $lte: nowUtc },
      })
        .select("_id")
        .sort({_id:1}).limit(env.SAFETY_WORKER_BATCH_SIZE).lean(),
    ]);

  let expiredGrants = 0;
  let terminatedGrace = 0;
  let expiredDeliveries = 0;

  if (!dryRun) {
    if (expiredGrantsCandidates.length > 0) {
      const res = await TripShareGrantModel.updateMany(
        { _id: { $in: expiredGrantsCandidates.map((g) => g._id) }, status: "active" },
        { $set: { status: "expired", active: false }, $inc: { version: 1 } }
      );
      expiredGrants = res.modifiedCount;
      for (const uid of new Set(expiredGrantsCandidates.map((g) => String(g.ownerUserId)))) {
        emitToUser(uid, "safety.share.updated", {
          status: "expired",
          atUtc: nowUtc.toISOString(),
        });
      }
    }

    if (graceExpiredCandidates.length > 0) {
      const res = await TripShareGrantModel.updateMany(
        { _id: { $in: graceExpiredCandidates.map((g) => g._id) }, status: "active" },
        {
          $set: {
            status: "terminated",
            active: false,
            terminatedAtUtc: nowUtc,
            terminatedReason: "Post-completion share grace window elapsed.",
          },
          $inc: { version: 1 },
        }
      );
      terminatedGrace = res.modifiedCount;
      for (const uid of new Set(graceExpiredCandidates.map((g) => String(g.ownerUserId)))) {
        emitToUser(uid, "safety.share.updated", {
          status: "terminated",
          atUtc: nowUtc.toISOString(),
        });
      }
    }

    if (expiredDeliveryCandidates.length > 0) {
      const res = await SafetyDeliveryModel.updateMany(
        { _id: { $in: expiredDeliveryCandidates.map((d) => d._id) }, status:{$in:["queued","simulated","local_only"]} },
        { $set: { status: "expired" } }
      );
      expiredDeliveries = res.modifiedCount;
    }

    if (params.actorUserId) {
      await recordAuditLog({
        actorUserId: params.actorUserId,
        actorRole: "admin",
        actionType: "ADMIN_SAFETY_RECONCILED",
        targetResource: "TripShareGrants",
        targetId: "batch",
        safeMetadata: { expiredGrants, terminatedGrace, expiredDeliveries },
        correlationId: params.correlationId,
        result: "success",
      });
    }
  } else {
    expiredGrants = expiredGrantsCandidates.length;
    terminatedGrace = graceExpiredCandidates.length;
    expiredDeliveries = expiredDeliveryCandidates.length;
  }

  return {
    dryRun,
    atUtc: nowUtc.toISOString(),
    expiredGrants,
    terminatedGrace,
    expiredDeliveries,
  };
}

export async function runSafetyWorkerTick(nowUtc: Date = new Date()) {
  const ownerToken = `safety-worker-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;
  const leaseUntil = new Date(nowUtc.getTime() + env.SAFETY_WORKER_LEASE_SECONDS * 1000);

  let lease = null;
  try {
    lease = await SafetyJobLeaseModel.findOneAndUpdate(
      {
        jobKey: WORKER_JOB_KEY,
        $or: [{ leaseExpiresAtUtc: { $lte: nowUtc } }, { ownerToken }],
      },
      {
        $set: {
          ownerToken,
          leaseExpiresAtUtc: leaseUntil,
          lastHeartbeatAtUtc: nowUtc,
        },
        $inc: { version: 1 },
      },
      { new: true }
    );

    if (!lease) {
      const exists = await SafetyJobLeaseModel.exists({ jobKey: WORKER_JOB_KEY });
      if (!exists) {
        try {
          lease = await SafetyJobLeaseModel.create({
            jobKey: WORKER_JOB_KEY,
            ownerToken,
            leaseExpiresAtUtc: leaseUntil,
            lastHeartbeatAtUtc: nowUtc,
          });
        } catch (err) {
          if ((err as { code?: number } | null)?.code !== 11000) throw err;
          return { acquired: false, skipped: true };
        }
      } else {
        return { acquired: false, skipped: true };
      }
    }

    const result = await runSafetyReconciliationSweep({ dryRun: false, nowUtc });
    await SafetyJobLeaseModel.updateOne(
      { jobKey: WORKER_JOB_KEY, ownerToken },
      {
        $set: {
          lastRunAtUtc: nowUtc,
          lastExpiredGrants: result.expiredGrants,
          lastTerminatedGrace: result.terminatedGrace,
          lastExpiredDeliveries: result.expiredDeliveries,
          leaseExpiresAtUtc: new Date(nowUtc.getTime() + 1000),
        },
      }
    );
    return { acquired: true, skipped: false, ...result };
  } catch (err) {
    logger.warn({ err: String(err) }, "Safety reconciliation worker tick warning");
    return { acquired: false, skipped: true };
  }
}

export function startSafetyWorker(): () => void {
  if (env.NODE_ENV === "test") {
    return () => undefined;
  }
  const intervalMs = Math.max(10, env.SAFETY_WORKER_INTERVAL_SECONDS) * 1000;
  const timer = setInterval(() => {
    void runSafetyWorkerTick().catch(() => undefined);
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

export async function getAdminSafetyReadiness() {
  const [gate, activeShares, openReports, recordedAssistance, lease] = await Promise.all([
    evaluateExternalSafetyGate(),
    TripShareGrantModel.countDocuments({ active: true, status: "active" }),
    SafetyReportModel.countDocuments({
      status: { $in: ["submitted", "under_review", "awaiting_information"] },
    }),
    SafetyAssistanceEventModel.countDocuments({}),
    SafetyJobLeaseModel.findOne({ jobKey: WORKER_JOB_KEY }).lean(),
  ]);

  return {
    gate,
    counts: {
      activeShares,
      openReports,
      recordedAssistance,
    },
    workerLease: lease
      ? {
          jobKey: lease.jobKey,
          lastRunAtUtc: lease.lastRunAtUtc ?? null,
          lastExpiredGrants: lease.lastExpiredGrants,
          lastTerminatedGrace: lease.lastTerminatedGrace,
          lastExpiredDeliveries: lease.lastExpiredDeliveries,
        }
      : null,
  };
}
