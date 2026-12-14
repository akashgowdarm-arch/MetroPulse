import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errorHandler.js";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import { assessDisruptionImpact, getAssessmentByIdForActor } from "./disruptionAssessment.service.js";
import {
  getPublicCorridorDisruptionOverview,
  ingestManualReviewedDisruption,
  transitionDisruptionLifecycle,
  triggerSimulatedScenario,
} from "./disruptionIngestion.service.js";
import {
  getAdminDisruptionDiagnostics,
  getDriverDisruptionAdvisories,
  getOperatorDisruptionsOverview,
  getPhase11HandoffContract,
  getStationDisruptionStatus,
  updateAdminDisruptionPolicy,
} from "./disruptionOversight.service.js";
import { evaluateRealDisruptionGate } from "./disruptionPolicy.service.js";
import { runDisruptionReconciliationTick } from "./disruptionPropagation.service.js";
import {
  recommendDisruptionAlternatives,
  selectDisruptionAlternativeOption,
} from "./alternativeEngine.service.js";

const assessImpactBodyZod = z
  .object({
    dataMode: z.enum(["SIMULATED", "REAL"]).default("SIMULATED"),
    contextType: z
      .enum([
        "corridor",
        "station",
        "ad_hoc_journey",
        "pooling_intent",
        "ride_request",
        "ride",
        "commute_occurrence",
      ])
      .default("station"),
    contextEntityId: z.string().trim().optional(),
    corridorId: z.string().trim().max(80).default("purple-indiranagar-whitefield"),
    stationCode: z.string().trim().min(2).max(24).optional(),
    pickupZoneCode: z.string().trim().min(2).max(40).optional(),
    direction: z
      .enum([
        "eastbound_whitefield",
        "westbound_challaghatta",
        "station_to_destination",
        "destination_to_station",
      ])
      .optional(),
    atUtc: z.string().datetime().optional(),
    persist: z.boolean().default(true),
  })
  .strict();

const recommendAlternativesBodyZod = z
  .object({
    dataMode: z.enum(["SIMULATED", "REAL"]).default("SIMULATED"),
    stationCode: z.string().trim().min(2).max(24),
    pickupZoneCode: z.string().trim().min(2).max(40).optional(),
    destinationLat: z.coerce.number().finite().min(12.6).max(13.3).optional(),
    destinationLng: z.coerce.number().finite().min(77.2).max(78.0).optional(),
    destinationDisplayArea: z
      .string()
      .trim()
      .max(140)
      .transform(sanitizePlainText)
      .optional(),
    partySize: z.coerce.number().int().min(1).max(3).default(1),
    direction: z
      .enum(["station_to_destination", "destination_to_station"])
      .default("station_to_destination"),
  })
  .strict();

const selectAlternativeBodyZod = z
  .object({
    selectedRank: z.coerce.number().int().min(1).max(8),
    expectedQuoteHash: z.string().trim().min(8).max(64),
  })
  .strict();

const manualIngestBodyZod = z
  .object({
    dataMode: z.enum(["SIMULATED", "REAL"]).default("REAL"),
    incidentType: z.string().trim().min(2).max(40),
    sourceSeverityLabel: z.string().trim().max(60).optional(),
    estimatedImpactLevel: z
      .enum(["low", "moderate", "high", "critical", "unknown"])
      .optional(),
    corridorId: z.string().trim().max(80).default("purple-indiranagar-whitefield"),
    affectedStationCodes: z.array(z.string().trim().min(2).max(24)).min(1).max(16),
    affectedSegments: z
      .array(
        z.object({
          fromStationCode: z.string().trim().min(2).max(24),
          toStationCode: z.string().trim().min(2).max(24),
          direction: z
            .enum(["eastbound_whitefield", "westbound_challaghatta", "both"])
            .default("both"),
        })
      )
      .max(10)
      .optional(),
    restrictedPickupZoneCodes: z.array(z.string().trim().min(2).max(40)).max(16).optional(),
    title: z.string().trim().min(4).max(180).transform(sanitizePlainText),
    summaryPlainText: z.string().trim().min(8).max(800).transform(sanitizePlainText),
    uncertaintyNote: z.string().trim().max(400).transform(sanitizePlainText).optional(),
    effectiveStartUtc: z.string().datetime(),
    effectiveEndUtc: z.string().datetime().nullable().optional(),
    delayMinutesReported: z.coerce.number().int().min(0).max(300).nullable().optional(),
    evidenceExcerpt: z.string().trim().max(300).transform(sanitizePlainText).optional(),
    evidenceUrl: z.string().trim().max(300).optional(),
    publishImmediately: z.boolean().default(false),
  })
  .strict();

const simulationTriggerBodyZod = z
  .object({
    scenarioKeys: z
      .array(
        z.enum([
          "sim_segment_byph_kram",
          "sim_station_closed_whtm",
          "sim_reduced_freq_corridor",
          "sim_zone_restricted_kdhl",
        ])
      )
      .min(1)
      .max(4),
    publishImmediately: z.boolean().default(true),
  })
  .strict();

const transitionBodyZod = z
  .object({
    targetState: z.enum([
      "draft",
      "pending_review",
      "published",
      "resolved",
      "expired",
      "withdrawn",
      "superseded",
    ]),
    expectedVersion: z.coerce.number().int().min(1).optional(),
    reviewNote: z.string().trim().min(3).max(400).transform(sanitizePlainText),
    resolveConflict: z.boolean().optional(),
    supersededById: z.string().trim().optional(),
  })
  .strict();

const updatePolicyBodyZod = z
  .object({
    allowRealOperational: z.boolean().optional(),
    maxAlternativesPerQuery: z.coerce.number().int().min(1).max(8).optional(),
    staleNoticeMinutes: z.coerce.number().int().min(5).max(720).optional(),
    notes: z.string().trim().max(400).transform(sanitizePlainText).optional(),
  })
  .strict();

export async function getStatus(_req: Request, res: Response, next: NextFunction) {
  try {
    const gate = await evaluateRealDisruptionGate();
    res.json({
      phase: 10,
      module: "disruption-aware-mobility",
      ...gate,
      simulatedDefault: true,
    });
  } catch (err) {
    next(err);
  }
}

export async function getPhase11Contract(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(await getPhase11HandoffContract());
  } catch (err) {
    next(err);
  }
}

export async function getPublicOverview(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const mode =
      req.query.mode === "REAL" || req.query.mode === "SIMULATED"
        ? req.query.mode
        : undefined;
    const corridorId =
      typeof req.query.corridorId === "string"
        ? req.query.corridorId
        : "purple-indiranagar-whitefield";
    res.json(
      await getPublicCorridorDisruptionOverview({ corridorId, modeFilter: mode })
    );
  } catch (err) {
    next(err);
  }
}

export async function getStationStatus(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const mode = req.query.mode === "REAL" ? "REAL" : "SIMULATED";
    res.json(await getStationDisruptionStatus(String(req.params.id), mode));
  } catch (err) {
    next(err);
  }
}

export async function postAssessImpact(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = assessImpactBodyZod.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError("Invalid impact assessment request.", 400, "VALIDATION_ERROR", parsed.error.flatten());
    }
    const result = await assessDisruptionImpact({
      dataMode: parsed.data.dataMode,
      contextType: parsed.data.contextType,
      contextEntityId: parsed.data.contextEntityId ?? null,
      passengerUserId: req.authUser?._id ?? null,
      corridorId: parsed.data.corridorId,
      stationCode: parsed.data.stationCode ?? null,
      pickupZoneCode: parsed.data.pickupZoneCode ?? null,
      direction: parsed.data.direction ?? null,
      atUtc: parsed.data.atUtc ? new Date(parsed.data.atUtc) : undefined,
      persist: parsed.data.persist,
    });
    res.json({
      assessment: result.assessment,
      digest: result.digest,
      matchingCount: result.matchingDisruptions.length,
    });
  } catch (err) {
    next(err);
  }
}

export async function getAssessment(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const doc = await getAssessmentByIdForActor(
      String(req.params.id),
      req.authUser ? String(req.authUser._id) : undefined,
      req.authUser?.role
    );
    res.json({ assessment: doc });
  } catch (err) {
    next(err);
  }
}

export async function postRecommendAlternatives(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = recommendAlternativesBodyZod.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError("Invalid alternative recommendation payload.", 400, "VALIDATION_ERROR", parsed.error.flatten());
    }
    const out = await recommendDisruptionAlternatives({
      passengerUserId: req.authUser ? String(req.authUser._id) : null,
      ...parsed.data,
    });
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
}

export async function postSelectAlternative(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = selectAlternativeBodyZod.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError("Invalid alternative confirmation payload.", 400, "VALIDATION_ERROR", parsed.error.flatten());
    }
    const out = await selectDisruptionAlternativeOption({
      passengerUserId: String(req.authUser!._id),
      alternativeId: String(req.params.id),
      selectedRank: parsed.data.selectedRank,
      expectedQuoteHash: parsed.data.expectedQuoteHash,
      correlationId: req.correlationId,
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
}

export async function getDriverAdvisories(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(await getDriverDisruptionAdvisories(req.authUser!._id));
  } catch (err) {
    next(err);
  }
}

export async function getOperatorOverview(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(
      await getOperatorDisruptionsOverview(String(req.params.id), req.authUser!._id)
    );
  } catch (err) {
    next(err);
  }
}

export async function getAdminDiagnostics(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res.json(await getAdminDisruptionDiagnostics());
  } catch (err) {
    next(err);
  }
}

export async function postAdminManualIngest(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = manualIngestBodyZod.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError("Invalid disruption notice payload.", 400, "VALIDATION_ERROR", parsed.error.flatten());
    }
    const out = await ingestManualReviewedDisruption({
      adminUserId: String(req.authUser!._id),
      dataMode: parsed.data.dataMode,
      incidentType: parsed.data.incidentType,
      sourceSeverityLabel: parsed.data.sourceSeverityLabel,
      estimatedImpactLevel: parsed.data.estimatedImpactLevel,
      corridorId: parsed.data.corridorId,
      affectedStationCodes: parsed.data.affectedStationCodes,
      affectedSegments: parsed.data.affectedSegments,
      restrictedPickupZoneCodes: parsed.data.restrictedPickupZoneCodes,
      title: parsed.data.title,
      summaryPlainText: parsed.data.summaryPlainText,
      uncertaintyNote: parsed.data.uncertaintyNote,
      effectiveStartUtc: new Date(parsed.data.effectiveStartUtc),
      effectiveEndUtc: parsed.data.effectiveEndUtc
        ? new Date(parsed.data.effectiveEndUtc)
        : null,
      delayMinutesReported: parsed.data.delayMinutesReported ?? null,
      evidenceExcerpt: parsed.data.evidenceExcerpt ?? null,
      evidenceUrl: parsed.data.evidenceUrl ?? null,
      publishImmediately: parsed.data.publishImmediately,
      correlationId: req.correlationId,
    });
    res.status(out.action === "created" ? 201 : 200).json(out);
  } catch (err) {
    next(err);
  }
}

export async function postAdminSimulateScenarios(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = simulationTriggerBodyZod.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError("Invalid simulation trigger payload.", 400, "VALIDATION_ERROR", parsed.error.flatten());
    }
    const out = await triggerSimulatedScenario({
      adminUserId: String(req.authUser!._id),
      scenarioKeys: parsed.data.scenarioKeys,
      publishImmediately: parsed.data.publishImmediately,
      correlationId: req.correlationId,
    });
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
}

export async function postAdminTransition(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = transitionBodyZod.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError("Invalid disruption transition payload.", 400, "VALIDATION_ERROR", parsed.error.flatten());
    }
    const updated = await transitionDisruptionLifecycle({
      disruptionId: String(req.params.id),
      targetState: parsed.data.targetState,
      expectedVersion: parsed.data.expectedVersion,
      adminUserId: String(req.authUser!._id),
      reviewNote: parsed.data.reviewNote,
      resolveConflict: parsed.data.resolveConflict,
      supersededById: parsed.data.supersededById,
      correlationId: req.correlationId,
    });
    res.json({ disruption: updated });
  } catch (err) {
    next(err);
  }
}

export async function postAdminReconcile(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const pollExternalFeed = req.body?.pollExternalFeed === true;
    const summary = await runDisruptionReconciliationTick(new Date(), {
      pollExternalFeed,
    });
    res.json({ summary });
  } catch (err) {
    next(err);
  }
}

export async function patchAdminPolicy(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const parsed = updatePolicyBodyZod.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError("Invalid disruption policy payload.", 400, "VALIDATION_ERROR", parsed.error.flatten());
    }
    const updated = await updateAdminDisruptionPolicy({
      adminUserId: String(req.authUser!._id),
      ...parsed.data,
      correlationId: req.correlationId,
    });
    res.json({ policy: updated });
  } catch (err) {
    next(err);
  }
}
