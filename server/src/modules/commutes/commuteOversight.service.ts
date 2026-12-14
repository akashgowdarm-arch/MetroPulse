import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import { CommuteJobLeaseModel } from "../../models/CommuteJobLease.model.js";
import { CommuteOccurrenceModel } from "../../models/CommuteOccurrence.model.js";
import { CommutePolicyVersionModel } from "../../models/CommutePolicyVersion.model.js";
import { ScheduledCommuteModel } from "../../models/ScheduledCommute.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import { evaluateRealCommuteGate, getOrCreateActiveCommutePolicy } from "./commutePolicy.service.js";
import { runCommuteSchedulerTick } from "./commuteLifecycle.service.js";

/**
 * Computes privacy-safe aggregate future demand signals from upcoming recurring commute occurrences.
 * Explicitly enforces k-anonymity cohort bucketing (cohorts < 2 suppressed from granular peak flags),
 * never writes to StationDemandObservations, and keeps waitEstimate unavailable until Phase 11/15 pilot data.
 */
export async function getScheduledCommuteDemandSignal(params: {
  stationCode?: string;
  horizonHours?: number;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const gate = await evaluateRealCommuteGate();
  const horizonHours = Math.min(Math.max(params.horizonHours ?? 24, 1), 168);
  const untilUtc = new Date(nowUtc.getTime() + horizonHours * 3600_000);

  const match: Record<string, unknown> = {
    dataMode: gate.effectiveMode,
    active: true,
    status: { $in: ["planned", "review_available", "consented", "handoff_pending", "handed_off"] },
    desiredDepartureUtc: { $gte: nowUtc, $lte: untilUtc },
  };
  if (params.stationCode) {
    match.stationCode = params.stationCode.trim().toUpperCase();
  }

  const rows = await CommuteOccurrenceModel.aggregate([
    { $match: match },
    {
      $project: {
        stationCode: 1,
        pickupZoneCode: 1,
        direction: 1,
        status: 1,
        perOccurrenceConsentGranted: 1,
        partySize: 1,
        ridePreference: 1,
        bucketStartMs: {
          $subtract: [
            { $toLong: "$desiredDepartureUtc" },
            { $mod: [{ $toLong: "$desiredDepartureUtc" }, 1800000] },
          ],
        },
      },
    },
    {
      $group: {
        _id: {
          stationCode: "$stationCode",
          pickupZoneCode: "$pickupZoneCode",
          direction: "$direction",
          bucketStartMs: "$bucketStartMs",
        },
        uniqueOccurrenceCount: { $sum: 1 },
        totalPartySeatsRequested: { $sum: "$partySize" },
        consentedOccurrenceCount: {
          $sum: { $cond: ["$perOccurrenceConsentGranted", 1, 0] },
        },
        sharingOptInCount: {
          $sum: { $cond: [{ $in: ["$ridePreference", ["shared", "either"]] }, 1, 0] },
        },
      },
    },
    { $sort: { "_id.bucketStartMs": 1, "_id.stationCode": 1 } },
    { $limit: 60 },
  ]);

  const buckets = rows.map((r) => {
    const bucketUtc = new Date(r._id.bucketStartMs).toISOString();
    const cohortSufficient = r.uniqueOccurrenceCount >= 2;
    return {
      stationCode: r._id.stationCode as string,
      pickupZoneCode: r._id.pickupZoneCode as string,
      direction: r._id.direction as string,
      windowStartUtc: bucketUtc,
      cohortPrivacyStatus: cohortSufficient ? "aggregated" : "low_cohort_suppressed",
      uniqueOccurrenceCount: cohortSufficient ? r.uniqueOccurrenceCount : null,
      totalPartySeatsRequested: cohortSufficient ? r.totalPartySeatsRequested : null,
      consentedOccurrenceCount: cohortSufficient ? r.consentedOccurrenceCount : null,
      sharingOptInCount: cohortSufficient ? r.sharingOptInCount : null,
      waitEstimateAvailable: false,
      waitEstimateSeconds: null,
    };
  });

  return {
    dataMode: gate.effectiveMode,
    isSimulated: gate.effectiveMode !== "REAL",
    provenance: "SCHEDULED_INTENT_SIGNAL",
    targetDemandUnit: "distinct_commute_occurrences",
    generatedAtUtc: nowUtc.toISOString(),
    horizonHours,
    totalUpcomingOccurrences: rows.reduce((s, r) => s + r.uniqueOccurrenceCount, 0),
    buckets,
    disclaimer:
      "Aggregate recurring intent signal only (cohorts <2 masked for commuter privacy). Preferences may skip or expire and are NOT confirmed rides, real demand observations, or driver earnings.",
  };
}

export async function getDriverUpcomingCommuteContext(stationCode?: string) {
  const signal = await getScheduledCommuteDemandSignal({ stationCode, horizonHours: 24 });
  return {
    ...signal,
    earningsNotice:
      "SIMULATED planning outlook only: no guaranteed pickups, fares, or earnings. Wait for actionable Phase 8 offers in your positioning cockpit.",
  };
}

export async function getOperatorCommuteOverview(operatorId: string) {
  const signal = await getScheduledCommuteDemandSignal({ horizonHours: 48 });
  return {
    operatorId,
    ...signal,
    notice:
      "Organization-safe aggregate upcoming commute windows only; no personal commuter calendars, institutional billing, or peer fleet allocations.",
  };
}

export async function getAdminCommuteDiagnostics(nowUtc: Date = new Date()) {
  const [policy, gate, lease, templateStats, occStats, errorSamples, signal] = await Promise.all([
    getOrCreateActiveCommutePolicy("SIMULATED"),
    evaluateRealCommuteGate(),
    CommuteJobLeaseModel.findOne({ jobKey: "commute_scheduler_tick" }).lean(),
    ScheduledCommuteModel.aggregate([
      { $group: { _id: { status: "$status", direction: "$direction" }, count: { $sum: 1 } } },
    ]),
    CommuteOccurrenceModel.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    CommuteOccurrenceModel.find({ lastErrorCode: { $ne: null } })
      .sort({ updatedAt: -1 })
      .limit(15)
      .select("occurrenceCode stationCode status retryCount lastErrorCode lastErrorNote updatedAt")
      .lean(),
    getScheduledCommuteDemandSignal({ horizonHours: 48, nowUtc }),
  ]);

  return {
    policy,
    gate,
    schedulerHealth: {
      workerIntervalSeconds: env.COMMUTE_WORKER_INTERVAL_SECONDS,
      workerActiveInCurrentEnv: env.NODE_ENV !== "test",
      lease: lease
        ? {
            status: lease.status,
            attemptCount: lease.attemptCount,
            lastRunAtUtc: lease.lastRunAtUtc ?? null,
            lastSuccessAtUtc: lease.lastSuccessAtUtc ?? null,
            lastResultSummary: lease.lastResultSummary ?? null,
            lastErrorCode: lease.lastErrorCode ?? null,
          }
        : null,
    },
    templateBreakdown: templateStats.map((t) => ({
      status: t._id.status,
      direction: t._id.direction,
      count: t.count,
    })),
    occurrenceBreakdown: occStats.map((o) => ({
      status: o._id,
      count: o.count,
    })),
    recentErrors: errorSamples.map((e) => ({
      occurrenceCode: e.occurrenceCode,
      stationCode: e.stationCode,
      status: e.status,
      retryCount: e.retryCount,
      lastErrorCode: e.lastErrorCode,
      lastErrorNote: e.lastErrorNote,
      updatedAt: e.updatedAt,
    })),
    upcomingSignalSummary: {
      totalUpcomingOccurrences: signal.totalUpcomingOccurrences,
      bucketCount: signal.buckets.length,
    },
  };
}

export async function adminReconcileCommutes(params: {
  adminUserId: string;
  reason: string;
  dryRun?: boolean;
  correlationId?: string;
}) {
  if (!params.reason || params.reason.trim().length < 5) {
    throw new AppError("Audit reason (>= 5 characters) is required.", 400, "REASON_REQUIRED");
  }
  const summary = await runCommuteSchedulerTick({
    dryRun: Boolean(params.dryRun),
  });
  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: params.dryRun ? "ADMIN_COMMUTE_RECONCILE_DRY_RUN" : "ADMIN_COMMUTE_RECONCILED",
    targetResource: "CommuteJobLeases",
    targetId: "commute_scheduler_tick",
    safeMetadata: { ...summary, dryRun: Boolean(params.dryRun), reason: params.reason },
    correlationId: params.correlationId,
    result: "success",
  });
  return { dryRun: Boolean(params.dryRun), summary };
}

export async function adminUpdateCommutePolicy(params: {
  adminUserId: string;
  updates: {
    defaultHorizonDays?: number;
    maxTemplateValidityDays?: number;
    matchingLeadMinutes?: number;
    dispatchLeadMinutes?: number;
    occurrenceReviewTtlMinutes?: number;
    reminderLeadMinutes?: number;
    maxWorkerRetries?: number;
    workerBatchSize?: number;
    allowRealOperationalCommutes?: boolean;
    reason: string;
  };
  correlationId?: string;
}) {
  const current = await getOrCreateActiveCommutePolicy("SIMULATED");
  if (params.updates.allowRealOperationalCommutes === true) {
    const gate = await evaluateRealCommuteGate(current);
    if (gate.blockingReasons.some((b) => !b.includes("CommutePolicyVersion"))) {
      throw new AppError(
        `Cannot enable REAL commutes while upstream release blockers exist: ${gate.blockingReasons[0]}`,
        409,
        "REAL_COMMUTE_BLOCKED"
      );
    }
  }

  const count = await CommutePolicyVersionModel.countDocuments();
  await CommutePolicyVersionModel.updateMany(
    { dataMode: "SIMULATED", status: "active" },
    { $set: { status: "archived" } }
  );
  const created = await CommutePolicyVersionModel.create({
    versionTag: `commute-policy-sim-v1.${count}`,
    dataMode: "SIMULATED",
    status: "active",
    allowRealOperationalCommutes:
      params.updates.allowRealOperationalCommutes ?? current.allowRealOperationalCommutes,
    defaultHorizonDays: params.updates.defaultHorizonDays ?? current.defaultHorizonDays,
    maxHorizonDays: current.maxHorizonDays,
    maxTemplateValidityDays:
      params.updates.maxTemplateValidityDays ?? current.maxTemplateValidityDays,
    matchingLeadMinutes: params.updates.matchingLeadMinutes ?? current.matchingLeadMinutes,
    dispatchLeadMinutes: params.updates.dispatchLeadMinutes ?? current.dispatchLeadMinutes,
    occurrenceReviewTtlMinutes:
      params.updates.occurrenceReviewTtlMinutes ?? current.occurrenceReviewTtlMinutes,
    reminderLeadMinutes: params.updates.reminderLeadMinutes ?? current.reminderLeadMinutes,
    maxWorkerRetries: params.updates.maxWorkerRetries ?? current.maxWorkerRetries,
    workerBatchSize: params.updates.workerBatchSize ?? current.workerBatchSize,
    workerLeaseSeconds: current.workerLeaseSeconds,
    reverseDirectionMode: current.reverseDirectionMode,
    supportedTimezones: current.supportedTimezones,
    updatedByAdminId: params.adminUserId,
    updateReason: params.updates.reason,
  });

  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: "ADMIN_COMMUTE_POLICY_UPDATED",
    targetResource: "CommutePolicyVersions",
    targetId: String(created._id),
    safeMetadata: {
      versionTag: created.versionTag,
      reason: params.updates.reason,
    },
    correlationId: params.correlationId,
    result: "success",
  });

  return {
    policy: created,
    gate: await evaluateRealCommuteGate(created),
    notice:
      "Policy updates apply strictly to newly materialized or unconsented future occurrences; prior consented/dispatched journeys retain original version.",
  };
}

export async function getPhase10HandoffContract() {
  const [policy, gate] = await Promise.all([
    getOrCreateActiveCommutePolicy("SIMULATED"),
    evaluateRealCommuteGate(),
  ]);
  return {
    contractVersion: "phase9-to-phase10/v1",
    phaseProduced: 9,
    phaseConsumedBy: 10,
    purpose:
      "Versioned contract exposing upcoming recurring CommuteOccurrences, affected stations/zones/windows, provenance, consent review gates, and safe re-review/cancellation hooks for Phase 10 Disruption-Aware Mobility.",
    dataMode: gate.effectiveMode,
    realOperationalEnabled: gate.realOperationalEnabled,
    policyVersion: policy.versionTag,
    upcomingOccurrenceHookFields: [
      "occurrenceCode",
      "scheduledCommuteId",
      "templateVersionGenerated",
      "stationCode",
      "pickupZoneCode",
      "direction",
      "desiredDepartureUtc",
      "windowStartUtc",
      "windowEndUtc",
      "status",
      "dataMode",
    ],
    disruptionSafetyRules: [
      "Disruption alerts MAY flag an occurrence for passenger re-review or safe cancellation via Notification + review_available invalidation.",
      "Phase 10 disruption recommendations MUST require explicit per-occurrence passenger review/consent — NEVER silently re-route, silently reprice, or dispatch vehicles.",
      "StationDemandObservations REAL partitions remain strictly isolated from SIMULATED commute intent projections.",
    ],
  };
}
