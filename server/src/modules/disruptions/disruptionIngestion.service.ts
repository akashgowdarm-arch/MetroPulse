import crypto from "node:crypto";
import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { DisruptionRevisionModel } from "../../models/DisruptionRevision.model.js";
import {
  DisruptionSourceModel,
  type IDisruptionSource,
} from "../../models/DisruptionSource.model.js";
import {
  ServiceDisruptionModel,
  type DisruptionLifecycleState,
  type DisruptionVerificationStatus,
  type IServiceDisruption,
} from "../../models/ServiceDisruption.model.js";
import { recordAuditLog } from "../../services/audit.service.js";
import {
  AuthorizedFeedAdapter,
  DeterministicSimulationProvider,
  computeDisruptionContentFingerprint,
  mapUpstreamIncidentType,
  validateAllowlistedHttpsUrl,
  type NormalizedDisruptionEventInput,
} from "./disruptionProviders.js";
import {
  ensureDefaultDisruptionSources,
  getOrCreateActiveDisruptionPolicy,
} from "./disruptionPolicy.service.js";
import { emitToRole } from "../../sockets/index.js";

const VALID_LIFECYCLE_TRANSITIONS = new Map<
  DisruptionLifecycleState,
  Set<DisruptionLifecycleState>
>([
  ["draft", new Set(["pending_review", "published", "withdrawn"])],
  ["pending_review", new Set(["published", "withdrawn", "superseded"])],
  ["published", new Set(["resolved", "expired", "withdrawn", "superseded"])],
  ["resolved", new Set(["superseded"])],
  ["expired", new Set(["resolved", "superseded", "withdrawn"])],
  ["withdrawn", new Set()],
  ["superseded", new Set()],
]);

function generateDisruptionCode(): string {
  return `DSP-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

function buildSnapshotDigest(doc: IServiceDisruption): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        disruptionCode: doc.disruptionCode,
        lifecycleState: doc.lifecycleState,
        verificationStatus: doc.verificationStatus,
        incidentType: doc.incidentType,
        affectedStationCodes: [...doc.affectedStationCodes].sort(),
        restrictedPickupZoneCodes: [...doc.restrictedPickupZoneCodes].sort(),
        effectiveStartUtc: doc.effectiveStartUtc.toISOString(),
        effectiveEndUtc: doc.effectiveEndUtc ? doc.effectiveEndUtc.toISOString() : null,
        version: doc.version,
      })
    )
    .digest("hex")
    .slice(0, 32);
}

async function appendRevision(params: {
  doc: IServiceDisruption;
  changeType:
    | "ingested"
    | "updated"
    | "reviewed"
    | "published"
    | "resolved"
    | "expired"
    | "withdrawn"
    | "superseded"
    | "conflict_resolved";
  changedFields: string[];
  actorUserId?: string | mongoose.Types.ObjectId | null;
  actorRole: string;
  reason: string;
}) {
  try {
    await DisruptionRevisionModel.create({
      disruptionId: params.doc._id,
      disruptionCode: params.doc.disruptionCode,
      revisionNumber: params.doc.version,
      lifecycleState: params.doc.lifecycleState,
      verificationStatus: params.doc.verificationStatus,
      changeType: params.changeType,
      changedFields: params.changedFields,
      actorUserId: params.actorUserId ?? null,
      actorRole: params.actorRole,
      reason: sanitizePlainText(params.reason).slice(0, 380),
      snapshotDigest: buildSnapshotDigest(params.doc),
    });
  } catch (err: unknown) {
    if ((err as { code?: number })?.code !== 11000) throw err;
  }
}

async function detectAndLinkConflicts(
  doc: IServiceDisruption
): Promise<{ conflictDetected: boolean; reason: string | null }> {
  const overlapping = await ServiceDisruptionModel.find({
    _id: { $ne: doc._id },
    dataMode: doc.dataMode,
    corridorId: doc.corridorId,
    lifecycleState: { $in: ["published", "pending_review"] },
    affectedStationCodes: { $in: doc.affectedStationCodes },
  });

  const conflicting: IServiceDisruption[] = [];
  for (const other of overlapping) {
    if (other.sourceKey === doc.sourceKey) continue;
    const isResumedVsClosure =
      (doc.incidentType === "service_resumed" &&
        ["station_closed", "segment_closed", "partial_suspension"].includes(
          other.incidentType
        )) ||
      (other.incidentType === "service_resumed" &&
        ["station_closed", "segment_closed", "partial_suspension"].includes(
          doc.incidentType
        ));
    const isUnknownVsSevere =
      (doc.incidentType === "unknown" && other.estimatedImpactLevel === "critical") ||
      (other.incidentType === "unknown" && doc.estimatedImpactLevel === "critical");

    if (isResumedVsClosure || isUnknownVsSevere) {
      conflicting.push(other);
    }
  }

  if (conflicting.length === 0) {
    return { conflictDetected: false, reason: null };
  }

  const reason = `Conflicting notice vs ${conflicting.map((c) => `${c.disruptionCode}(${c.sourceKey}:${c.incidentType})`).join(", ")}; requires administrator resolution.`;
  doc.conflictFlag = true;
  doc.conflictReason = reason.slice(0, 290);
  doc.conflictingDisruptionIds = conflicting.map((c) => c._id);
  await doc.save();

  for (const other of conflicting) {
    await ServiceDisruptionModel.updateOne(
      { _id: other._id },
      {
        $set: {
          conflictFlag: true,
          conflictReason: `Conflicting notice vs ${doc.disruptionCode}(${doc.sourceKey}:${doc.incidentType}).`.slice(
            0,
            290
          ),
        },
        $addToSet: { conflictingDisruptionIds: doc._id },
      }
    );
  }
  return { conflictDetected: true, reason };
}

export async function ingestNormalizedDisruptionEvent(params: {
  source: IDisruptionSource;
  event: NormalizedDisruptionEventInput;
  dataMode: "SIMULATED" | "REAL";
  provenance: "LIVE" | "SCHEDULED" | "ESTIMATED" | "HISTORICAL" | "SIMULATED";
  initialLifecycleState: DisruptionLifecycleState;
  verificationStatus: DisruptionVerificationStatus;
  actorUserId?: string | null;
  actorRole?: string;
  nowUtc?: Date;
}): Promise<{
  action: "created" | "updated" | "deduplicated" | "resurrection_blocked";
  disruption: IServiceDisruption;
  conflictDetected: boolean;
}> {
  const nowUtc = params.nowUtc ?? new Date();
  const ev = params.event;

  if (ev.effectiveEndUtc && ev.effectiveEndUtc.getTime() <= ev.effectiveStartUtc.getTime()) {
    throw new AppError(
      "effectiveEndUtc must be strictly after effectiveStartUtc.",
      400,
      "INVALID_EFFECTIVE_WINDOW"
    );
  }

  const fingerprint = computeDisruptionContentFingerprint(ev);
  const dedupKey = `${params.dataMode}:${params.source.sourceKey}:${ev.upstreamEventId || fingerprint}`;

  const existing = await ServiceDisruptionModel.findOne({
    $or: [
      { dedupKey },
      ...(ev.upstreamEventId
        ? [
            {
              dataMode: params.dataMode,
              sourceKey: params.source.sourceKey,
              upstreamEventId: ev.upstreamEventId,
            },
          ]
        : []),
    ],
  });

  if (existing) {
    // Late upstream updates must NEVER silently resurrect resolved, withdrawn, or superseded incidents
    if (["resolved", "withdrawn", "superseded"].includes(existing.lifecycleState)) {
      await ServiceDisruptionModel.updateOne(
        { _id: existing._id },
        {
          $set: {
            conflictFlag: true,
            conflictReason: `Blocked silent resurrection of ${existing.lifecycleState} incident by late upstream payload at ${nowUtc.toISOString()}.`.slice(
              0,
              290
            ),
            retrievedAtUtc: nowUtc,
          },
        }
      );
      const latest = (await ServiceDisruptionModel.findById(existing._id))!;
      return {
        action: "resurrection_blocked",
        disruption: latest,
        conflictDetected: true,
      };
    }

    if (
      existing.contentFingerprint === fingerprint &&
      existing.summaryPlainText === sanitizePlainText(ev.summaryPlainText) &&
      (existing.effectiveEndUtc?.getTime() ?? null) ===
        (ev.effectiveEndUtc?.getTime() ?? null)
    ) {
      await ServiceDisruptionModel.updateOne(
        { _id: existing._id },
        { $set: { retrievedAtUtc: nowUtc } }
      );
      return {
        action: "deduplicated",
        disruption: existing,
        conflictDetected: existing.conflictFlag,
      };
    }

    const updated = await ServiceDisruptionModel.findOneAndUpdate(
      { _id: existing._id, version: existing.version },
      {
        $set: {
          title: sanitizePlainText(ev.title),
          summaryPlainText: sanitizePlainText(ev.summaryPlainText),
          affectedStationCodes: ev.affectedStationCodes.map((s) => s.toUpperCase()),
          affectedSegments: ev.affectedSegments,
          restrictedPickupZoneCodes: ev.restrictedPickupZoneCodes.map((z) => z.toUpperCase()),
          restrictedEntranceIds: ev.restrictedEntranceIds,
          effectiveEndUtc: ev.effectiveEndUtc ?? null,
          retrievedAtUtc: nowUtc,
          contentFingerprint: fingerprint,
          uncertaintyNote: ev.uncertaintyNote ?? existing.uncertaintyNote,
          delayMinutesReported: ev.delayMinutesReported ?? existing.delayMinutesReported,
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (!updated) {
      throw new AppError(
        "Concurrent disruption modification conflict during ingestion.",
        409,
        "DISRUPTION_VERSION_CONFLICT"
      );
    }

    await appendRevision({
      doc: updated,
      changeType: "updated",
      changedFields: ["summaryPlainText", "affectedStationCodes", "effectiveEndUtc"],
      actorUserId: params.actorUserId ?? null,
      actorRole: params.actorRole ?? "system",
      reason: "Updated from source ingestion feed.",
    });
    const conflict = await detectAndLinkConflicts(updated);
    return {
      action: "updated",
      disruption: updated,
      conflictDetected: conflict.conflictDetected,
    };
  }

  const evidenceDigest = ev.evidenceExcerpt
    ? crypto.createHash("sha256").update(ev.evidenceExcerpt).digest("hex")
    : null;

  const isPublished = params.initialLifecycleState === "published";
  const created = await ServiceDisruptionModel.create({
    disruptionCode: generateDisruptionCode(),
    dataMode: params.dataMode,
    isSimulated: params.dataMode === "SIMULATED",
    provenance: params.provenance,
    verificationStatus: params.verificationStatus,
    lifecycleState: params.initialLifecycleState,
    active: isPublished,
    incidentType: ev.incidentType,
    sourceSeverityLabel: ev.sourceSeverityLabel ?? null,
    estimatedImpactLevel: ev.estimatedImpactLevel,
    corridorId: ev.corridorId,
    affectedStationCodes: ev.affectedStationCodes.map((s) => s.toUpperCase()),
    affectedSegments: ev.affectedSegments,
    restrictedPickupZoneCodes: ev.restrictedPickupZoneCodes.map((z) => z.toUpperCase()),
    restrictedEntranceIds: ev.restrictedEntranceIds,
    title: sanitizePlainText(ev.title),
    summaryPlainText: sanitizePlainText(ev.summaryPlainText),
    uncertaintyNote: ev.uncertaintyNote ?? null,
    confidenceExplanation: sanitizePlainText(ev.confidenceExplanation),
    sourceId: params.source._id,
    sourceKey: params.source.sourceKey,
    publisher: params.source.publisher,
    upstreamEventId: ev.upstreamEventId ?? null,
    contentFingerprint: fingerprint,
    dedupKey,
    publishedAtUtc: ev.publishedAtUtc,
    retrievedAtUtc: nowUtc,
    effectiveStartUtc: ev.effectiveStartUtc,
    effectiveEndUtc: ev.effectiveEndUtc ?? null,
    delayMinutesReported: ev.delayMinutesReported ?? null,
    evidenceExcerpt: ev.evidenceExcerpt ? sanitizePlainText(ev.evidenceExcerpt).slice(0, 295) : null,
    evidenceUrl: ev.evidenceUrl ?? null,
    evidenceDigest,
    scenarioKey: ev.scenarioKey ?? null,
    version: 1,
    createdByUserId: params.actorUserId ?? null,
    reviewedByAdminId:
      params.initialLifecycleState === "published" ? params.actorUserId ?? null : null,
    reviewedAtUtc: params.initialLifecycleState === "published" ? nowUtc : null,
  });

  await appendRevision({
    doc: created,
    changeType: "ingested",
    changedFields: ["initial_ingest"],
    actorUserId: params.actorUserId ?? null,
    actorRole: params.actorRole ?? "system",
    reason: `Ingested from ${params.source.sourceKey} in lifecycleState=${created.lifecycleState}.`,
  });

  const conflict = await detectAndLinkConflicts(created);
  return {
    action: "created",
    disruption: created,
    conflictDetected: conflict.conflictDetected,
  };
}

export async function ingestManualReviewedDisruption(params: {
  adminUserId: string;
  dataMode: "SIMULATED" | "REAL";
  incidentType: string;
  sourceSeverityLabel?: string | null;
  estimatedImpactLevel?: "low" | "moderate" | "high" | "critical" | "unknown";
  corridorId?: string;
  affectedStationCodes: string[];
  affectedSegments?: Array<{
    fromStationCode: string;
    toStationCode: string;
    direction: "eastbound_whitefield" | "westbound_challaghatta" | "both";
  }>;
  restrictedPickupZoneCodes?: string[];
  title: string;
  summaryPlainText: string;
  uncertaintyNote?: string | null;
  effectiveStartUtc: Date;
  effectiveEndUtc?: Date | null;
  delayMinutesReported?: number | null;
  evidenceExcerpt?: string | null;
  evidenceUrl?: string | null;
  publishImmediately?: boolean;
  correlationId?: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const sources = await ensureDefaultDisruptionSources();
  const sourceKey =
    params.dataMode === "SIMULATED"
      ? "metropulse_sim_disruptions"
      : "bmrcl_manual_notices";
  const source = sources.find((s) => s.sourceKey === sourceKey)!;

  let safeEvidenceUrl: string | null = null;
  if (params.evidenceUrl) {
    const allowedHosts = env.DISRUPTIONS_FEED_ALLOWED_HOSTS.split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const parsed = validateAllowlistedHttpsUrl(params.evidenceUrl, allowedHosts);
    if (!parsed) {
      throw new AppError(
        "evidenceUrl must use HTTPS and belong to DISRUPTIONS_FEED_ALLOWED_HOSTS.",
        400,
        "UNSAFE_EVIDENCE_URL"
      );
    }
    safeEvidenceUrl = parsed.toString();
  }

  const mappedType = mapUpstreamIncidentType(params.incidentType);
  const result = await ingestNormalizedDisruptionEvent({
    source,
    dataMode: params.dataMode,
    provenance: params.dataMode === "SIMULATED" ? "SIMULATED" : "SCHEDULED",
    initialLifecycleState: params.publishImmediately ? "published" : "pending_review",
    verificationStatus:
      params.dataMode === "SIMULATED" ? "simulated_fixture" : "reviewed_advisory",
    actorUserId: params.adminUserId,
    actorRole: "admin",
    nowUtc,
    event: {
      upstreamEventId: null,
      incidentType: mappedType,
      sourceSeverityLabel: params.sourceSeverityLabel ?? null,
      estimatedImpactLevel:
        params.estimatedImpactLevel ??
        (mappedType === "station_closed" || mappedType === "segment_closed"
          ? "high"
          : mappedType === "unknown"
            ? "unknown"
            : "moderate"),
      corridorId: params.corridorId ?? "purple-indiranagar-whitefield",
      affectedStationCodes: params.affectedStationCodes,
      affectedSegments: params.affectedSegments ?? [],
      restrictedPickupZoneCodes: params.restrictedPickupZoneCodes ?? [],
      restrictedEntranceIds: [],
      title: params.title,
      summaryPlainText: params.summaryPlainText,
      uncertaintyNote:
        params.uncertaintyNote ??
        (params.dataMode === "REAL"
          ? "Read-only informational notice; real dispatch and pickup alternatives remain disabled."
          : "SIMULATED planning/coordination incident."),
      confidenceExplanation:
        params.dataMode === "REAL"
          ? "Manually reviewed informational notice entered by administrator."
          : "Administrator-created SIMULATED disruption scenario.",
      publishedAtUtc: nowUtc,
      effectiveStartUtc: params.effectiveStartUtc,
      effectiveEndUtc: params.effectiveEndUtc ?? null,
      delayMinutesReported: params.delayMinutesReported ?? null,
      evidenceExcerpt: params.evidenceExcerpt ?? null,
      evidenceUrl: safeEvidenceUrl,
      scenarioKey: params.dataMode === "SIMULATED" ? "admin_manual_sim" : null,
    },
  });

  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: "DISRUPTION_NOTICE_CREATED",
    targetResource: "ServiceDisruptions",
    targetId: String(result.disruption._id),
    safeMetadata: {
      disruptionCode: result.disruption.disruptionCode,
      dataMode: params.dataMode,
      lifecycleState: result.disruption.lifecycleState,
      incidentType: result.disruption.incidentType,
      conflictDetected: result.conflictDetected,
    },
    correlationId: params.correlationId,
    result: "success",
  });

  if (result.disruption.lifecycleState === "published") {
    emitToRole("passenger", "disruption.status.updated", {
      disruptionCode: result.disruption.disruptionCode,
      dataMode: result.disruption.dataMode,
      lifecycleState: result.disruption.lifecycleState,
      atUtc: nowUtc.toISOString(),
    });
    emitToRole("driver", "disruption.status.updated", {
      disruptionCode: result.disruption.disruptionCode,
      dataMode: result.disruption.dataMode,
      lifecycleState: result.disruption.lifecycleState,
      atUtc: nowUtc.toISOString(),
    });
    emitToRole("operator", "disruption.status.updated", {
      disruptionCode: result.disruption.disruptionCode,
      dataMode: result.disruption.dataMode,
      lifecycleState: result.disruption.lifecycleState,
      atUtc: nowUtc.toISOString(),
    });
  }

  return result;
}

export async function triggerSimulatedScenario(params: {
  adminUserId: string;
  scenarioKeys: string[];
  publishImmediately?: boolean;
  correlationId?: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const sources = await ensureDefaultDisruptionSources();
  const simSource = sources.find((s) => s.sourceKey === "metropulse_sim_disruptions")!;
  const provider = new DeterministicSimulationProvider();
  const fetched = await provider.fetchDisruptions({
    nowUtc,
    scenarioKeys: params.scenarioKeys,
  });

  const results = [];
  for (const ev of fetched.events) {
    const res = await ingestNormalizedDisruptionEvent({
      source: simSource,
      event: ev,
      dataMode: "SIMULATED",
      provenance: "SIMULATED",
      initialLifecycleState: params.publishImmediately === false ? "pending_review" : "published",
      verificationStatus: "simulated_fixture",
      actorUserId: params.adminUserId,
      actorRole: "admin",
      nowUtc,
    });
    results.push({
      action: res.action,
      disruption: res.disruption,
      conflictDetected: res.conflictDetected,
    });
  }

  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: "DISRUPTION_SIMULATION_TRIGGERED",
    targetResource: "ServiceDisruptions",
    safeMetadata: {
      scenarioKeys: params.scenarioKeys,
      count: results.length,
    },
    correlationId: params.correlationId,
    result: "success",
  });

  if (results.length > 0) {
    emitToRole("passenger", "disruption.status.updated", {
      dataMode: "SIMULATED",
      count: results.length,
      atUtc: nowUtc.toISOString(),
    });
    emitToRole("driver", "disruption.status.updated", {
      dataMode: "SIMULATED",
      count: results.length,
      atUtc: nowUtc.toISOString(),
    });
    emitToRole("operator", "disruption.status.updated", {
      dataMode: "SIMULATED",
      count: results.length,
      atUtc: nowUtc.toISOString(),
    });
  }

  return { fetched, results };
}

export async function pollAuthorizedFeedSafely(params: {
  nowUtc?: Date;
  fetchImpl?: typeof fetch;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const sources = await ensureDefaultDisruptionSources();
  const authSource = sources.find((s) => s.sourceKey === "bmrcl_authorized_feed")!;
  const adapter = new AuthorizedFeedAdapter(params.fetchImpl);
  const res = await adapter.fetchDisruptions({ nowUtc });

  await DisruptionSourceModel.updateOne(
    { _id: authSource._id },
    {
      $set: {
        lastPolledAtUtc: nowUtc,
        lastPollOutcome: res.fetchOutcome,
        lastPollErrorCode: res.errorCode ?? null,
        lastPollMessage: res.errorMessage ?? "Feed polled cleanly.",
        consecutiveFailures:
          res.fetchOutcome === "ok" || res.fetchOutcome === "disabled"
            ? 0
            : authSource.consecutiveFailures + 1,
      },
    }
  );

  const ingested = [];
  for (const ev of res.events) {
    const out = await ingestNormalizedDisruptionEvent({
      source: authSource,
      event: ev,
      dataMode: "REAL",
      provenance: "LIVE",
      initialLifecycleState: "pending_review",
      verificationStatus: "verified_official_notice",
      actorRole: "system",
      nowUtc,
    });
    ingested.push(out);
  }
  return { fetchResult: res, ingested };
}

export async function transitionDisruptionLifecycle(params: {
  disruptionId: string;
  targetState: DisruptionLifecycleState;
  expectedVersion?: number;
  adminUserId: string;
  reviewNote: string;
  resolveConflict?: boolean;
  supersededById?: string;
  correlationId?: string;
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  if (!mongoose.Types.ObjectId.isValid(params.disruptionId)) {
    throw new AppError("Invalid disruption ID.", 400, "INVALID_DISRUPTION_ID");
  }

  const current = await ServiceDisruptionModel.findById(params.disruptionId);
  if (!current) {
    throw new AppError("Service disruption not found.", 404, "DISRUPTION_NOT_FOUND");
  }

  const allowedTargets = VALID_LIFECYCLE_TRANSITIONS.get(current.lifecycleState);
  if (!allowedTargets || !allowedTargets.has(params.targetState)) {
    throw new AppError(
      `Invalid disruption transition '${current.lifecycleState}' -> '${params.targetState}'.`,
      409,
      "INVALID_DISRUPTION_TRANSITION"
    );
  }

  if (
    params.expectedVersion !== undefined &&
    current.version !== params.expectedVersion
  ) {
    throw new AppError(
      "Disruption version mismatch; refresh before mutating.",
      409,
      "DISRUPTION_VERSION_CONFLICT"
    );
  }

  if (
    params.targetState === "published" &&
    current.conflictFlag &&
    !params.resolveConflict
  ) {
    throw new AppError(
      "Disruption has an unresolved source conflict flag. Review conflicting notice or pass resolveConflict=true.",
      409,
      "DISRUPTION_CONFLICT_UNRESOLVED"
    );
  }

  const updateFields: Record<string, unknown> = {
    lifecycleState: params.targetState,
    active: params.targetState === "published",
    reviewedByAdminId: new mongoose.Types.ObjectId(params.adminUserId),
    reviewedAtUtc: nowUtc,
    reviewNote: sanitizePlainText(params.reviewNote),
  };
  if (params.targetState === "published" && current.dataMode === "REAL") {
    updateFields.verificationStatus =
      current.sourceKey === "bmrcl_authorized_feed"
        ? "verified_official_notice"
        : "reviewed_advisory";
  }
  if (params.targetState === "resolved") {
    updateFields.resolvedAtUtc = nowUtc;
  }
  if (params.resolveConflict) {
    updateFields.conflictFlag = false;
    updateFields.conflictReason = null;
  }
  if (params.targetState === "superseded" && params.supersededById) {
    updateFields.supersededByDisruptionId = new mongoose.Types.ObjectId(
      params.supersededById
    );
  }

  const updated = await ServiceDisruptionModel.findOneAndUpdate(
    { _id: current._id, version: current.version },
    { $set: updateFields, $inc: { version: 1 } },
    { new: true }
  );

  if (!updated) {
    throw new AppError(
      "Concurrent disruption transition detected.",
      409,
      "DISRUPTION_VERSION_CONFLICT"
    );
  }

  const changeMap: Record<DisruptionLifecycleState, "published" | "resolved" | "expired" | "withdrawn" | "superseded" | "reviewed"> = {
    draft: "reviewed",
    pending_review: "reviewed",
    published: "published",
    resolved: "resolved",
    expired: "expired",
    withdrawn: "withdrawn",
    superseded: "superseded",
  };

  await appendRevision({
    doc: updated,
    changeType: changeMap[params.targetState],
    changedFields: Object.keys(updateFields),
    actorUserId: params.adminUserId,
    actorRole: "admin",
    reason: params.reviewNote,
  });

  await recordAuditLog({
    actorUserId: params.adminUserId,
    actorRole: "admin",
    actionType: `DISRUPTION_${params.targetState.toUpperCase()}`,
    targetResource: "ServiceDisruptions",
    targetId: String(updated._id),
    safeMetadata: {
      disruptionCode: updated.disruptionCode,
      fromState: current.lifecycleState,
      toState: params.targetState,
      dataMode: updated.dataMode,
      version: updated.version,
    },
    correlationId: params.correlationId,
    result: "success",
  });

  emitToRole("passenger", "disruption.status.updated", {
    disruptionCode: updated.disruptionCode,
    lifecycleState: updated.lifecycleState,
    dataMode: updated.dataMode,
    atUtc: nowUtc.toISOString(),
  });
  emitToRole("driver", "disruption.status.updated", {
    disruptionCode: updated.disruptionCode,
    lifecycleState: updated.lifecycleState,
    dataMode: updated.dataMode,
    atUtc: nowUtc.toISOString(),
  });
  emitToRole("operator", "disruption.status.updated", {
    disruptionCode: updated.disruptionCode,
    lifecycleState: updated.lifecycleState,
    dataMode: updated.dataMode,
    atUtc: nowUtc.toISOString(),
  });

  return updated;
}

/**
 * Fetches published disruptions active or upcoming within a target window for a strict single mode.
 */
export async function getPublishedEffectiveDisruptions(params: {
  dataMode: "SIMULATED" | "REAL";
  corridorId?: string;
  atUtc?: Date;
  windowEndUtc?: Date;
}): Promise<IServiceDisruption[]> {
  const atUtc = params.atUtc ?? new Date();
  const windowEnd = params.windowEndUtc ?? atUtc;
  return ServiceDisruptionModel.find({
    dataMode: params.dataMode,
    corridorId: params.corridorId ?? "purple-indiranagar-whitefield",
    lifecycleState: "published",
    active: true,
    effectiveStartUtc: { $lte: windowEnd },
    $or: [{ effectiveEndUtc: null }, { effectiveEndUtc: { $gt: atUtc } }],
  })
    .sort({ effectiveStartUtc: 1 })
    .exec();
}

export async function getPublicCorridorDisruptionOverview(params: {
  corridorId?: string;
  modeFilter?: "SIMULATED" | "REAL";
  nowUtc?: Date;
}) {
  const nowUtc = params.nowUtc ?? new Date();
  const corridorId = params.corridorId ?? "purple-indiranagar-whitefield";
  const [policy, sources] = await Promise.all([
    getOrCreateActiveDisruptionPolicy(),
    ensureDefaultDisruptionSources(),
  ]);

  const effectiveStartUpper = new Date(nowUtc.getTime() + 12 * 3600_000);
  const [realInformational, simulatedDisruptions, expiredUnconfirmedCount] = await Promise.all([
    ServiceDisruptionModel.find({
      corridorId,
      dataMode: "REAL",
      lifecycleState: "published",
      active: true,
      effectiveStartUtc: { $lte: effectiveStartUpper },
      $or: [{ effectiveEndUtc: null }, { effectiveEndUtc: { $gt: nowUtc } }],
    })
      .sort({ effectiveStartUtc: 1 })
      .lean(),
    params.modeFilter === "REAL"
      ? Promise.resolve([])
      : ServiceDisruptionModel.find({
          corridorId,
          dataMode: "SIMULATED",
          lifecycleState: "published",
          active: true,
          effectiveStartUtc: { $lte: effectiveStartUpper },
          $or: [{ effectiveEndUtc: null }, { effectiveEndUtc: { $gt: nowUtc } }],
        })
          .sort({ effectiveStartUtc: 1 })
          .lean(),
    ServiceDisruptionModel.countDocuments({
      corridorId,
      lifecycleState: "expired",
    }),
  ]);

  const authSource = sources.find((s) => s.sourceKey === "bmrcl_authorized_feed");
  const liveFeedHealthy =
    Boolean(authSource?.pollingEnabled) && authSource?.lastPollOutcome === "ok";

  const corridorKnowledgeStatus =
    realInformational.length > 0
      ? "reported_advisory_present"
      : liveFeedHealthy
        ? "no_active_feed_alerts"
        : "unknown";

  return {
    corridorId,
    asOfUtc: nowUtc.toISOString(),
    policyVersion: policy.versionTag,
    realFeedStatus: {
      corridorKnowledgeStatus,
      liveFeedAuthorizedAndHealthy: liveFeedHealthy,
      explanation:
        corridorKnowledgeStatus === "reported_advisory_present"
          ? "Reviewed informational official advisory present; automated real-time feed remains disabled/unaffected unless partner credentials are configured."
          : "No live official BMRCL real-time service alert feed is connected. Real-world corridor status is UNKNOWN outside reviewed informational notices — do not assume normal metro service.",
      expiredUnconfirmedCount,
    },
    informationalRealNotices: realInformational.map((d) => ({
      disruptionCode: d.disruptionCode,
      dataMode: d.dataMode,
      isSimulated: false,
      provenance: d.provenance,
      verificationStatus: d.verificationStatus,
      incidentType: d.incidentType,
      estimatedImpactLevel: d.estimatedImpactLevel,
      affectedStationCodes: d.affectedStationCodes,
      restrictedPickupZoneCodes: d.restrictedPickupZoneCodes,
      title: d.title,
      summaryPlainText: d.summaryPlainText,
      uncertaintyNote: d.uncertaintyNote,
      publisher: d.publisher,
      publishedAtUtc: d.publishedAtUtc,
      effectiveStartUtc: d.effectiveStartUtc,
      effectiveEndUtc: d.effectiveEndUtc,
      delayMinutesReported: d.delayMinutesReported,
      readOnlyInformational: true,
    })),
    simulatedActiveDisruptions: simulatedDisruptions.map((d) => ({
      _id: String(d._id),
      disruptionCode: d.disruptionCode,
      dataMode: d.dataMode,
      isSimulated: true,
      provenance: d.provenance,
      verificationStatus: d.verificationStatus,
      incidentType: d.incidentType,
      estimatedImpactLevel: d.estimatedImpactLevel,
      affectedStationCodes: d.affectedStationCodes,
      affectedSegments: d.affectedSegments,
      restrictedPickupZoneCodes: d.restrictedPickupZoneCodes,
      title: d.title,
      summaryPlainText: d.summaryPlainText,
      uncertaintyNote: d.uncertaintyNote,
      publisher: d.publisher,
      publishedAtUtc: d.publishedAtUtc,
      effectiveStartUtc: d.effectiveStartUtc,
      effectiveEndUtc: d.effectiveEndUtc,
      delayMinutesReported: d.delayMinutesReported,
      scenarioKey: d.scenarioKey,
      version: d.version,
    })),
    sources: sources.map((s) => ({
      sourceKey: s.sourceKey,
      adapterType: s.adapterType,
      publisher: s.publisher,
      authorityLevel: s.authorityLevel,
      defaultDataMode: s.defaultDataMode,
      enabled: s.enabled,
      pollingEnabled: s.pollingEnabled,
      lastPollOutcome: s.lastPollOutcome,
      lastPollMessage: s.lastPollMessage,
      limitations: s.limitations,
    })),
  };
}
