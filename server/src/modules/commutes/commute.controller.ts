import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { sanitizePlainText } from "../../middleware/sanitize.js";
import * as commutesService from "./commutes.service.js";
import * as lifecycleService from "./commuteLifecycle.service.js";
import * as matchingService from "./commuteMatching.service.js";
import * as oversightService from "./commuteOversight.service.js";
import { evaluateRealCommuteGate, getOrCreateActiveCommutePolicy } from "./commutePolicy.service.js";

const hhmmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm 24h local time.");
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD local date.");
const vehicleCategorySchema = z.enum([
  "auto_rickshaw",
  "electric_auto",
  "shared_shuttle",
  "van",
  "cab",
]);

const previewSchema = z
  .object({
    startDateLocal: dateSchema,
    endDateLocal: dateSchema,
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    localTimeHHMM: hhmmSchema,
    timezone: z.string().trim().max(60).optional(),
  })
  .strict();

const createCommuteSchema = z
  .object({
    nickname: z.string().trim().min(2).max(80).transform(sanitizePlainText),
    legLabel: z.enum(["morning", "evening", "custom"]),
    direction: z.enum(["station_to_destination", "destination_to_station"]),
    timezone: z.string().trim().max(60).optional(),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
    localTimeHHMM: hhmmSchema,
    startDateLocal: dateSchema,
    endDateLocal: dateSchema.optional(),
    departureFlexMinutes: z.number().int().min(5).max(30).optional(),
    stationCode: z.string().trim().min(2).max(20),
    pickupZoneCode: z.string().trim().min(2).max(30),
    destinationLat: z.number().min(-90).max(90),
    destinationLng: z.number().min(-180).max(180),
    destinationDisplayArea: z.string().trim().min(2).max(80).transform(sanitizePlainText),
    partySize: z.number().int().min(1).max(3),
    ridePreference: z.enum(["solo", "shared", "either"]),
    maxExtraDetourMinutes: z.number().int().min(0).max(30).optional(),
    maxExtraDetourMeters: z.number().int().min(0).max(6000).optional(),
    maxEstimatedFarePaise: z.number().int().min(0).max(200000).nullable().optional(),
    preferredVehicleCategory: vehicleCategorySchema.nullable().optional(),
    accessibilityRequired: z.boolean().optional(),
    remindersEnabled: z.boolean().optional(),
    reminderLeadMinutes: z.number().int().min(15).max(180).optional(),
    planningConsentGranted: z.boolean(),
    institutionLabel: z.string().trim().max(80).transform(sanitizePlainText).nullable().optional(),
    idempotencyKey: z.string().trim().max(120).optional(),
  })
  .strict();

const updateCommuteSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    nickname: z.string().trim().min(2).max(80).transform(sanitizePlainText).optional(),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
    localTimeHHMM: hhmmSchema.optional(),
    endDateLocal: dateSchema.optional(),
    departureFlexMinutes: z.number().int().min(5).max(30).optional(),
    ridePreference: z.enum(["solo", "shared", "either"]).optional(),
    maxExtraDetourMinutes: z.number().int().min(0).max(30).optional(),
    maxExtraDetourMeters: z.number().int().min(0).max(6000).optional(),
    maxEstimatedFarePaise: z.number().int().min(0).max(200000).nullable().optional(),
    remindersEnabled: z.boolean().optional(),
    reminderLeadMinutes: z.number().int().min(15).max(180).optional(),
  })
  .strict();

const overrideOccurrenceSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    localTimeHHMM: hhmmSchema.optional(),
    departureFlexMinutes: z.number().int().min(5).max(30).optional(),
    destinationLat: z.number().min(-90).max(90).optional(),
    destinationLng: z.number().min(-180).max(180).optional(),
    destinationDisplayArea: z.string().trim().min(2).max(80).transform(sanitizePlainText).optional(),
    ridePreference: z.enum(["solo", "shared", "either"]).optional(),
    reason: z.string().trim().max(200).transform(sanitizePlainText).optional(),
  })
  .strict();

const confirmOccurrenceSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    expectedQuoteHash: z.string().trim().min(6).max(64),
    choice: z.enum(["solo", "shared"]),
    perOccurrenceConsentGranted: z.boolean(),
    dispatchNow: z.boolean().optional(),
  })
  .strict();

const adminPolicySchema = z
  .object({
    defaultHorizonDays: z.number().int().min(7).max(30).optional(),
    maxTemplateValidityDays: z.number().int().min(7).max(180).optional(),
    matchingLeadMinutes: z.number().int().min(15).max(180).optional(),
    dispatchLeadMinutes: z.number().int().min(5).max(90).optional(),
    occurrenceReviewTtlMinutes: z.number().int().min(10).max(120).optional(),
    reminderLeadMinutes: z.number().int().min(15).max(180).optional(),
    maxWorkerRetries: z.number().int().min(1).max(10).optional(),
    workerBatchSize: z.number().int().min(5).max(100).optional(),
    allowRealOperationalCommutes: z.boolean().optional(),
    reason: z.string().trim().min(5).max(240).transform(sanitizePlainText),
  })
  .strict();

export async function getStatus(_req: Request, res: Response, next: NextFunction) {
  try {
    const [policy, gate] = await Promise.all([
      getOrCreateActiveCommutePolicy("SIMULATED"),
      evaluateRealCommuteGate(),
    ]);
    res.status(200).json({
      dataMode: gate.effectiveMode,
      realOperationalEnabled: gate.realOperationalEnabled,
      blockingReasons: gate.blockingReasons,
      policyVersion: policy.versionTag,
      reverseDirectionMode: policy.reverseDirectionMode,
      defaultHorizonDays: policy.defaultHorizonDays,
      maxTemplateValidityDays: policy.maxTemplateValidityDays,
      matchingLeadMinutes: policy.matchingLeadMinutes,
      dispatchLeadMinutes: policy.dispatchLeadMinutes,
      serverTimestampUtc: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
}

export async function getPhase10Contract(_req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json(await oversightService.getPhase10HandoffContract());
  } catch (err) {
    next(err);
  }
}

export async function previewDates(req: Request, res: Response, next: NextFunction) {
  try {
    const input = previewSchema.parse(req.body);
    res.status(200).json(await commutesService.previewScheduleOccurrences(input));
  } catch (err) {
    next(err);
  }
}

export async function listCommutes(req: Request, res: Response, next: NextFunction) {
  try {
    const commutes = await commutesService.listPassengerCommutes(req.authUser!._id);
    res.status(200).json({ commutes });
  } catch (err) {
    next(err);
  }
}

export async function createCommute(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createCommuteSchema.parse(req.body);
    const idempotencyKey = req.header("idempotency-key") ?? input.idempotencyKey;
    const resData = await commutesService.createScheduledCommute(
      req.authUser!._id,
      { ...input, idempotencyKey },
      req.correlationId
    );
    res.status(resData.idempotentReplay ? 200 : 201).json(resData);
  } catch (err) {
    next(err);
  }
}

export async function getCommute(req: Request, res: Response, next: NextFunction) {
  try {
    const commute = await commutesService.getPassengerCommuteById(
      req.authUser!._id,
      String(req.params.id)
    );
    res.status(200).json({ commute });
  } catch (err) {
    next(err);
  }
}

export async function updateCommute(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = updateCommuteSchema.parse(req.body);
    const { expectedVersion, ...updates } = parsed;
    const out = await commutesService.updateScheduledCommute(
      req.authUser!._id,
      String(req.params.id),
      expectedVersion,
      updates,
      req.correlationId
    );
    res.status(200).json(out);
  } catch (err) {
    next(err);
  }
}

export async function duplicateCommute(req: Request, res: Response, next: NextFunction) {
  try {
    const schema = z
      .object({
        nickname: z.string().trim().min(2).max(80).transform(sanitizePlainText).optional(),
        legLabel: z.enum(["morning", "evening", "custom"]).optional(),
        localTimeHHMM: hhmmSchema.optional(),
      })
      .strict();
    const body = schema.parse(req.body ?? {});
    const out = await commutesService.duplicateScheduledCommute(
      req.authUser!._id,
      String(req.params.id),
      body
    );
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
}

export async function pauseCommute(req: Request, res: Response, next: NextFunction) {
  try {
    const body = z
      .object({ pauseUntilDateLocal: dateSchema.nullable().optional() })
      .strict()
      .parse(req.body ?? {});
    const commute = await commutesService.pauseScheduledCommute(
      req.authUser!._id,
      String(req.params.id),
      body.pauseUntilDateLocal
    );
    res.status(200).json({ commute });
  } catch (err) {
    next(err);
  }
}

export async function resumeCommute(req: Request, res: Response, next: NextFunction) {
  try {
    const out = await commutesService.resumeScheduledCommute(
      req.authUser!._id,
      String(req.params.id)
    );
    res.status(200).json(out);
  } catch (err) {
    next(err);
  }
}

export async function archiveCommute(req: Request, res: Response, next: NextFunction) {
  try {
    const out = await commutesService.archiveScheduledCommute(
      req.authUser!._id,
      String(req.params.id)
    );
    res.status(200).json(out);
  } catch (err) {
    next(err);
  }
}

export async function listCommuteOccurrences(req: Request, res: Response, next: NextFunction) {
  try {
    const includeClosed = req.query.includeClosed === "true";
    const occurrences = await lifecycleService.listPassengerUpcomingOccurrences({
      passengerUserId: req.authUser!._id,
      scheduledCommuteId: req.params.id ? String(req.params.id) : undefined,
      includeClosed,
    });
    res.status(200).json({ occurrences });
  } catch (err) {
    next(err);
  }
}

export async function getMatchSuggestions(req: Request, res: Response, next: NextFunction) {
  try {
    await commutesService.getPassengerCommuteById(req.authUser!._id, String(req.params.id));
    const result = await matchingService.findRecurringScheduleMatchSuggestions({
      passengerUserId: req.authUser!._id,
      scheduledCommuteId: String(req.params.id),
    });
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function getOccurrence(req: Request, res: Response, next: NextFunction) {
  try {
    const occurrence = await lifecycleService.getOccurrenceByIdForPassenger(
      req.authUser!._id,
      String(req.params.occurrenceId)
    );
    res.status(200).json({ occurrence });
  } catch (err) {
    next(err);
  }
}

export async function skipOccurrence(req: Request, res: Response, next: NextFunction) {
  try {
    const body = z
      .object({ reason: z.string().trim().max(200).transform(sanitizePlainText).optional() })
      .strict()
      .parse(req.body ?? {});
    const occurrence = await lifecycleService.skipOccurrence(
      req.authUser!._id,
      String(req.params.occurrenceId),
      body.reason
    );
    res.status(200).json({ occurrence });
  } catch (err) {
    next(err);
  }
}

export async function overrideOccurrence(req: Request, res: Response, next: NextFunction) {
  try {
    const parsed = overrideOccurrenceSchema.parse(req.body);
    const { expectedVersion, ...updates } = parsed;
    const occurrence = await lifecycleService.overrideOccurrence(
      req.authUser!._id,
      String(req.params.occurrenceId),
      expectedVersion,
      updates
    );
    res.status(200).json({ occurrence });
  } catch (err) {
    next(err);
  }
}

export async function reviewOccurrence(req: Request, res: Response, next: NextFunction) {
  try {
    const occurrence = await lifecycleService.reviewCommuteOccurrence(
      req.authUser!._id,
      String(req.params.occurrenceId)
    );
    res.status(200).json({ occurrence });
  } catch (err) {
    next(err);
  }
}

export async function prepareOccurrenceMatch(req: Request, res: Response, next: NextFunction) {
  try {
    const out = await lifecycleService.prepareOccurrencePoolingMatch(
      req.authUser!._id,
      String(req.params.occurrenceId)
    );
    res.status(200).json(out);
  } catch (err) {
    next(err);
  }
}

export async function confirmOccurrence(req: Request, res: Response, next: NextFunction) {
  try {
    const input = confirmOccurrenceSchema.parse(req.body);
    const out = await lifecycleService.confirmAndHandoffOccurrence(
      req.authUser!._id,
      String(req.params.occurrenceId),
      input
    );
    res.status(200).json(out);
  } catch (err) {
    next(err);
  }
}

export async function getDriverUpcomingCommuteContext(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const stationCode =
      typeof req.query.stationCode === "string" ? req.query.stationCode : undefined;
    res.status(200).json(await oversightService.getDriverUpcomingCommuteContext(stationCode));
  } catch (err) {
    next(err);
  }
}

export async function getOperatorCommutesOverview(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    res
      .status(200)
      .json(await oversightService.getOperatorCommuteOverview(String(req.params.id)));
  } catch (err) {
    next(err);
  }
}

export async function getAdminDiagnostics(_req: Request, res: Response, next: NextFunction) {
  try {
    res.status(200).json(await oversightService.getAdminCommuteDiagnostics());
  } catch (err) {
    next(err);
  }
}

export async function adminReconcile(req: Request, res: Response, next: NextFunction) {
  try {
    const body = z
      .object({
        reason: z.string().trim().min(5).max(240).transform(sanitizePlainText),
        dryRun: z.boolean().optional(),
      })
      .strict()
      .parse(req.body);
    const result = await oversightService.adminReconcileCommutes({
      adminUserId: String(req.authUser!._id),
      reason: body.reason,
      dryRun: body.dryRun,
      correlationId: req.correlationId,
    });
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function adminUpdatePolicy(req: Request, res: Response, next: NextFunction) {
  try {
    const updates = adminPolicySchema.parse(req.body);
    const result = await oversightService.adminUpdateCommutePolicy({
      adminUserId: String(req.authUser!._id),
      updates,
      correlationId: req.correlationId,
    });
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}
